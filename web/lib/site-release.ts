import 'server-only';
import { getToken, startAuthorization } from '@vercel/connect';
import { vercelProductionOrigin } from './config';
import { integrationSettings } from './integration-settings';
import { canPrepareSitePatch, prepareSitePatch, sitePatchFromSource } from './site-patch';
import { safePreviewUrl, siteChecks, type SiteCheck, type SiteSuggestion } from './site-suggestions';
import { systemClient } from './supabase';

const shaPattern = /^[a-f0-9]{40}$/;
const previewBranchPattern = /^own-site\/[a-z0-9-]{1,90}$/;

export function siteReleaseConfig() {
  const origin = vercelProductionOrigin();
  const [repo, branch, connector, project, team, vercelToken] = integrationSettings.ownSite.map(({ key, parse }) => parse(process.env[key] ?? ''));
  return origin && repo && branch && connector && project && team && vercelToken && !branch.startsWith('own-site/')
    ? { repo, branch, connector, project, team, vercelToken, callback: `${origin}/own.site?notice=github-returned` } : null;
}

type Config = NonNullable<ReturnType<typeof siteReleaseConfig>>;
type Repo = { id: number; full_name: string; permissions?: { push?: boolean } };
type Pull = { number: number; state: string; head: { sha: string; ref: string; repo: { id: number } | null };
  base: { ref: string; repo: { id: number } }; merged?: boolean };

export async function authorizeSiteGitHub(config: Config, uid: string) {
  const { url } = await startAuthorization(config.connector, { subject: { type: 'user', id: uid }, scopes: [] },
    { callbackUrl: config.callback, expiresInMs: 15 * 60_000 });
  const consent = new URL(url);
  if (!['https://connect.vercel.com', 'https://github.com'].includes(consent.origin) || consent.username || consent.password) {
    throw new Error('Unexpected GitHub authorisation URL');
  }
  return consent.href;
}

class SiteProviderError extends Error {
  constructor(public readonly status: number) { super('Website provider request failed'); }
}

async function provider<T>(url: URL, token: string, headers: Record<string, string> = {}, method = 'GET', body?: object) {
  const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
    ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new SiteProviderError(response.status);
  }
  return await response.json() as T;
}

function vercel<T>(config: Config, path: string, query: Record<string, string> = {}) {
  const url = new URL(path, 'https://api.vercel.com');
  url.search = new URLSearchParams({ ...query, teamId: config.team }).toString();
  return provider<T>(url, config.vercelToken);
}

async function website(config: Config, uid: string) {
  const token = await getToken(config.connector, { subject: { type: 'user', id: uid }, scopes: [] });
  if (!/^ghu_[A-Za-z0-9]+$/.test(token)) throw new Error('Use a GitHub App user token');
  const git = <T>(path: string, method = 'GET', body?: object) => {
    const repository = config.repo.split('/').map(encodeURIComponent).join('/');
    return provider<T>(new URL(`/repos/${repository}${path}`, 'https://api.github.com'), token,
      { 'X-GitHub-Api-Version': '2022-11-28' }, method, body);
  };
  const [repo, project, domain] = await Promise.all([
    git<Repo>(''),
    vercel<{ id: string; rootDirectory?: string | null; link?: { type?: string; repoId?: string | number; productionBranch?: string } }>(config, `/v9/projects/${config.project}`),
    vercel<{ name?: string; verified?: boolean; gitBranch?: string | null }>(config, `/v9/projects/${config.project}/domains/www.own-id.co.uk`)
  ]);
  if (repo.full_name.toLowerCase() !== config.repo.toLowerCase() || !repo.permissions?.push || project.id !== config.project ||
      project.link?.type !== 'github' || String(project.link.repoId) !== String(repo.id) || project.link.productionBranch !== config.branch ||
      domain.name !== 'www.own-id.co.uk' || !domain.verified || domain.gitBranch) throw new Error('Website repository and deployment do not match');
  return { git, repo, rootDirectory: project.rootDirectory };
}

