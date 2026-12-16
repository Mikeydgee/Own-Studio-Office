import { workerConfigured } from '../../../lib/config';
import { systemFollowupRepository } from '../../../lib/followup-data';
import { syncFollowups } from '../../../lib/followup-sync';
import { syncEnquiryLeads } from '../../../lib/enquiry-lead-sync';
import { queueWeeklyBriefEmail } from '../../../lib/brief';
import { cronRejection } from '../../../lib/cron-access';
import { sendOwnerNudge } from '../../../lib/owner-notifications';
import { sendWeeklyAccessDigest } from '../../../lib/access-digest';
import { londonToday } from '../../../lib/growth';
import { sendOwnerPush } from '../../../lib/owner-push';
import { removeExpiredFiles } from '../../../lib/intake-files';
import { systemClient } from '../../../lib/supabase';
import { refreshSitePreviews, siteReleaseConfig } from '../../../lib/site-release';
import { sendApprovedMailStep } from '../../../lib/approved-mail';
import { sendWebhook } from '../../../lib/webhook';
import { runTask } from '../../../lib/worker';
import { draftStep, drainWorker, trackWork, workerFailures } from '../../../lib/worker-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  if (!workerConfigured()) return Response.json({ ok: false }, { status: 503 });

  const db = systemClient();
  const { data: run, error: startError } = await db.rpc('studio_start_run');
  if (startError || !run) {
    console.error('Studio Desk worker run could not be started');
    return Response.json({ ok: false }, { status: 503 });
  }

  const today = londonToday();
  const weeklyBrief = trackWork(() => queueWeeklyBriefEmail(today, true), 'weekly_brief');
  const leads = syncEnquiryLeads(today).then(
    (result) => ({ count: result.added, scanned: result.scanned, scanRemaining: result.scanRemaining }),
    () => ({ count: 0, scanned: null, scanRemaining: null, failure: 'enquiry_leads' as const })
  );
  const [reviews, mail, notices, push, webhooks, files, followups, leadOutcome, pruned, digest, brief, previews] = await Promise.all([
    drainWorker(() => runTask().then(draftStep), 'reviews'),
    drainWorker(() => sendApprovedMailStep(), 'client_mail'),
    weeklyBrief.then(() => drainWorker(() => sendOwnerNudge(), 'owner_mail')),
    drainWorker(sendOwnerPush, 'owner_mail'),
    drainWorker(() => sendWebhook(), 'webhooks'),
    trackWork(removeExpiredFiles, 'storage'),
    trackWork(() => syncFollowups(systemFollowupRepository(), today, true), 'followups'),
    leads,
    trackWork(async () => {
      const { data, error } = await db.rpc('studio_prune_auth_session_meta', { p_days: 90 });
      if (error || data === null) throw new Error('Session pruning unavailable');
      return Number(data);
    }, 'session_retention'),
    trackWork(() => sendWeeklyAccessDigest(today, true), 'access_digest'),
    weeklyBrief,
    trackWork(async () => {
      if (!siteReleaseConfig()) return false;
      await refreshSitePreviews();
      return sendOwnerNudge('site_preview');
    }, 'site_previews')
  ]);
  const errors = workerFailures([reviews, mail, notices, push, webhooks, files, followups, leadOutcome, pruned, digest, brief, previews]);
  const { data: finished, error: finishError } = await db.rpc('studio_finish_run', {
    run, errors, reviewed_count: reviews.count, sent_count: mail.count, notified_count: notices.count
  });
  if (!finished || finishError) {
    console.error('Studio Desk scheduled result could not be recorded');
    return Response.json({ ok: false }, { status: 500 });
  }
  if (errors.length) console.error('Studio Desk scheduled processing failed', errors);
  return Response.json({
    ok: errors.length === 0, failures: errors,
    reviews: reviews.count, budgetDeferred: reviews.deferred, sent: mail.count, mailHeld: mail.deferred, notified: notices.count,
    pushed: push.count, webhooks: webhooks.count, expiredFiles: files.count, followups: followups.count,
    leads: leadOutcome.count, enquiryRowsScanned: leadOutcome.scanned, enquiryScanRemaining: leadOutcome.scanRemaining,
    weeklyBrief: brief.count, prunedSessionMeta: pruned.count, accessDigest: digest.count
  }, { status: errors.length ? 500 : 200 });
}
