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
import { sendWebhook } from '../../../lib/webhook';
import { runTask } from '../../../lib/worker';
import { draftStep, drainWorker, trackWork, workerFailures } from '../../../lib/worker-run';
import { runSyncSource, planReminderCycles, type SyncCheckpoint } from '../../../lib/rollout/f04-sync';
import { refreshResponseObligations } from '../../../lib/rollout/f03-runner';
import { planAftercare } from '../../../lib/rollout/f26-aftercare';
import { WorkerTimeoutError } from '../../../lib/worker-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

type StudioDb = ReturnType<typeof systemClient>;

function ensureTime(deadline: number) {
  if (Date.now() >= deadline) throw new WorkerTimeoutError('Rollout jobs reached their time budget');
}

async function syncRolloutCheckpoints(db: StudioDb, deadline: number) {
  let processed = 0;
  const pageSize = 100;
  for (const source of ['enquiries', 'reminders', 'projects'] as const) {
    const { data: prevRow, error: prevError } = await db.from('studio_sync_checkpoint')
      .select('*').eq('source', source).maybeSingle();
    if (prevError) throw new Error(`sync checkpoint read ${source}`);
    const previous = prevRow ? {
      source: prevRow.source, cursor: prevRow.cursor, scanEpoch: prevRow.scan_epoch, highWater: prevRow.high_water,
      lastAttemptAt: prevRow.last_attempt_at, lastSuccessAt: prevRow.last_success_at, lastErrorCode: prevRow.last_error_code,
      pagesProcessed: prevRow.pages_processed, revision: prevRow.revision,
      completeness: (prevRow.completeness as 'complete' | 'partial' | 'unknown') ?? 'unknown'
    } : null;
    const result = await runSyncSource(source, previous, async (afterId, limit) => {
      if (source === 'enquiries') {
        let query = db.from('studio_enquiry_feed').select('id,received_at,recorded_at').order('id', { ascending: true });
        if (afterId) query = query.gt('id', afterId);
        const { data, error } = await query.limit(limit);
        if (error) throw new Error('sync page enquiries');
        return (data ?? []).map((row: Record<string, unknown>) => ({
          id: String(row.id), updatedAt: row.recorded_at ? String(row.recorded_at) : row.received_at ? String(row.received_at) : null
        }));
      }
      if (source === 'projects') {
        let query = db.from('studio_projects').select('id,updated_at').order('id', { ascending: true });
        if (afterId) query = query.gt('id', afterId);
        const { data, error } = await query.limit(limit);
        if (error) throw new Error('sync page projects');
        return (data ?? []).map((row: Record<string, unknown>) => ({
          id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null
        }));
      }
      let query = db.from('studio_followups').select('id,updated_at').order('id', { ascending: true });
      if (afterId) query = query.gt('id', afterId);
      const { data, error } = await query.limit(limit);
      if (error) throw new Error('sync page reminders');
      return (data ?? []).map((row: Record<string, unknown>) => ({
        id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null
      }));
    }, async (checkpoint: SyncCheckpoint) => {
      const { error } = await db.from('studio_sync_checkpoint').upsert({
        source, cursor: checkpoint.cursor, scan_epoch: checkpoint.scanEpoch, high_water: checkpoint.highWater,
        last_attempt_at: checkpoint.lastAttemptAt, last_success_at: checkpoint.lastSuccessAt,
        last_error_code: checkpoint.lastErrorCode, pages_processed: checkpoint.pagesProcessed,
        completeness: checkpoint.completeness, revision: checkpoint.revision,
        updated_at: new Date().toISOString()
      }, { onConflict: 'source' });
      if (error) throw new Error(`sync checkpoint save ${source}`);
    }, { pageSize, maxPages: 20, deadline, nowMs: Date.now });
    processed += result.rowsProcessed;
  }
  return processed;
}