function verifiedPull(pull: Pull, config: Config, repositoryId: number) {
  if (!Number.isSafeInteger(pull.number) || pull.number < 1 || pull.state !== 'open' || pull.merged ||
      pull.base.repo.id !== repositoryId || pull.base.ref !== config.branch || pull.head.repo?.id !== repositoryId ||
      !previewBranchPattern.test(pull.head.ref) || !shaPattern.test(pull.head.sha)) throw new Error('Pull request does not match the website preview rules');
  return pull;
}

export async function checkSiteConnection(config: Config, uid: string) {
  await website(config, uid);
}

export async function getSitePull(config: Config, uid: string, number: number) {
  const { git, repo } = await website(config, uid);
  return verifiedPull(await git<Pull>(`/pulls/${number}`), config, repo.id);
}

export async function openSiteDraft(config: Config, uid: string, issue: SiteSuggestion) {
  if (!issue.work_id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issue.work_id) || !canPrepareSitePatch(issue.code)) return null;
  const { git, repo, rootDirectory } = await website(config, uid);
  if (rootDirectory && rootDirectory !== '.') return null;
  const branch = `own-site/${issue.code.replaceAll('_', '-')}-${issue.work_id}`;
  if (!previewBranchPattern.test(branch) || branch === config.branch) return null;
  const [owner] = config.repo.split('/');
  const search = new URLSearchParams({ head: `${owner}:${branch}`, base: config.branch, state: 'open' });
  const existing = await git<Pull[]>(`/pulls?${search}`);
  if (existing[0]) return verifiedPull(existing[0], config, repo.id);

  const refPath = (ref: string) => `/git/ref/heads/${ref.split('/').map(encodeURIComponent).join('/')}`;
  const ref = await git<{ object: { sha: string } }>(refPath(config.branch));
  if (!shaPattern.test(ref.object.sha)) throw new Error('Invalid base commit');
  const file = await git<{ type: string; size: number; sha: string; encoding: string; content: string }>(`/contents/next.config.mjs?ref=${ref.object.sha}`);
  if (file.type !== 'file' || file.size > 80_000 || file.encoding !== 'base64' || !shaPattern.test(file.sha)) return null;
  const changed = prepareSitePatch(issue.code, Buffer.from(file.content, 'base64').toString('utf8'));
  if (!changed) return null;

  try {
    await git('/git/refs', 'POST', { ref: `refs/heads/${branch}`, sha: ref.object.sha });
  } catch (error) {
    if (!(error instanceof SiteProviderError) || error.status !== 422) throw error;
    const head = await git<{ object: { sha: string } }>(refPath(branch));
    if (head.object.sha !== ref.object.sha) throw new Error('Preview branch already has changes');
  }
  const suggestion = siteChecks[issue.code];
  await git('/contents/next.config.mjs', 'PUT', { branch, sha: file.sha, message: suggestion.title, content: Buffer.from(changed).toString('base64') });
  return verifiedPull(await git<Pull>('/pulls', 'POST', {
    title: suggestion.title, head: branch, base: config.branch, draft: true,
    body: `${suggestion.action}\n\nCheck a Vercel preview for this commit, then record the review in Own. Studio Desk before merging.`
  }), config, repo.id);
}

/**
 * Read the website's current next.config.mjs from the verified branch and show
 * the exact supported header edit before anything is created. Read-only.
 */
