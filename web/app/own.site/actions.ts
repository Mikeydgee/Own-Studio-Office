'use server';

import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { requireMember } from '../../lib/access';
import { startAgentWorkNow } from '../../lib/agent-wake';
import { recordApproval } from '../../lib/approval-memory';
import { workerConfigured } from '../../lib/config';
import { sendOwnerNudge } from '../../lib/owner-notifications';
import { runOwnSiteScan } from '../../lib/site-scan';
import { attachSitePull, authorizeSiteGitHub, checkSiteConnection, findSitePreview, getSitePull, openSiteDraft,
  refreshSitePreviews, sitePreviewMatches, siteReleaseConfig } from '../../lib/site-release';
import { siteChecks, siteOrigin, type SiteCheck, type SiteSuggestion } from '../../lib/site-suggestions';
import { systemClient } from '../../lib/supabase';

function back(notice: string): never { redirect(`/own.site?notice=${notice}`); }

function notifyAfterPreviewCheck() {
  after(async () => { await sendOwnerNudge('site_preview').catch(() => false); });
}

async function owner() {
  const member = await requireMember();
  if (!member.owner) redirect('/?notice=denied');
  return member;
}

function suggestionCode(form: FormData): SiteCheck {
  const code = form.get('code');
  if (typeof code !== 'string' || !Object.hasOwn(siteChecks, code)) back('unavailable');
  return code as SiteCheck;
}

async function readRequested(form: FormData, db: Awaited<ReturnType<typeof owner>>['db']) {
  const code = suggestionCode(form);
  const { data, error } = await db.from('studio_site_suggestions').select('*').eq('code', code)
    .in('state', ['requested', 'previewing', 'ready', 'approved']).maybeSingle<SiteSuggestion>();
  if (error || !data?.work_id) back('unavailable');
  return data;
}

export async function scanSite() {
  await owner();
  if (!workerConfigured()) back('unavailable');
  back(await runOwnSiteScan().catch(() => 'scan-unavailable'));
}

export async function connectSiteGitHub() {
  const { uid } = await owner();
  const config = siteReleaseConfig();
  if (!config) back('setup');
  const url = await authorizeSiteGitHub(config, uid).catch(() => null);
  if (!url) back('connection');
  redirect(url);
}

export async function checkSiteGitHub() {
  const { uid } = await owner();
  const config = siteReleaseConfig();
  if (!config) back('setup');
  const connected = await checkSiteConnection(config, uid).then(() => true, () => false);
  back(connected ? 'connected' : 'connection');
}

export async function triageSiteSuggestion(form: FormData) {
  const { uid, db } = await owner();
  const code = suggestionCode(form);
  const action = form.get('decision');
  if (!workerConfigured()) back('unavailable');
  const service = systemClient();
  if (action === 'hold' || action === 'dismiss') {
    const { error } = await service.from('studio_site_suggestions').update({ state: action === 'hold' ? 'held' : 'dismissed' })
      .eq('code', code).in('state', ['new', 'held']);
    back(error ? 'unavailable' : action === 'hold' ? 'held' : 'dismissed');
  }
  if (action !== 'implement') back('unavailable');
  const check = siteChecks[code];
  const { data: work, error } = await service.rpc('studio_request_site_work', {
    suggestion: code, actor: uid, task_title: `own.site · ${check.title}`,
    task_detail: `Prepare an implementation brief for ${siteOrigin}. ${check.action} Define how to verify the change on a website preview. Record the evidence from the own.site suggestion and ask for any missing context. Production release requires an owner to test the preview and approve its commit.`
  });
  if (error || !work) back('unavailable');
  if (typeof work === 'string') startAgentWorkNow(work);
  const config = siteReleaseConfig();
  if (!config) back('requested');
  const { data: issue } = await db.from('studio_site_suggestions').select('*').eq('code', code).maybeSingle<SiteSuggestion>();
  if (!issue) back('requested');
  const linked = await openSiteDraft(config, uid, issue).then((pull) => pull ? attachSitePull(config, issue, pull) : false).catch(() => false);
  back(linked ? 'linked' : 'requested');
}

export async function linkSitePull(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const raw = form.get('pull_number');
  const number = typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  if (!number) back('pull');
  const config = siteReleaseConfig();
  if (!config) back('setup');
  const linked = await getSitePull(config, uid, number).then((pull) => attachSitePull(config, issue, pull)).catch(() => false);
  if (!linked) back('pull');
  await refreshSitePreviews().catch(() => undefined);
  notifyAfterPreviewCheck();
  back('linked');
}

export async function prepareSitePreview(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || issue.state !== 'requested') back('setup');
  const linked = await openSiteDraft(config, uid, issue).then((pull) => pull ? attachSitePull(config, issue, pull) : false).catch(() => false);
  back(linked ? 'linked' : 'requested');
}

export async function checkSitePreview(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || !issue.pull_number || !sitePreviewMatches(config, issue)) back('setup');
  try {
    const pull = await getSitePull(config, uid, issue.pull_number);
    if (!await attachSitePull(config, issue, pull)) throw new Error('Suggestion changed');
    await refreshSitePreviews();
  } catch {
    back('connection');
  }
  notifyAfterPreviewCheck();
  back('checked');
}

export async function approveSitePreview(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || issue.state !== 'ready' || !issue.pull_number || !issue.preview_url || !sitePreviewMatches(config, issue) ||
      form.get('tested') !== 'yes' || form.get('sha') !== issue.preview_sha) back('review');
  try {
    const pull = await getSitePull(config, uid, issue.pull_number);
    const head = pull.head;
    if (head.sha !== issue.preview_sha || head.ref !== issue.preview_branch) {
      await attachSitePull(config, issue, pull);
      throw new Error('Preview changed');
    }
    if (await findSitePreview(config, head.ref, head.sha) !== issue.preview_url) throw new Error('Preview unavailable');
    const { data, error } = await systemClient().from('studio_site_suggestions').update({ state: 'approved', approved_at: new Date().toISOString(), approved_by: uid })
      .eq('code', issue.code).eq('state', 'ready').eq('preview_sha', head.sha).eq('preview_url', issue.preview_url).select('code').maybeSingle();
    if (error || !data) throw new Error('Could not approve this preview');
    await recordApproval({
      ownerId: uid,
      agent: 'nick',
      area: 'automation',
      subject: siteChecks[issue.code].title,
      subjectId: issue.task_id,
      body: `The owner approved the website change "${siteChecks[issue.code].title}".`
    });
  } catch {
    back('review');
  }
  back('approved');
}

export async function openApprovedSitePull(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || issue.state !== 'approved' || !issue.pull_number || !sitePreviewMatches(config, issue) ||
      form.get('sha') !== issue.preview_sha) back('review');
  const pull = await getSitePull(config, uid, issue.pull_number).catch(() => null);
  if (!pull) back('connection');
  if (pull.head.sha !== issue.preview_sha || pull.head.ref !== issue.preview_branch) {
    await attachSitePull(config, issue, pull).catch(() => false);
    back('review');
  }
  redirect(`https://github.com/${config.repo}/pull/${pull.number}`);
}
