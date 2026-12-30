import { syncPage, planReminderCycles } from './f04-sync.ts';
import { upsertResponse, type ResponseObligation } from './f03-response.ts';
import { planAftercare } from './f26-aftercare.ts';

type Db = { from: (table: string) => any };
type Row = Record<string, any>;

export interface RolloutJobClock {
  db: Db;
  today: string;
  /** Current ISO time. Injectable so tests can freeze the clock. */
  now?: () => string;
  /** Epoch milliseconds after which no new page or write batch is claimed. */
  deadlineAt?: number;
  pageSize?: number;
  maxRows?: number;
}

export interface RolloutRunResult {
  count: number;
  counts: Record<string, number>;
  failures: string[];
  errors: Record<string, string>;
  deferred: string[];
  truncated: string[];
  durationsMs: Record<string, number>;
}

interface JobOutcome { count: number; deferred?: boolean; truncated?: boolean }

function isoNow(ctx: RolloutJobClock): string {
  return (ctx.now ? ctx.now() : new Date().toISOString());
}

function pastDeadline(ctx: RolloutJobClock): boolean {
  return typeof ctx.deadlineAt === 'number' && Date.now() >= ctx.deadlineAt;
}

/**
 * Keyset page reader. Stops on a short page, a row cap (truncated) or the
 * deadline (deferred) so the caller never claims work it cannot finish.
 */
async function eachPage(
  ctx: RolloutJobClock,
  table: string,
  columns: string,
  pageSize: number,
  maxRows: number,
  onPage: (rows: Row[], index: number) => Promise<void>,
  filter?: (query: any) => any
): Promise<{ rows: number; deferred: boolean; truncated: boolean }> {
  let cursor: string | null = null;
  let total = 0;
  let index = 0;
  for (;;) {
    if (pastDeadline(ctx)) return { rows: total, deferred: true, truncated: false };
    let query = ctx.db.from(table).select(columns).order('id', { ascending: true }).limit(pageSize);
    if (filter) query = filter(query);
    if (cursor) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw new Error(`${table} read failed: ${error.message ?? String(error)}`);
    const rows = (data ?? []) as Row[];
    if (!rows.length) break;
    await onPage(rows, index);
    index += 1;
    total += rows.length;
    cursor = String(rows[rows.length - 1].id);
    if (rows.length < pageSize) break;
    if (total >= maxRows) return { rows: total, deferred: false, truncated: true };
  }
  return { rows: total, deferred: false, truncated: false };
}

async function syncRolloutCheckpoints(ctx: RolloutJobClock): Promise<JobOutcome> {
  const { db } = ctx;
  let processed = 0;
  let deferred = false;
  let truncated = false;
  for (const source of ['enquiries', 'reminders', 'projects'] as const) {
    if (pastDeadline(ctx)) { deferred = true; break; }
    const { data: prevRow, error: prevError } = await db.from('studio_sync_checkpoint')
      .select('*').eq('source', source).maybeSingle();
    if (prevError) throw new Error(`sync checkpoint ${source} read failed`);
    const previous = prevRow ? {
      source: prevRow.source, cursor: prevRow.cursor, scanEpoch: prevRow.scan_epoch, highWater: prevRow.high_water,
      lastAttemptAt: prevRow.last_attempt_at, lastSuccessAt: prevRow.last_success_at, lastErrorCode: prevRow.last_error_code,
      pagesProcessed: prevRow.pages_processed, revision: prevRow.revision,
      completeness: (prevRow.completeness as 'complete' | 'partial' | 'unknown') ?? 'unknown'
    } : null;
    const rows: Array<{ id: string; updatedAt?: string | null }> = [];
    const table = source === 'enquiries' ? 'studio_enquiry_feed' : source === 'projects' ? 'studio_projects' : 'studio_followups';
    const columns = source === 'enquiries' ? 'id,received_at,recorded_at'
      : source === 'projects' ? 'id,updated_at' : 'id,updated_at';
    const page = await eachPage(ctx, table, columns, 100, 2000, async (batch) => {
      for (const row of batch) {
        rows.push({
          id: String(row.id),
          updatedAt: source === 'enquiries'
            ? (row.recorded_at ? String(row.recorded_at) : row.received_at ? String(row.received_at) : null)
            : row.updated_at ? String(row.updated_at) : null
        });
      }
    });
    if (page.deferred) deferred = true;
    if (page.truncated) truncated = true;
    const at = isoNow(ctx);
    const result = syncPage(source, prevRow?.cursor ?? null, prevRow?.scan_epoch ?? at, {
      rows, previous, now: at
    });
    const cp = result.checkpoint;
    const { error } = await db.from('studio_sync_checkpoint').upsert({
      source, cursor: cp.cursor, scan_epoch: cp.scanEpoch, high_water: cp.highWater,
      last_attempt_at: cp.lastAttemptAt, last_success_at: cp.lastSuccessAt, last_error_code: cp.lastErrorCode,
      pages_processed: cp.pagesProcessed, completeness: cp.completeness, revision: cp.revision,
      updated_at: at
    }, { onConflict: 'source' });
    if (error) throw new Error(`sync checkpoint ${source} write failed`);
    processed += result.changes.length;
  }
  return { count: processed, deferred, truncated };
}