export async function previewSitePatch(config: Config, uid: string, code: SiteCheck) {
  if (!canPrepareSitePatch(code)) return sitePatchFromSource(code, '');
  try {
    const { git, rootDirectory } = await website(config, uid);
    if (rootDirectory && rootDirectory !== '.') {
      return { ok: false as const, reason: 'The Vercel project root directory is not the repository root, so the Desk cannot read next.config.mjs for a preview.' };
    }
    const refPath = `/git/ref/heads/${config.branch.split('/').map(encodeURIComponent).join('/')}`;
    const ref = await git<{ object: { sha: string } }>(refPath);
    if (!shaPattern.test(ref.object.sha)) throw new Error('Invalid base commit');
    const file = await git<{ type: string; size: number; sha: string; encoding: string; content: string }>(`/contents/next.config.mjs?ref=${ref.object.sha}`);
    if (file.type !== 'file' || file.size > 80_000 || file.encoding !== 'base64') {
      return { ok: false as const, reason: 'The website next.config.mjs could not be read from the verified branch. Check the file name and size, or prepare the header change by hand.' };
    }
    return sitePatchFromSource(code, Buffer.from(file.content, 'base64').toString('utf8'));
  } catch {
    return { ok: false as const, reason: 'The current website configuration could not be read from GitHub. Confirm the connection, or prepare the header change by hand.' };
  }
}

export async function findSitePreview(config: Config, branch: string, sha: string) {
  if (!previewBranchPattern.test(branch) || !shaPattern.test(sha)) return null;
  const { deployments } = await vercel<{ deployments: { projectId?: string; url?: string; readyState?: string; target?: string | null;
    meta?: { githubCommitRef?: string; githubCommitSha?: string } }[] }>(config, '/v6/deployments', {
    projectId: config.project, 'meta-githubCommitRef': branch, 'meta-githubCommitSha': sha, limit: '10'
  });
  for (const row of deployments ?? []) {
    if (row.projectId === config.project && row.readyState === 'READY' && (!row.target || row.target === 'preview') &&
        row.meta?.githubCommitRef === branch && row.meta.githubCommitSha === sha) {
      const url = safePreviewUrl(row.url);
      if (url) return url;
    }
  }
  return null;
}

export function sitePreviewMatches(config: Config, issue: SiteSuggestion) {
  return issue.preview_repo === config.repo && issue.preview_base === config.branch && issue.preview_project === config.project;
}

export async function attachSitePull(config: Config, issue: SiteSuggestion, pull: Pull) {
  if (sitePreviewMatches(config, issue) && issue.pull_number === pull.number && issue.preview_sha === pull.head.sha && issue.preview_branch === pull.head.ref) return true;
  const { data, error } = await systemClient().from('studio_site_suggestions').update({ state: 'previewing', pull_number: pull.number,
    preview_repo: config.repo, preview_base: config.branch, preview_project: config.project,
    preview_branch: pull.head.ref, preview_sha: pull.head.sha, preview_url: null, approved_at: null, approved_by: null })
    .eq('code', issue.code).eq('work_id', issue.work_id).eq('state', issue.state)
    .filter('preview_sha', issue.preview_sha ? 'eq' : 'is', issue.preview_sha)
    .filter('pull_number', issue.pull_number ? 'eq' : 'is', issue.pull_number).select('code').maybeSingle();
  if (error) throw new Error('Could not link the preview');
  return Boolean(data);
}

export async function refreshSitePreviews() {
  const config = siteReleaseConfig();
  if (!config) return;
  const db = systemClient();
  const { data, error } = await db.from('studio_site_suggestions').select('code,preview_branch,preview_sha').eq('state', 'previewing')
    .eq('preview_project', config.project).eq('preview_repo', config.repo).eq('preview_base', config.branch).limit(12);
  if (error) throw new Error('Could not read website previews');
  await Promise.all((data ?? []).map(async (row) => {
    if (!row.preview_branch || !row.preview_sha) return;
    const url = await findSitePreview(config, row.preview_branch, row.preview_sha);
    if (!url) return;
    const { error: failure } = await db.from('studio_site_suggestions').update({ state: 'ready', preview_url: url })
      .eq('code', row.code).eq('state', 'previewing').eq('preview_sha', row.preview_sha).eq('preview_project', config.project)
      .eq('preview_repo', config.repo).eq('preview_base', config.branch);
    if (failure) throw new Error('Could not save the website preview');
  }));
}