async function refreshReminderCycles(db: StudioDb, deadline: number) {
  const { data: followups, error: followupError } = await db.from('studio_followups')
    .select('id,reason,updated_at,status').in('status', ['open', 'snoozed']).limit(100);
  if (followupError) throw new Error('reminder cycles: followups read failed');
  const { data: existingRows, error: existingError } = await db.from('studio_reminder_cycle').select('*').limit(500);
  if (existingError) throw new Error('reminder cycles: existing read failed');
  const existing = (existingRows ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id), sourceKind: String(row.source_kind), sourceId: String(row.source_id), reason: String(row.reason),
    evidenceVersion: String(row.evidence_version), state: row.state === 'closed' ? 'archived' as const : row.state as 'open' | 'sent' | 'suppressed' | 'snoozed',
    followupId: row.followup_id ? String(row.followup_id) : null, archiveReason: row.suppressed_reason ? String(row.suppressed_reason) : null
  }));
  const candidates = (followups ?? []).map((row: Record<string, unknown>) => ({
    sourceKind: 'followup', sourceId: String(row.id), reason: String(row.reason ?? 'followup'),
    evidenceVersion: String(row.updated_at ?? ''), followupId: String(row.id)
  }));
  const plan = planReminderCycles(candidates, existing, { asOf: new Date().toISOString() });
  let count = 0;
  for (const cycle of [...plan.upsert, ...plan.suppressed]) {
    ensureTime(deadline);
    const state = cycle.state === 'snoozed' ? 'open' : cycle.state === 'archived' ? 'closed' : cycle.state;
    const { error } = await db.from('studio_reminder_cycle').upsert({
      source_kind: cycle.sourceKind, source_id: cycle.sourceId, reason: cycle.reason, evidence_version: cycle.evidenceVersion,
      cycle_key: `${cycle.sourceKind}:${cycle.sourceId}:${cycle.reason}:${cycle.evidenceVersion}`,
      state, followup_id: cycle.followupId ?? null, suppressed_reason: cycle.archiveReason ?? null, updated_at: new Date().toISOString()
    }, { onConflict: 'cycle_key' });
    if (error) throw new Error('reminder cycle save failed');
    count += 1;
  }
  for (const cycle of plan.archive) {
    if (!cycle.id) continue;
    ensureTime(deadline);
    const { error } = await db.from('studio_reminder_cycle')
      .update({ state: 'closed', suppressed_reason: cycle.archiveReason ?? 'superseded', updated_at: new Date().toISOString() })
      .eq('id', cycle.id);
    if (error) throw new Error('reminder cycle archive failed');
    count += 1;
  }
  return count;
}

async function refreshProcurementWatch(db: StudioDb, today: string, deadline: number) {
  const { data: items, error: itemsError } = await db.from('studio_sourcing_items')
    .select('id,terms_revision,expected_on,status').not('expected_on', 'is', null).lt('expected_on', today).limit(25);
  if (itemsError) throw new Error('procurement watch read failed');
  let count = 0;
  for (const item of (items ?? []) as Array<{ id: string; terms_revision: number | null; expected_on: string; status: string }>) {
    ensureTime(deadline);
    if (['delivered', 'cancelled', 'void', 'received'].includes(String(item.status))) continue;
    const revision = item.terms_revision ?? 1;
    const { data: existing, error: existingError } = await db.from('studio_procurement_watch')
      .select('id').eq('item_id', item.id).eq('terms_revision', revision)
      .eq('risk_kind', 'arrival_late').eq('state', 'open').maybeSingle();
    if (existingError) throw new Error('procurement watch lookup failed');
    if (existing) continue;
    const { error } = await db.from('studio_procurement_watch').insert({
      item_id: item.id, terms_revision: revision, risk_kind: 'arrival_late', trigger_on: item.expected_on,
      evidence_ref: `sourcing:${item.id}:${revision}`, state: 'open', affected_work: {}, cost_exposure_pence: null
    });
    if (error) throw new Error('procurement watch save failed');
    count += 1;
  }
  return count;
}