async function refreshReminderCycles(ctx: RolloutJobClock): Promise<JobOutcome> {
  const { db } = ctx;
  const followups: Row[] = [];
  const followupPages = await eachPage(ctx, 'studio_followups', 'id,reason,updated_at,status', 100, 2000,
    async (rows) => { followups.push(...rows); },
    (query) => query.in('status', ['open', 'snoozed']));
  const existingRows: Row[] = [];
  const existingPages = await eachPage(ctx, 'studio_reminder_cycle', '*', 500, 5000,
    async (rows) => { existingRows.push(...rows); });
  const existing = existingRows.map((row) => ({
    id: String(row.id), sourceKind: String(row.source_kind), sourceId: String(row.source_id), reason: String(row.reason),
    evidenceVersion: String(row.evidence_version), state: row.state === 'closed' ? 'archived' as const : row.state as 'open' | 'sent' | 'suppressed' | 'snoozed',
    followupId: row.followup_id ? String(row.followup_id) : null, archiveReason: row.suppressed_reason ? String(row.suppressed_reason) : null
  }));
  const candidates = followups.map((row) => ({
    sourceKind: 'followup', sourceId: String(row.id), reason: String(row.reason ?? 'followup'),
    evidenceVersion: String(row.updated_at ?? ''), followupId: String(row.id)
  }));
  const at = isoNow(ctx);
  const plan = planReminderCycles(candidates, existing, { asOf: at });
  if (pastDeadline(ctx)) {
    return { count: 0, deferred: true, truncated: followupPages.truncated || existingPages.truncated };
  }
  let count = 0;
  const rows = [...plan.upsert, ...plan.suppressed].map((cycle) => ({
    source_kind: cycle.sourceKind, source_id: cycle.sourceId, reason: cycle.reason, evidence_version: cycle.evidenceVersion,
    cycle_key: `${cycle.sourceKind}:${cycle.sourceId}:${cycle.reason}:${cycle.evidenceVersion}`,
    state: cycle.state === 'snoozed' ? 'open' : cycle.state === 'archived' ? 'closed' : cycle.state,
    followup_id: cycle.followupId ?? null, suppressed_reason: cycle.archiveReason ?? null, updated_at: at
  }));
  for (let index = 0; index < rows.length; index += 200) {
    if (pastDeadline(ctx)) return { count, deferred: true, truncated: followupPages.truncated || existingPages.truncated };
    const chunk = rows.slice(index, index + 200);
    const { error } = await db.from('studio_reminder_cycle').upsert(chunk, { onConflict: 'cycle_key' });
    if (error) throw new Error('reminder cycle write failed');
    count += chunk.length;
  }
  const archiveIds = plan.archive.map((cycle) => cycle.id).filter((id): id is string => Boolean(id));
  for (let index = 0; index < archiveIds.length; index += 200) {
    if (pastDeadline(ctx)) return { count, deferred: true, truncated: followupPages.truncated || existingPages.truncated };
    const ids = archiveIds.slice(index, index + 200);
    const { error } = await db.from('studio_reminder_cycle')
      .update({ state: 'closed', suppressed_reason: 'superseded', updated_at: at }).in('id', ids);
    if (error) throw new Error('reminder cycle archive failed');
    count += ids.length;
  }
  return { count, deferred: followupPages.deferred || existingPages.deferred, truncated: followupPages.truncated || existingPages.truncated };
}

