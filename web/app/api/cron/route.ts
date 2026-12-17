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
import { syncPage, planReminderCycles } from '../../../lib/rollout/f04-sync';
import { upsertResponse } from '../../../lib/rollout/f03-response';
import { planAftercare } from '../../../lib/rollout/f26-aftercare';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

type StudioDb = ReturnType<typeof systemClient>;

async function syncRolloutCheckpoints(db: StudioDb) {
  let processed = 0;
  for (const source of ['enquiries', 'reminders', 'projects'] as const) {
    const { data: prevRow } = await db.from('studio_sync_checkpoint').select('*').eq('source', source).maybeSingle();
    const previous = prevRow ? {
      source: prevRow.source, cursor: prevRow.cursor, scanEpoch: prevRow.scan_epoch, highWater: prevRow.high_water,
      lastAttemptAt: prevRow.last_attempt_at, lastSuccessAt: prevRow.last_success_at, lastErrorCode: prevRow.last_error_code,
      pagesProcessed: prevRow.pages_processed, revision: prevRow.revision,
      completeness: (prevRow.completeness as 'complete' | 'partial' | 'unknown') ?? 'unknown'
    } : null;
    let rows: Array<{ id: string; updatedAt?: string | null }> = [];
    if (source === 'enquiries') {
      const { data } = await db.from('studio_enquiry_feed').select('id,received_at,recorded_at').order('id', { ascending: true }).limit(100);
      rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.recorded_at ? String(row.recorded_at) : row.received_at ? String(row.received_at) : null }));
    } else if (source === 'projects') {
      const { data } = await db.from('studio_projects').select('id,updated_at').order('id', { ascending: true }).limit(100);
      rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null }));
    } else {
      const { data } = await db.from('studio_followups').select('id,updated_at').order('id', { ascending: true }).limit(100);
      rows = (data ?? []).map((row: Record<string, unknown>) => ({ id: String(row.id), updatedAt: row.updated_at ? String(row.updated_at) : null }));
    }
    const result = syncPage(source, prevRow?.cursor ?? null, prevRow?.scan_epoch ?? new Date().toISOString(), {
      rows, previous, now: new Date().toISOString()
    });
    const cp = result.checkpoint;
    const { error } = await db.from('studio_sync_checkpoint').upsert({
      source, cursor: cp.cursor, scan_epoch: cp.scanEpoch, high_water: cp.highWater,
      last_attempt_at: cp.lastAttemptAt, last_success_at: cp.lastSuccessAt, last_error_code: cp.lastErrorCode,
      pages_processed: cp.pagesProcessed, completeness: cp.completeness, revision: cp.revision,
      updated_at: new Date().toISOString()
    }, { onConflict: 'source' });
    if (error) throw new Error(`sync checkpoint ${source}`);
    processed += result.changes.length;
  }
  return processed;
}

async function refreshReminderCycles(db: StudioDb) {
  const { data: followups } = await db.from('studio_followups').select('id,reason,updated_at,status').in('status', ['open', 'snoozed']).limit(100);
  const { data: existingRows } = await db.from('studio_reminder_cycle').select('*').limit(500);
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
    const state = cycle.state === 'snoozed' ? 'open' : cycle.state === 'archived' ? 'closed' : cycle.state;
    const { error } = await db.from('studio_reminder_cycle').upsert({
      source_kind: cycle.sourceKind, source_id: cycle.sourceId, reason: cycle.reason, evidence_version: cycle.evidenceVersion,
      cycle_key: `${cycle.sourceKind}:${cycle.sourceId}:${cycle.reason}:${cycle.evidenceVersion}`,
      state, followup_id: cycle.followupId ?? null, suppressed_reason: cycle.archiveReason ?? null, updated_at: new Date().toISOString()
    }, { onConflict: 'cycle_key' });
    if (!error) count += 1;
  }
  for (const cycle of plan.archive) {
    if (!cycle.id) continue;
    const { error } = await db.from('studio_reminder_cycle').update({ state: 'closed', suppressed_reason: cycle.archiveReason ?? 'superseded', updated_at: new Date().toISOString() }).eq('id', cycle.id);
    if (!error) count += 1;
  }
  return count;
}

