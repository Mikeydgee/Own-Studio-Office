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
import { siteChecks, siteOrigin, sitePageHref, siteReturnHref, type SiteCheck, type SiteSuggestion } from '../../lib/site-suggestions';
import { systemClient } from '../../lib/supabase';

function back(notice: string, form?: FormData): never {
  redirect(form ? siteReturnHref(form.get('return'), notice) : sitePageHref({ notice }));
}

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
  if (typeof code !== 'string' || !Object.hasOwn(siteChecks, code)) back('unavailable', form);
  return code as SiteCheck;
}

async function readRequested(form: FormData, db: Awaited<ReturnType<typeof owner>>['db']) {
  const code = suggestionCode(form);
  const { data, error } = await db.from('studio_site_suggestions').select('*').eq('code', code)
    .in('state', ['requested', 'previewing', 'ready', 'approved']).maybeSingle<SiteSuggestion>();
  if (error || !data?.work_id) back('unavailable', form);
  return data;
}

/** Store only a boolean, a time and a generic note. Never provider payloads or tokens. */
async function rememberConnectionCheck(ok: boolean) {
  await systemClient().from('studio_site_scan').update({
    connection_checked_at: new Date().toISOString(),
    connection_ok: ok,
    connection_note: ok ? null : 'GitHub access or the matching Vercel project and domain could not be verified. Confirm the GitHub sign-in and Vercel settings, then check again.'
  }).eq('id', true);
}

export async function scanSite(form?: FormData) {
  await owner();
  if (!workerConfigured()) back('unavailable', form);
  const result = await runOwnSiteScan().catch(() => 'scan-unavailable');
  back(result, form);
}

export async function connectSiteGitHub(form?: FormData) {
  const { uid } = await owner();
  const config = siteReleaseConfig();
  if (!config) back('setup', form);
  const url = await authorizeSiteGitHub(config, uid).catch(() => null);
  if (!url) back('connection', form);
  redirect(url);
}

export async function checkSiteGitHub(form?: FormData) {
  const { uid } = await owner();
  const config = siteReleaseConfig();
  if (!config) back('setup', form);
  const connected = await checkSiteConnection(config, uid).then(() => true, () => false);
  await rememberConnectionCheck(connected).catch(() => undefined);
  back(connected ? 'connected' : 'connection', form);
}

export async function triageSiteSuggestion(form: FormData) {
  const { uid, db } = await owner();
  const code = suggestionCode(form);
  const action = form.get('decision');
  if (!workerConfigured()) back('unavailable', form);
  const service = systemClient();
  if (action === 'hold' || action === 'dismiss' || action === 'restore') {
    const state = action === 'hold' ? 'held' : action === 'dismiss' ? 'dismissed' : 'new';
    const from = action === 'restore' ? ['held'] : ['new', 'held'];
    const { data: changed, error } = await service.from('studio_site_suggestions').update({ state })
      .eq('code', code).in('state', from).select('code').maybeSingle();
    if (error || !changed) back('unavailable', form);
    back(action === 'hold' ? 'held' : action === 'dismiss' ? 'dismissed' : 'restored', form);
  }
  if (action !== 'implement') back('unavailable', form);
  const check = siteChecks[code];
  const { data: work, error } = await service.rpc('studio_request_site_work', {
    suggestion: code, actor: uid, task_title: `own.site · ${check.title}`,
    task_detail: `Prepare an implementation brief for ${siteOrigin}. ${check.action} Define how to verify the change on a website preview. Record the evidence from the own.site suggestion and ask for any missing context. Production release requires an owner to test the preview and approve its commit.`
  });
  if (error || !work) back('unavailable', form);
  if (typeof work === 'string') startAgentWorkNow(work);
  const config = siteReleaseConfig();
  if (!config) back('requested', form);
  const { data: issue } = await db.from('studio_site_suggestions').select('*').eq('code', code).maybeSingle<SiteSuggestion>();
  if (!issue) back('requested', form);
  const linked = await openSiteDraft(config, uid, issue).then((pull) => pull ? attachSitePull(config, issue, pull) : false).catch(() => false);
  back(linked ? 'linked' : 'requested', form);
}

export async function linkSitePull(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const raw = form.get('pull_number');
  const number = typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  if (!number) back('pull', form);
  const config = siteReleaseConfig();
  if (!config) back('setup', form);
  const linked = await getSitePull(config, uid, number).then((pull) => attachSitePull(config, issue, pull)).catch(() => false);
  if (!linked) back('pull', form);
  await refreshSitePreviews().catch(() => undefined);
  notifyAfterPreviewCheck();
  back('linked', form);
}

export async function prepareSitePreview(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || issue.state !== 'requested') back('setup', form);
  const linked = await openSiteDraft(config, uid, issue).then((pull) => pull ? attachSitePull(config, issue, pull) : false).catch(() => false);
  back(linked ? 'linked' : 'requested', form);
}

export async function checkSitePreview(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || !issue.pull_number || !sitePreviewMatches(config, issue)) back('setup', form);
  try {
    const pull = await getSitePull(config, uid, issue.pull_number);
    if (!await attachSitePull(config, issue, pull)) throw new Error('Suggestion changed');
    await refreshSitePreviews();
  } catch {
    back('connection', form);
  }
  notifyAfterPreviewCheck();
  back('checked', form);
}

export async function approveSitePreview(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || issue.state !== 'ready' || !issue.pull_number || !issue.preview_url || !sitePreviewMatches(config, issue) ||
      form.get('tested') !== 'yes' || form.get('sha') !== issue.preview_sha) back('review', form);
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
    back('review', form);
  }
  back('approved', form);
}

export async function openApprovedSitePull(form: FormData) {
  const { uid, db } = await owner();
  const issue = await readRequested(form, db);
  const config = siteReleaseConfig();
  if (!config || issue.state !== 'approved' || !issue.pull_number || !sitePreviewMatches(config, issue) ||
      form.get('sha') !== issue.preview_sha) back('review', form);
  const pull = await getSitePull(config, uid, issue.pull_number).catch(() => null);
  if (!pull) back('connection', form);
  if (pull.head.sha !== issue.preview_sha || pull.head.ref !== issue.preview_branch) {
    await attachSitePull(config, issue, pull).catch(() => false);
    back('review', form);
  }
  redirect(`https://github.com/${config.repo}/pull/${pull.number}`);
}