export function mapStoredObligation(row: Row, nowIso: string): ResponseObligation {
  const enquiryId = String(row.enquiry_id ?? '');
  return {
    id: String(row.id ?? ''), enquiryId, receiptRef: `stored:${enquiryId}`,
    receivedAt: String(row.received_at ?? ''), dueAt: row.due_at ? String(row.due_at) : null,
    assignee: row.assignee ? String(row.assignee) : null, calendarId: String(row.calendar_id ?? 'london-09-17'),
    calendarVersion: Number(row.calendar_version ?? 1), urgent: Boolean(row.urgent),
    acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
    firstResponseAt: row.first_response_at ? String(row.first_response_at) : null,
    evidenceRef: row.evidence_ref ? String(row.evidence_ref) : null,
    exclusionReason: row.exclusion_reason ? String(row.exclusion_reason) : null,
    state: (row.state as ResponseObligation['state']) ?? 'open', snoozedUntil: null,
    revision: Number(row.revision ?? 1), notifications: { dueSoon: false, breached: false },
    linkedFollowupId: row.followup_id ? String(row.followup_id) : null,
    warnings: [], manualTriage: false
  };
}

async function refreshResponseObligations(ctx: RolloutJobClock): Promise<JobOutcome> {
  const { db } = ctx;
  const nowIso = isoNow(ctx);
  let count = 0;
  let deferred = false;
  let truncated = false;

  // 1. New enquiries get an obligation once.
  const intake = await eachPage(ctx, 'studio_enquiry_feed', 'id,received_at', 50, 1000, async (rows) => {
    const ids = rows.map((row) => String(row.id));
    const { data: existing, error } = await db.from('studio_response_obligation')
      .select('enquiry_id').in('enquiry_id', ids);
    if (error) throw new Error('response obligation lookup failed');
    const have = new Set((existing ?? []).map((row: Row) => String(row.enquiry_id)));
    const inserts: Row[] = [];
    for (const row of rows) {
      if (have.has(String(row.id)) || !row.received_at) continue;
      const result = upsertResponse(String(row.id), `cron:${row.id}`, 'london-09-17', {
        receivedAt: String(row.received_at), now: nowIso
      });
      if (!result.ok || !result.obligation?.dueAt) {
        throw new Error(`response obligation for ${row.id} could not be planned: ${result.blocked ?? 'unknown'}`);
      }
      const obligation = result.obligation;
      inserts.push({
        enquiry_id: row.id, received_at: obligation.receivedAt, due_at: obligation.dueAt, assignee: obligation.assignee,
        calendar_id: obligation.calendarId, calendar_version: obligation.calendarVersion, urgent: obligation.urgent,
        state: obligation.state, acknowledged_at: obligation.acknowledgedAt, first_response_at: obligation.firstResponseAt,
        evidence_ref: obligation.evidenceRef, exclusion_reason: obligation.exclusionReason, revision: obligation.revision
      });
    }
    if (inserts.length) {
      const { error: insertError } = await db.from('studio_response_obligation').insert(inserts);
      if (insertError) throw new Error('response obligation insert failed');
      count += inserts.length;
    }
  }, (query) => query.not('received_at', 'is', null));
  deferred = deferred || intake.deferred;
  truncated = truncated || intake.truncated;

  // 2. Existing open/acknowledged obligations advance with the clock. Each
  //    page is applied in two bulk statements, alerts first and then the
  //    obligation rows. A failed alert insert leaves the notified timestamp
  //    unset, so the next run queues the alert again instead of losing it.
  let hitDeadline = false;
  const deadlinePass = await eachPage(ctx, 'studio_response_obligation', '*', 100, 2000, async (rows) => {
    const updates: Row[] = [];
    const alerts: Row[] = [];
    for (const row of rows) {
      if (pastDeadline(ctx)) { hitDeadline = true; break; }
      if (!row.due_at || row.first_response_at || row.exclusion_reason) continue;
      const existing = mapStoredObligation(row, nowIso);
      const result = upsertResponse(String(row.enquiry_id), `cron:${row.id}:${nowIso}`, String(row.calendar_id ?? 'london-09-17'), {
        receivedAt: String(row.received_at), now: nowIso, existing,
        assignee: row.assignee ?? null,
        acknowledged: Boolean(row.acknowledged_at),
        linkedFollowupId: row.followup_id ?? null,
        reevaluate: true
      });
      if (!result.ok || !result.obligation) throw new Error(`response obligation ${row.id} could not advance: ${result.blocked ?? 'unknown'}`);
      const obligation = result.obligation;
      const dueSoon = Boolean(obligation.notifications?.dueSoon);
      const breached = Boolean(obligation.notifications?.breached);
      const firstBreach = breached && !row.breach_notified_at;
      const firstDueSoon = dueSoon && !row.due_soon_notified_at;
      if (firstDueSoon) {
        alerts.push({
          event_key: `response:${row.enquiry_id}:due_soon`, kind: 'response_alert',
          payload: { enquiryId: row.enquiry_id, threshold: '60m', dueAt: row.due_at }
        });
      }
      if (firstBreach) {
        alerts.push({
          event_key: `response:${row.enquiry_id}:breach`, kind: 'response_alert',
          payload: { enquiryId: row.enquiry_id, threshold: 'breach', dueAt: row.due_at }
        });
      }
      updates.push({
        ...row,
        state: obligation.state, revision: obligation.revision,
        acknowledged_at: obligation.acknowledgedAt, first_response_at: obligation.firstResponseAt,
        evidence_ref: obligation.evidenceRef, exclusion_reason: obligation.exclusionReason,
        due_soon_notified_at: row.due_soon_notified_at ?? (dueSoon ? nowIso : null),
        breach_notified_at: row.breach_notified_at ?? (breached ? nowIso : null),
        updated_at: nowIso
      });
    }
    if (alerts.length) {
      const { error: alertError } = await db.from('studio_notifications')
        .upsert(alerts, { onConflict: 'event_key', ignoreDuplicates: true });
      if (alertError) throw new Error('response alert could not be queued');
    }
    if (updates.length) {
      const { error } = await db.from('studio_response_obligation')
        .upsert(updates, { onConflict: 'id' });
      if (error) throw new Error('response obligation update failed');
      count += updates.length;
    }
  }, (query) => query.in('state', ['open', 'acknowledged']));
  if (deadlinePass.deferred || hitDeadline) deferred = true;
  truncated = truncated || deadlinePass.truncated;
  return { count, deferred, truncated };
}