async function refreshResponseObligations(db: StudioDb) {
  const { data: feed } = await db.from('studio_enquiry_feed').select('id,received_at').not('received_at', 'is', null).order('received_at', { ascending: false }).limit(50);
  let count = 0;
  for (const row of (feed ?? []) as Array<{ id: string; received_at: string }>) {
    const { data: existing } = await db.from('studio_response_obligation').select('id').eq('enquiry_id', row.id).maybeSingle();
    if (existing) continue;
    const result = upsertResponse(row.id, `cron:${row.id}`, 'london-09-17', { receivedAt: row.received_at, now: new Date().toISOString() });
    if (!result.ok || !result.obligation?.dueAt) continue;
    const obligation = result.obligation;
    const { error } = await db.from('studio_response_obligation').insert({
      enquiry_id: row.id, received_at: obligation.receivedAt, due_at: obligation.dueAt, assignee: obligation.assignee,
      calendar_id: obligation.calendarId, calendar_version: obligation.calendarVersion, urgent: obligation.urgent,
      state: obligation.state, acknowledged_at: obligation.acknowledgedAt, first_response_at: obligation.firstResponseAt,
      evidence_ref: obligation.evidenceRef, exclusion_reason: obligation.exclusionReason, revision: obligation.revision
    });
    if (!error) count += 1;
  }
  return count;
}

async function refreshProcurementWatch(db: StudioDb, today: string) {
  const { data: items } = await db.from('studio_sourcing_items').select('id,terms_revision,expected_on,status').not('expected_on', 'is', null).lt('expected_on', today).limit(25);
  let count = 0;
  for (const item of (items ?? []) as Array<{ id: string; terms_revision: number | null; expected_on: string; status: string }>) {
    if (['delivered', 'cancelled', 'void', 'received'].includes(String(item.status))) continue;
    const revision = item.terms_revision ?? 1;
    const { data: existing } = await db.from('studio_procurement_watch').select('id').eq('item_id', item.id).eq('terms_revision', revision).eq('risk_kind', 'arrival_late').eq('state', 'open').maybeSingle();
    if (existing) continue;
    const { error } = await db.from('studio_procurement_watch').insert({
      item_id: item.id, terms_revision: revision, risk_kind: 'arrival_late', trigger_on: item.expected_on,
      evidence_ref: `sourcing:${item.id}:${revision}`, state: 'open', affected_work: {}, cost_exposure_pence: null
    });
    if (!error) count += 1;
  }
  return count;
}

async function refreshCollections(db: StudioDb, today: string) {
  const { data: invoices } = await db.from('studio_income').select('id,amount_pence,paid_pence,credit_pence,due_on,status,voided_at').not('due_on', 'is', null).lt('due_on', today).limit(25);
  let count = 0;
  for (const invoice of (invoices ?? []) as Array<Record<string, unknown>>) {
    if (invoice.voided_at || ['paid', 'void', 'draft'].includes(String(invoice.status))) continue;
    const balance = Number(invoice.amount_pence ?? 0) - Number(invoice.paid_pence ?? 0) - Number(invoice.credit_pence ?? 0);
    if (balance <= 0) continue;
    const { data: existing } = await db.from('studio_collection_case').select('id').eq('invoice_id', String(invoice.id)).maybeSingle();
    if (existing) continue;
    const { error } = await db.from('studio_collection_case').insert({ invoice_id: String(invoice.id), status: 'open', next_review: today, balance_version: 1 });
    if (!error) count += 1;
  }
  return count;
}

async function refreshAftercareCycles(db: StudioDb, today: string) {
  const { data: projects } = await db.from('studio_projects').select('id,completed_on,completion_handover_revision').not('completed_on', 'is', null).limit(20);
  let count = 0;
  for (const project of (projects ?? []) as Array<{ id: string; completed_on: string; completion_handover_revision: number | null }>) {
    const { data: existing } = await db.from('studio_aftercare_cycle').select('id').eq('project_id', project.id).eq('state', 'active').maybeSingle();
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
    if (!error) count += 1;
  }
  return count;
}

async function runRolloutJobs(db: StudioDb, today: string) {
  const counts = await Promise.all([
    syncRolloutCheckpoints(db), refreshReminderCycles(db), refreshResponseObligations(db),
    refreshProcurementWatch(db, today), refreshCollections(db, today), refreshAftercareCycles(db, today)
  ]);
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
  const weeklyBrief = trackWork(() => queueWeeklyBriefEmail(today, true), 'weekly_brief');
  const leads = syncEnquiryLeads(today).then(
    (result) => ({ count: result.added, scanned: result.scanned, scanRemaining: result.scanRemaining }),
    () => ({ count: 0, scanned: null, scanRemaining: null, failure: 'enquiry_leads' as const })
  );
  const [reviews, mail, notices, push, webhooks, files, followups, leadOutcome, pruned, digest, brief, previews, rollout] = await Promise.all([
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
    }, 'site_previews'),
    trackWork(() => runRolloutJobs(db, today), 'followups')
  ]);
  const errors = workerFailures([reviews, mail, notices, push, webhooks, files, followups, leadOutcome, pruned, digest, brief, previews, rollout]);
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
    weeklyBrief: brief.count, prunedSessionMeta: pruned.count, accessDigest: digest.count,
    rolloutJobs: rollout.count
  }, { status: errors.length ? 500 : 200 });
}