async function refreshCollections(db: StudioDb, today: string, deadline: number) {
  const { data: invoices, error: invoicesError } = await db.from('studio_income')
    .select('id,amount_pence,paid_pence,credit_pence,due_on,status,voided_at')
    .not('due_on', 'is', null).lt('due_on', today).limit(25);
  if (invoicesError) throw new Error('collections read failed');
  let count = 0;
  for (const invoice of (invoices ?? []) as Array<Record<string, unknown>>) {
    ensureTime(deadline);
    if (invoice.voided_at || ['paid', 'void', 'draft'].includes(String(invoice.status))) continue;
    const balance = Number(invoice.amount_pence ?? 0) - Number(invoice.paid_pence ?? 0) - Number(invoice.credit_pence ?? 0);
    if (balance <= 0) continue;
    const { data: existing, error: existingError } = await db.from('studio_collection_case')
      .select('id').eq('invoice_id', String(invoice.id)).maybeSingle();
    if (existingError) throw new Error('collections lookup failed');
    if (existing) continue;
    const { error } = await db.from('studio_collection_case')
      .insert({ invoice_id: String(invoice.id), status: 'open', next_review: today, balance_version: 1 });
    if (error) throw new Error('collections case save failed');
    count += 1;
  }
  return count;
}

async function refreshAftercareCycles(db: StudioDb, today: string, deadline: number) {
  const { data: projects, error: projectsError } = await db.from('studio_projects')
    .select('id,completed_on,completion_handover_revision').not('completed_on', 'is', null).limit(20);
  if (projectsError) throw new Error('aftercare read failed');
  let count = 0;
  for (const project of (projects ?? []) as Array<{ id: string; completed_on: string; completion_handover_revision: number | null }>) {
    ensureTime(deadline);
    const { data: existing, error: existingError } = await db.from('studio_aftercare_cycle')
      .select('id').eq('project_id', project.id).eq('state', 'active').maybeSingle();
    if (existingError) throw new Error('aftercare lookup failed');
    if (existing) continue;
    const result = planAftercare(project.id, project.completion_handover_revision ?? 0, today, {
      completion: { verified: true, verifiedOn: project.completed_on }, asOf: today
    });
    if (!result.ok || result.action !== 'create' || !result.anchorOn) continue;
    const { error } = await db.from('studio_aftercare_cycle').insert({
      project_id: project.id, handover_revision: result.revision, anchor_on: result.anchorOn,
      reason: result.anchorReason ?? 'legacy_completion', state: result.state === 'invalid' ? 'paused' : result.state,
      next_check: result.nextCheck, suspension_reason: result.reason, checkpoints: result.checkpoints
    });
    if (error) throw new Error('aftercare cycle save failed');
    count += 1;
  }
  return count;
}

async function runRolloutJobs(db: StudioDb, today: string, deadline: number) {
  const counts = await Promise.all([
    syncRolloutCheckpoints(db, deadline), refreshReminderCycles(db, deadline),
    refreshResponseObligations(db, new Date().toISOString()).then((result) => {
      if (result.failed > 0) throw new Error('response obligations pass failed');
      return result.created + result.updated;
    }),
    refreshProcurementWatch(db, today, deadline), refreshCollections(db, today, deadline), refreshAftercareCycles(db, today, deadline)
  ]);
  ensureTime(deadline);
  return counts.reduce((sum, value) => sum + value, 0);
}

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
  const deadline = Date.now() + 70_000;
  const weeklyBrief = trackWork(() => queueWeeklyBriefEmail(today, true), 'weekly_brief');
  const leads = syncEnquiryLeads(today).then(
    (result) => ({ count: result.added, scanned: result.scanned, scanRemaining: result.scanRemaining }),
    () => ({ count: 0, scanned: null, scanRemaining: null, failure: 'enquiry_leads' as const })
  );
  const [reviews, mail, notices, push, webhooks, chats, slack, files, followups, leadOutcome, pruned, digest, brief, previews, rollout] = await Promise.all([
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
    trackWork(() => runRolloutJobs(db, today, deadline), 'rollout')
  ]);
  const errors = workerFailures([reviews, mail, notices, push, webhooks, chats, slack, files, followups, leadOutcome, pruned, digest, brief, previews, rollout]);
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
    pushed: push.count, webhooks: webhooks.count, replies: chats.count, slack: slack.count, expiredFiles: files.count, followups: followups.count,
    leads: leadOutcome.count, enquiryRowsScanned: leadOutcome.scanned, enquiryScanRemaining: leadOutcome.scanRemaining,
    weeklyBrief: brief.count, prunedSessionMeta: pruned.count, accessDigest: digest.count,
    rolloutJobs: rollout.count
  }, { status: errors.length ? 500 : 200 });
}