async function refreshProcurementWatch(ctx: RolloutJobClock): Promise<JobOutcome> {
  const { db, today } = ctx;
  let count = 0;
  const page = await eachPage(ctx, 'studio_sourcing_items', 'id,terms_revision,expected_on,status', 25, 1000, async (rows) => {
    const active = rows.filter((row) => !['delivered', 'cancelled', 'void', 'received'].includes(String(row.status)));
    if (!active.length) return;
    const ids = active.map((row) => String(row.id));
    const { data: existing, error } = await db.from('studio_procurement_watch')
      .select('item_id,terms_revision').in('item_id', ids).eq('risk_kind', 'arrival_late').eq('state', 'open');
    if (error) throw new Error('procurement watch read failed');
    const have = new Set((existing ?? []).map((row: Row) => `${row.item_id}:${Number(row.terms_revision ?? 1)}`));
    const inserts: Row[] = [];
    for (const row of active) {
      const revision = row.terms_revision ?? 1;
      if (have.has(`${row.id}:${revision}`)) continue;
      inserts.push({
        item_id: row.id, terms_revision: revision, risk_kind: 'arrival_late', trigger_on: row.expected_on,
        evidence_ref: `sourcing:${row.id}:${revision}`, state: 'open', affected_work: {}, cost_exposure_pence: null
      });
    }
    if (inserts.length) {
      const { error: insertError } = await db.from('studio_procurement_watch').insert(inserts);
      if (insertError) throw new Error('procurement watch insert failed');
      count += inserts.length;
    }
  }, (query) => query.not('expected_on', 'is', null).lt('expected_on', today));
  return { count, deferred: page.deferred, truncated: page.truncated };
}

async function refreshCollections(ctx: RolloutJobClock): Promise<JobOutcome> {
  const { db, today } = ctx;
  let count = 0;
  const page = await eachPage(ctx, 'studio_income', 'id,amount_pence,paid_pence,credit_pence,due_on,status,voided_at', 25, 1000, async (rows) => {
    const active = rows.filter((row) => {
      if (row.voided_at || ['paid', 'void', 'draft'].includes(String(row.status))) return false;
      const balance = Number(row.amount_pence ?? 0) - Number(row.paid_pence ?? 0) - Number(row.credit_pence ?? 0);
      return balance > 0;
    });
    if (!active.length) return;
    const ids = active.map((row) => String(row.id));
    const { data: existing, error } = await db.from('studio_collection_case')
      .select('invoice_id').in('invoice_id', ids);
    if (error) throw new Error('collection case read failed');
    const have = new Set((existing ?? []).map((row: Row) => String(row.invoice_id)));
    const inserts = active.filter((row) => !have.has(String(row.id))).map((row) => ({
      invoice_id: String(row.id), status: 'open', next_review: today, balance_version: 1
    }));
    if (inserts.length) {
      const { error: insertError } = await db.from('studio_collection_case').insert(inserts);
      if (insertError) throw new Error('collection case insert failed');
      count += inserts.length;
    }
  }, (query) => query.not('due_on', 'is', null).lt('due_on', today));
  return { count, deferred: page.deferred, truncated: page.truncated };
}

