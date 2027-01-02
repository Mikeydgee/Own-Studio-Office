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
import { replyToChatTurns } from '../../../lib/chat-replies';
import { postPendingSlackMessages } from '../../../lib/slack-sync';
import { sendSlackFailureAlerts } from '../../../lib/slack-alerts';
import { syncPendingMemories } from '../../../lib/memory-sync';
import { sendWebhook } from '../../../lib/webhook';
import { runTask } from '../../../lib/worker';
import { draftStep, drainWorker, trackWork, workerFailures } from '../../../lib/worker-run';
import { runRolloutJobs, type RolloutRunResult } from '../../../lib/rollout/cron-jobs';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

/** Rollout jobs stop claiming work after 45 s, leaving half the 90 s limit for drains. */
export const ROLLOUT_BUDGET_MS = 45_000;

export async function GET(request: Request) {
  const rejection = cronRejection(request);
  if (rejection) return rejection;
  if (!workerConfigured()) return Response.json({ ok: false }, { status: 503 });

  const startedAt = Date.now();
  const db = systemClient();
  const { data: run, error: startError } = await db.rpc('studio_start_run');
  if (startError || !run) {
    console.error('Studio Desk worker run could not be started');
    return Response.json({ ok: false }, { status: 503 });
  }

  const today = londonToday();
  const deadline = Date.now() + 70_000;
  const weeklyBrief = trackWork(() => queueWeeklyBriefEmail(today, true), 'weekly_brief');
  const leads = syncEnquiryLeads(today).then(
    (result) => ({ count: result.added, scanned: result.scanned, scanRemaining: result.scanRemaining }),
    () => ({ count: 0, scanned: null, scanRemaining: null, failure: 'enquiry_leads' as const })
  );
  let rolloutRun: RolloutRunResult | null = null;
  const rollout = trackWork(async () => {
    rolloutRun = await runRolloutJobs({
      db, today,
      now: () => new Date().toISOString(),
      deadlineAt: startedAt + ROLLOUT_BUDGET_MS
    });
    const metrics = {
      job: 'rollout', durationsMs: rolloutRun.durationsMs, counts: rolloutRun.counts,
      deferred: rolloutRun.deferred, truncated: rolloutRun.truncated, errors: rolloutRun.errors
    };
    if (rolloutRun.failures.length || rolloutRun.deferred.length || rolloutRun.truncated.length) {
      console.error('Studio Desk rollout jobs', JSON.stringify(metrics));
    }
    if (rolloutRun.failures.length) {
      throw new Error(`rollout jobs failed: ${rolloutRun.failures.join(', ')}`);
    }
    return rolloutRun.count;
  }, 'rollout');
  const [reviews, mail, notices, push, webhooks, chats, slack, files, followups, leadOutcome, pruned, digest, brief, previews, rolloutOutcome, alerts, memory] = await Promise.all([
    drainWorker(() => runTask().then(draftStep), 'reviews', { deadline }),
    drainWorker(() => sendApprovedMailStep(), 'client_mail', { deadline }),
    weeklyBrief.then(() => drainWorker(() => sendOwnerNudge(), 'owner_mail', { deadline })),
    drainWorker(sendOwnerPush, 'owner_mail', { deadline }),
    drainWorker(() => sendWebhook(), 'webhooks', { deadline }),
    drainWorker(() => replyToChatTurns(), 'chat', { deadline }),
    drainWorker(() => postPendingSlackMessages(), 'slack', { deadline }),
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
    }, 'site_previews'),
    rollout,
    trackWork(() => sendSlackFailureAlerts(), 'alerts'),
    trackWork(() => syncPendingMemories(), 'memory')
  ]);
  const errors = workerFailures([reviews, mail, notices, push, webhooks, chats, slack, files, followups, leadOutcome, pruned, digest, brief, previews, rolloutOutcome, alerts, memory]);
  const { data: finished, error: finishError } = await db.rpc('studio_finish_run', {
    run, errors, reviewed_count: reviews.count, sent_count: mail.count, notified_count: notices.count
  });
  if (!finished || finishError) {
    console.error('Studio Desk scheduled result could not be recorded');
    return Response.json({ ok: false }, { status: 500 });
  }
  if (errors.length) console.error('Studio Desk scheduled processing failed', errors);
  const rolloutMetrics = rolloutRun as RolloutRunResult | null;
  return Response.json({
    ok: errors.length === 0, failures: errors,
    reviews: reviews.count, budgetDeferred: reviews.deferred, sent: mail.count, mailHeld: mail.deferred, notified: notices.count,
    pushed: push.count, webhooks: webhooks.count, replies: chats.count, slack: slack.count, alerts: alerts.count, memory: memory.count, expiredFiles: files.count, followups: followups.count,
    leads: leadOutcome.count, enquiryRowsScanned: leadOutcome.scanned, enquiryScanRemaining: leadOutcome.scanRemaining,
    weeklyBrief: brief.count, prunedSessionMeta: pruned.count, accessDigest: digest.count,
    rolloutJobs: rolloutOutcome.count,
    rolloutDurationsMs: rolloutMetrics?.durationsMs ?? {},
    rolloutDeferred: rolloutMetrics?.deferred ?? [],
    rolloutTruncated: rolloutMetrics?.truncated ?? []
  }, { status: errors.length ? 500 : 200 });
}
