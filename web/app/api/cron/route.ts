import { after } from 'next/server';
import { workerConfigured } from '../../../lib/config';
import { systemFollowupRepository } from '../../../lib/followup-data';
import { syncFollowups } from '../../../lib/followup-sync';
import { syncEnquiryLeads } from '../../../lib/enquiry-lead-sync';
import { queueWeeklyBriefEmail } from '../../../lib/brief';
import { cronRejection } from '../../../lib/cron-access';
import { sendOwnerNudge } from '../../../lib/owner-notifications';
import { sendOwnerPush } from '../../../lib/owner-push';
import { removeExpiredFiles } from '../../../lib/intake-files';
import { systemClient } from '../../../lib/supabase';
import { refreshSitePreviews, siteReleaseConfig } from '../../../lib/site-release';
import { sendApprovedMail } from '../../../lib/approved-mail';
import { replyToChatTurns } from '../../../lib/chat-replies';
import { postPendingSlackMessages } from '../../../lib/slack-sync';
import { sendWebhook } from '../../../lib/webhook';
import { runTask } from '../../../lib/worker';
import type { WorkerError } from '../../../lib/worker-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

async function drain(work: () => Promise<boolean>, kind: WorkerError) {
  let count = 0;
  try {
    while (count < 3 && await work()) count += 1;
    return { count };
  } catch {
    return { count, failure: kind };
  }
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

  const [reviews, mail, notices, push, webhooks, chats, slack, files, followups, leads] = await Promise.all([
    drain(runTask, 'reviews'), drain(sendApprovedMail, 'client_mail'), drain(sendOwnerNudge, 'owner_mail'),
    drain(sendOwnerPush, 'owner_mail'), drain(sendWebhook, 'webhooks'),
    drain(replyToChatTurns, 'chat'), drain(postPendingSlackMessages, 'slack'),
    removeExpiredFiles().then((count) => ({ count, failure: undefined })).catch(() => ({ count: 0, failure: 'storage' as const })),
    syncFollowups(systemFollowupRepository()).then((count) => ({ count })).catch(() => ({ count: 0 })),
    syncEnquiryLeads().then((count) => ({ count })).catch(() => ({ count: 0 }))
  ]);
  const errors = [...new Set([reviews.failure, mail.failure, notices.failure, push.failure, webhooks.failure, chats.failure, slack.failure, files.failure].filter((failure) => failure !== undefined))];
  const { data: finished, error: finishError } = await db.rpc('studio_finish_run', {
    run, errors, reviewed_count: reviews.count, sent_count: mail.count, notified_count: notices.count
  });
  if (!finished || finishError || errors.length) {
    console.error('Studio Desk scheduled processing failed', errors);
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ reviews: reviews.count, sent: mail.count, notified: notices.count, pushed: push.count, webhooks: webhooks.count, replies: chats.count, slack: slack.count, expiredFiles: files.count, followups: followups.count, leads: leads.count, weeklyBrief: weeklyBrief ? 1 : 0 });
}