async function refreshAftercareCycles(ctx: RolloutJobClock): Promise<JobOutcome> {
  const { db, today } = ctx;
  let count = 0;
  const page = await eachPage(ctx, 'studio_projects', 'id,completed_on,completion_handover_revision', 20, 1000, async (rows) => {
    const ids = rows.map((row) => String(row.id));
    const { data: existing, error } = await db.from('studio_aftercare_cycle')
      .select('id,project_id,handover_revision,anchor_on,state').in('project_id', ids);
    if (error) throw new Error('aftercare cycle read failed');
    const activeProjects = new Set<string>();
    const closedKeys = new Set<string>();
    for (const cycle of (existing ?? []) as Row[]) {
      const projectId = String(cycle.project_id);
      if (cycle.state === 'active') activeProjects.add(projectId);
      if (['complete', 'suppressed'].includes(String(cycle.state))) closedKeys.add(projectId);
      closedKeys.add(`${projectId}:${Number(cycle.handover_revision ?? 0)}:${String(cycle.anchor_on ?? '')}`);
    }
    const inserts: Row[] = [];
    for (const project of rows) {
      const projectId = String(project.id);
      if (!project.completed_on || activeProjects.has(projectId) || closedKeys.has(projectId)) continue;
      const result = planAftercare(projectId, project.completion_handover_revision ?? 0, today, {
        completion: { verified: true, verifiedOn: String(project.completed_on) }, asOf: today
      });
      if (!result.ok || result.action !== 'create' || !result.anchorOn) continue;
      const key = `${projectId}:${Number(result.revision ?? 0)}:${result.anchorOn}`;
      if (closedKeys.has(key)) continue;
      inserts.push({
        project_id: projectId, handover_revision: result.revision, anchor_on: result.anchorOn,
        reason: result.anchorReason ?? 'legacy_completion', state: result.state === 'invalid' ? 'paused' : result.state,
        next_check: result.nextCheck, suspension_reason: result.reason, checkpoints: result.checkpoints
      });
    }
    if (inserts.length) {
      const { error: insertError } = await db.from('studio_aftercare_cycle').insert(inserts);
      if (insertError) throw new Error('aftercare cycle insert failed');
      count += inserts.length;
    }
  }, (query) => query.not('completed_on', 'is', null));
  return { count, deferred: page.deferred, truncated: page.truncated };
}

const JOBS: Array<[string, (ctx: RolloutJobClock) => Promise<JobOutcome>]> = [
  ['checkpoints', syncRolloutCheckpoints],
  ['reminders', refreshReminderCycles],
  ['responses', refreshResponseObligations],
  ['procurement', refreshProcurementWatch],
  ['collections', refreshCollections],
  ['aftercare', refreshAftercareCycles]
];

/**
 * Run all six rollout jobs with keyset pagination, error checks, a shared
 * deadline and per-job duration metrics. A failed job never hides success in
 * another job, and a deferred job leaves unclaimed work for the next run.
 */
export async function runRolloutJobs(clock: RolloutJobClock): Promise<RolloutRunResult> {
  const counts: Record<string, number> = {};
  const errors: Record<string, string> = {};
  const deferred: string[] = [];
  const truncated: string[] = [];
  const durationsMs: Record<string, number> = {};
  await Promise.all(JOBS.map(async ([name, run]) => {
    const started = Date.now();
    try {
      const outcome = await run(clock);
      counts[name] = outcome.count;
      if (outcome.deferred) deferred.push(name);
      if (outcome.truncated) truncated.push(name);
    } catch (error) {
      counts[name] = 0;
      errors[name] = error instanceof Error ? error.message : String(error);
    } finally {
      durationsMs[name] = Date.now() - started;
    }
  }));
  const failures = Object.keys(errors).sort();
  const count = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { count, counts, failures, errors, deferred: deferred.sort(), truncated: truncated.sort(), durationsMs };
}
