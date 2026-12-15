import { after } from 'next/server';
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
import { sendApprovedMail } from '../../../lib/approved-mail';
import { sendWebhook } from '../../../lib/webhook';
import { runTask } from '../../../lib/worker';
import type { WorkerError } from '../../../lib/worker-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

async function drain(work: () => Promise<boolean>, kind: WorkerError) {
  let count = 0;
  let failure: WorkerError | undefined;
  // A failed task is deferred, so the next claim can use other queued work.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (!await work()) break;
      count += 1;
    } catch {
      failure = kind;
    }
  }
  return { count, ...(failure ? { failure } : {}) };
}

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  if (!workerConfigured()) return Response.json({ ok: false }, { status: 503 });
  if (siteReleaseConfig()) after(async () => {
    try {
      await refreshSitePreviews();
      await sendOwnerNudge('site_preview');
    } catch {
      console.error('Studio Desk could not check website previews');
    }
  });
  const weeklyBrief = await queueWeeklyBriefEmail().catch(() => false);
  const db = systemClient();
  const { data: run, error: startError } = await db.rpc('studio_start_run');
  if (startError || !run) {
    console.error('Studio Desk worker run could not be started');
    return Response.json({ ok: false }, { status: 503 });
  }

  const [reviews, mail, notices, push, webhooks, files, followups, leads, pruned, digest] = await Promise.all([
    drain(() => runTask().then((result) => Boolean(result.claimed)), 'reviews'),
    drain(sendApprovedMail, 'client_mail'), drain(sendOwnerNudge, 'owner_mail'),
    drain(sendOwnerPush, 'owner_mail'), drain(sendWebhook, 'webhooks'),
    removeExpiredFiles().then((count) => ({ count, failure: undefined })).catch(() => ({ count: 0, failure: 'storage' as const })),
    syncFollowups(systemFollowupRepository()).then((count) => ({ count })).catch(() => ({ count: 0 })),
    syncEnquiryLeads().then((count) => ({ count })).catch(() => ({ count: 0 })),
    (async () => {
      try {
        const { data, error } = await db.rpc('studio_prune_auth_session_meta', { p_days: 90 });
        return error ? 0 : Number(data ?? 0);
      } catch { return 0; }
    })(),
    sendWeeklyAccessDigest(londonToday()).then((sent) => (sent ? 1 : 0)).catch(() => 0)
  ]);
  const errors = [...new Set([reviews.failure, mail.failure, notices.failure, push.failure, webhooks.failure, files.failure].filter((failure) => failure !== undefined))];
  const { data: finished, error: finishError } = await db.rpc('studio_finish_run', {
    run, errors, reviewed_count: reviews.count, sent_count: mail.count, notified_count: notices.count
  });
  if (!finished || finishError || errors.length) {
    console.error('Studio Desk scheduled processing failed', errors);
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ reviews: reviews.count, sent: mail.count, notified: notices.count, pushed: push.count, webhooks: webhooks.count, expiredFiles: files.count, followups: followups.count, leads: leads.count, weeklyBrief: weeklyBrief ? 1 : 0, prunedSessionMeta: pruned, accessDigest: digest });
}
