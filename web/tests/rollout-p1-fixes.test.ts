import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCashData, loadCollectionsData, loadMarginContext, loadReconcileContext } from '../app/finance/rollout-data.ts';
import { loadAttributionData, loadContentData } from '../app/growth/rollout-data.ts';
import { loadOffersData, loadSupplyData } from '../app/sourcing/rollout-data.ts';
import { loadAcceptedFees, mapAcceptedFees, netAfterVat } from '../lib/rollout/accepted-fees.ts';
import { refreshResponseObligations } from '../lib/rollout/f03-runner.ts';
import { recheckResponse, upsertResponse } from '../lib/rollout/f03-response.ts';
import { forecastMargin } from '../lib/rollout/f15-margin.ts';
import { forecastCash } from '../lib/rollout/f21-cash.ts';
import { reconcileMonth, mapAcceptedQuoteSchedules } from '../lib/rollout/f24-reconciliation.ts';
import { runSyncSource } from '../lib/rollout/f04-sync.ts';
import {
  BOOKING_CONSENT_VERSION, bookingAttributionFields, bookingLeadRow, bookingTouchRow, parseBookingAttribution
} from '../lib/booking-attribution.ts';
import { reconciliationPeriodDate, saveReconciliationRun } from '../lib/rollout/f24-store.ts';
import { anyUnhealthy, readRows } from '../lib/rollout/reads.ts';

type Row = Record<string, any>;
interface FakeFailure { table: string; op?: string; message?: string }
interface CallLog {
  table: string; op: string; eq: Array<{ col: string; value: any }>;
  inFilters: Array<{ col: string; values: any[] }>; or: string | null; limit: number | null;
  payload?: any; options?: any;
}

/** Minimal in-memory Supabase query builder for loader and persistence tests. */
class FakeQuery implements PromiseLike<{ data: any; error: any }> {
  private op: 'select' | 'insert' | 'upsert' | 'update' = 'select';
  private filters: Array<(row: Row) => boolean> = [];
  private orderBy: Array<{ col: string; ascending: boolean }> = [];
  private max: number | null = null;
  private payload: Row | null = null;
  private options: any = null;
  private mode: 'many' | 'maybeSingle' | 'single' = 'many';
  private returning = false;
  private eqLog: Array<{ col: string; value: any }> = [];
  private inLog: Array<{ col: string; values: any[] }> = [];
  private orLog: string | null = null;

  private db: FakeDb;
  private table: string;
  constructor(db: FakeDb, table: string) { this.db = db; this.table = table; }

  select(_columns = '*') { this.returning = true; return this; }
  eq(col: string, value: any) {
    this.eqLog.push({ col, value });
    this.filters.push((row) => row[col] === value);
    return this;
  }
  not(col: string, op: string, value: any) {
    if (op === 'is' && value === null) this.filters.push((row) => row[col] !== null && row[col] !== undefined);
    return this;
  }
  in(col: string, values: any[]) {
    this.inLog.push({ col, values });
    this.filters.push((row) => values.includes(row[col]));
    return this;
  }
  or(expression: string) {
    this.orLog = expression;
    const clauses = expression.split(',').map((part) => part.match(/^([^.]+)\.eq\.(.*)$/)).filter(Boolean) as RegExpMatchArray[];
    this.filters.push((row) => clauses.some((match) => row[match[1]] === match[2]));
    return this;
  }
  order(col: string, options: { ascending?: boolean } = {}) {
    this.orderBy.push({ col, ascending: options.ascending !== false });
    return this;
  }
  limit(value: number) { this.max = value; return this; }
  insert(payload: Row) { this.op = 'insert'; this.payload = payload; return this; }
  upsert(payload: Row, options: any = {}) { this.op = 'upsert'; this.payload = payload; this.options = options; return this; }
  update(payload: Row) { this.op = 'update'; this.payload = payload; return this; }
  maybeSingle() { this.mode = 'maybeSingle'; return this; }
  single() { this.mode = 'single'; return this; }

  private run(): { data: any; error: any } {
    const db = this.db;
    db.calls.push({
      table: this.table, op: this.op, eq: this.eqLog, inFilters: this.inLog,
      or: this.orLog, limit: this.max, payload: this.payload, options: this.options
    });
    const failure = db.failures.find((entry) => entry.table === this.table && (!entry.op || entry.op === this.op));
    if (failure) return { data: null, error: { message: failure.message ?? 'forced failure' } };
    const rows = db.table(this.table);
    const matching = () => rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.op === 'insert') {
      const row = { ...(this.payload ?? {}) };
      if (row.id === undefined) row.id = `generated-${++db.sequence}`;
      rows.push(row);
      if (!this.returning) return { data: null, error: null };
      return { data: this.mode === 'many' ? [{ ...row }] : { ...row }, error: null };
    }
    if (this.op === 'upsert') {
      const payload = this.payload ?? {};
      const conflict = String(this.options?.onConflict ?? 'id').split(',').map((col) => col.trim());
      const existing = rows.find((row) => conflict.every((col) => row[col] === payload[col]));
      if (existing) {
        if (!this.options?.ignoreDuplicates) Object.assign(existing, payload);
        return { data: null, error: null };
      }
      const row = { ...payload };
      if (row.id === undefined) row.id = `generated-${++db.sequence}`;
      rows.push(row);
      return { data: null, error: null };
    }
    if (this.op === 'update') {
      for (const row of matching()) Object.assign(row, this.payload ?? {});
      return { data: null, error: null };
    }
    let result = matching().map((row) => ({ ...row }));
    for (const { col, ascending } of this.orderBy) {
      const direction = ascending ? 1 : -1;
      result.sort((a, b) => {
        const left = a[col];
        const right = b[col];
        if (left === right) return 0;
        if (left === null || left === undefined) return -direction;
        if (right === null || right === undefined) return direction;
        return (left < right ? -1 : 1) * direction;
      });
    }
    if (this.max !== null) result = result.slice(0, this.max);
    if (this.mode === 'single') return { data: result[0] ?? null, error: result[0] ? null : { message: 'no rows' } };
    if (this.mode === 'maybeSingle') return { data: result[0] ?? null, error: null };
    return { data: result, error: null };
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.run()).then(onfulfilled, onrejected);
  }
}

class FakeDb {
  tables: Record<string, Row[]>;
  failures: FakeFailure[] = [];
  calls: CallLog[] = [];
  sequence = 0;
  constructor(tables: Record<string, Row[]> = {}) { this.tables = tables; }
  from(table: string) { return new FakeQuery(this, table); }
  table(name: string) { return this.tables[name] ?? (this.tables[name] = []); }
  rows(name: string) { return this.tables[name] ?? []; }
  fail(table: string, op?: string, message?: string) { this.failures.push({ table, op, message }); return this; }
}

const asDb = (db: FakeDb) => db as any;

test('UI-01 readRows reports errors and capped pages instead of empty data', () => {
  const healthy = readRows({ data: [{ id: 1 }, { id: 2 }], error: null }, 10);
  assert.equal(healthy.unavailable, false);
  assert.equal(healthy.capped, false);
  assert.equal(healthy.rows.length, 2);
  const failed = readRows({ data: null, error: { message: 'offline' } }, 10);
  assert.equal(failed.unavailable, true);
  assert.equal(failed.capped, false);
  assert.deepEqual(failed.rows, []);
  const capped = readRows({ data: [{ id: 1 }, { id: 2 }], error: null }, 2);
  assert.equal(capped.unavailable, false);
  assert.equal(capped.capped, true);
  assert.equal(anyUnhealthy(healthy, failed), true);
  assert.equal(anyUnhealthy(healthy, capped), true);
  assert.equal(anyUnhealthy(healthy), false);
});

test('BQ-12 month-end close normalises YYYY-MM, persists once and reports each failure', async () => {
  assert.equal(reconciliationPeriodDate('2026-12'), '2026-12-01');
  assert.equal(reconciliationPeriodDate('2026-12-01'), '2026-12-01');
  assert.equal(reconciliationPeriodDate('2026-13'), null);
  assert.equal(reconciliationPeriodDate('2026-02-30'), null);
  assert.equal(reconciliationPeriodDate('December'), null);

  const db = new FakeDb({ studio_reconciliation_run: [], studio_finance_exception: [] });
  const input = {
    period: '2026-12', cutoff: '2026-12-31', sourceHash: 'hash-1', state: 'complete',
    totals: { invoicedPence: 1000 }, exportData: { version: 'hash-1' }, generatedBy: 'user-1',
    now: '2026-12-31T12:00:00.000Z',
    exceptions: [{
      rule: 'vat', sourceRefs: ['invoice:1'], variancePence: 100, state: 'open', reviewer: null,
      expiresAt: null, resolutionNote: null, materialHash: 'm1'
    }]
  };
  const first = await saveReconciliationRun(asDb(db), input);
  assert.equal(first.ok, true);
  assert.equal(first.reused, false);
  assert.equal(first.savedExceptions, 1);
  assert.equal(db.rows('studio_reconciliation_run')[0].period, '2026-12-01');
  assert.ok(db.calls.some((call) => call.table === 'studio_reconciliation_run' && call.op === 'select'
    && call.eq.some((entry) => entry.col === 'period' && entry.value === '2026-12-01')));
  assert.equal(db.rows('studio_finance_exception')[0].run_id, first.runId);
  assert.equal(db.rows('studio_finance_exception')[0].resolved_at, null);

  const second = await saveReconciliationRun(asDb(db), input);
  assert.equal(second.ok, true);
  assert.equal(second.reused, true);
  assert.equal(second.runId, first.runId);
  assert.equal(db.rows('studio_reconciliation_run').length, 1, 'repeat close reuses the saved run');
  assert.equal(db.rows('studio_finance_exception').length, 1, 'exceptions upsert by run, rule and hash');

  const resolved = await saveReconciliationRun(asDb(db), {
    ...input,
    exceptions: [{ ...input.exceptions[0], state: 'resolved', resolutionNote: 'checked' }]
  });
  assert.equal(resolved.ok, true);
  assert.equal(db.rows('studio_finance_exception')[0].state, 'resolved');
  assert.equal(db.rows('studio_finance_exception')[0].resolved_at, '2026-12-31T12:00:00.000Z');

  const lookupFail = new FakeDb({ studio_reconciliation_run: [] }).fail('studio_reconciliation_run', 'select');
  assert.deepEqual(await saveReconciliationRun(asDb(lookupFail), input), { ok: false, error: 'lookup_failed' });
  const insertFail = new FakeDb({ studio_reconciliation_run: [] }).fail('studio_reconciliation_run', 'insert');
  assert.deepEqual(await saveReconciliationRun(asDb(insertFail), input), { ok: false, error: 'insert_failed' });
  const exceptionFail = new FakeDb({ studio_reconciliation_run: [], studio_finance_exception: [] })
    .fail('studio_finance_exception', 'upsert');
  assert.deepEqual(await saveReconciliationRun(asDb(exceptionFail), input), { ok: false, error: 'exception_failed' });
  assert.deepEqual(await saveReconciliationRun(asDb(db), { ...input, period: 'not-a-month' }), { ok: false, error: 'invalid_period' });
});

test('BQ-14 accepted fees use live income rows, group milestones and fall back to accepted proposal basis', () => {
  assert.equal(netAfterVat(120000), 100000, '£1,200 gross at 20% VAT is £1,000 net');
  assert.equal(netAfterVat(0), 0);
  assert.equal(netAfterVat(100000, 0), 100000);
  const fees = mapAcceptedFees({
    projects: [{ id: 'p-orphan', source_enquiry_id: 'e5' }],
    incomes: [
      { id: 'i1', project_id: 'p1', accepted_quote_id: 'q1', accepted_quote_version: 2, accepted_on: '2026-12-01', amount_pence: 20000, kind: 'invoice', voided_at: null },
      { id: 'i2', project_id: 'p1', accepted_quote_id: 'q1', accepted_quote_version: 2, accepted_on: '2026-12-01', amount_pence: 30000, kind: 'invoice', voided_at: null },
      { id: 'i-void', project_id: 'p3', accepted_quote_id: 'q-void', accepted_quote_version: 1, accepted_on: '2026-12-02', amount_pence: 99000, kind: 'invoice', voided_at: '2026-12-03T00:00:00Z' },
      { id: 'i-credit', project_id: 'p2', accepted_quote_id: 'q2', accepted_on: '2026-12-04', amount_pence: 500, kind: 'credit' },
      { id: 'i-orphan', project_id: 'p-orphan', accepted_quote_id: 'q-orphan', accepted_quote_version: 1, accepted_on: '2026-12-05', amount_pence: 70000, kind: 'invoice', voided_at: null }
    ],
    bases: [
      { id: 'b-q1', quote_id: 'q1', quote_version: 2, enquiry_id: 'e1', project_id: 'p1', total_pence: 99999, state: 'accepted', accepted_at: '2026-12-01' },
      { id: 'b-void', quote_id: 'q-void', quote_version: 1, enquiry_id: 'e3', project_id: 'p3', total_pence: 99000, state: 'accepted', accepted_at: '2026-12-02' },
      { id: 'b-prop1', quote_id: 'q-prop', quote_version: 1, enquiry_id: 'e4', project_id: 'p4', total_pence: 40000, state: 'accepted', accepted_at: '2026-11-20' },
      { id: 'b-prop2', quote_id: 'q-prop', quote_version: 2, enquiry_id: 'e4', project_id: 'p4', total_pence: 45000, state: 'accepted', accepted_at: '2026-11-25' },
      { id: 'b-trace', quote_id: 'q-trace', quote_version: 1, enquiry_id: 'e7', project_id: 'p7', total_pence: 120000,
        line_trace: [{ netPence: 100000, vatPence: 20000, grossPence: 120000 }], state: 'accepted', accepted_at: '2026-11-26' },
      { id: 'b-draft', quote_id: null, quote_version: 1, enquiry_id: 'e6', project_id: 'p6', total_pence: 1000, state: 'draft' }
    ],
    quotes: [
      { id: 'q1', enquiry_id: 'e1' }, { id: 'q2', enquiry_id: 'e2' },
      { id: 'q-void', enquiry_id: 'e3' }, { id: 'q-prop', enquiry_id: 'e4' }, { id: 'q-orphan', enquiry_id: null },
      { id: 'q-trace', enquiry_id: 'e7' }
    ]
  });
  const q1 = fees.find((fee) => fee.quoteId === 'q1');
  assert.equal(fees.filter((fee) => fee.quoteId === 'q1').length, 1);
  assert.equal(q1?.grossPence, 50000, 'milestone invoices group to one accepted fee');
  assert.equal(q1?.netPence, 41667, 'net fee removes 20% VAT from the gross invoice total');
  assert.equal(q1?.vatPence, 8333);
  assert.equal(q1?.vatBasis, 'standard_20');
  assert.equal(q1?.revision, 2);
  assert.equal(q1?.enquiryId, 'e1');
  assert.equal(q1?.projectId, 'p1');
  assert.equal(q1?.source, 'income', 'income is authoritative over accepted basis');
  assert.equal(q1?.acceptedAt, '2026-12-01');
  assert.ok(q1?.evidenceRef.startsWith('income:'));
  assert.equal(fees.some((fee) => fee.quoteId === 'q-void'), false, 'voided income suppresses basis fallback');
  assert.equal(fees.some((fee) => fee.quoteId === 'q2'), false, 'non-invoice income is not an accepted fee');
  const prop = fees.find((fee) => fee.quoteId === 'q-prop');
  assert.equal(prop?.grossPence, 45000, 'latest accepted proposal revision wins');
  assert.equal(prop?.netPence, 37500, 'proposal total is gross when no line trace exists');
  assert.equal(prop?.revision, 2);
  assert.equal(prop?.source, 'proposal');
  assert.equal(prop?.enquiryId, 'e4');
  const traced = fees.find((fee) => fee.quoteId === 'q-trace');
  assert.equal(traced?.netPence, 100000, 'recorded line net amounts win over removing 20%');
  assert.equal(traced?.grossPence, 120000);
  assert.equal(traced?.vatPence, 20000);
  assert.equal(traced?.vatBasis, 'line_trace');
  assert.equal(fees.find((fee) => fee.quoteId === 'q-orphan')?.enquiryId, 'e5', 'project source enquiry maps the quote');
  assert.equal(fees.find((fee) => fee.quoteId === 'q-orphan')?.netPence, 58333);
  assert.equal(fees.some((fee) => fee.id === 'b-draft'), false);
  assert.equal(fees.every((fee) => fee.accepted && fee.status === 'accepted' && !fee.voided), true);
});

test('BQ-14 accepted fee loader never filters quote documents by an accepted status', async () => {
  const db = new FakeDb({
    studio_income: [{ id: 'i1', project_id: 'p1', accepted_quote_id: 'q1', accepted_quote_version: 1, accepted_on: '2026-12-01', amount_pence: 120000, kind: 'invoice', voided_at: null }],
    studio_proposal_basis: [{ id: 'b1', quote_id: 'q2', quote_version: 1, enquiry_id: 'e2', project_id: null, total_pence: 45000, state: 'accepted', accepted_at: '2026-12-02' }],
    studio_quote_documents: [{ id: 'q1', enquiry_id: 'e1', status: 'sent' }, { id: 'q2', enquiry_id: 'e2', status: 'queued' }],
    studio_projects: [{ id: 'p1', source_enquiry_id: 'e1' }]
  });
  const loaded = await loadAcceptedFees(asDb(db));
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.capped, false);
  assert.equal(loaded.fees.length, 2);
  const docCalls = db.calls.filter((call) => call.table === 'studio_quote_documents');
  assert.ok(docCalls.length > 0);
  assert.ok(docCalls.every((call) => call.eq.every((entry) => entry.col !== 'status')), 'quote docs are only used for enquiry mapping');

  const scoped = await loadAcceptedFees(asDb(new FakeDb({
    studio_income: [], studio_proposal_basis: [{ id: 'b2', quote_id: 'q2', quote_version: 1, enquiry_id: 'e2', project_id: null, total_pence: 45000, state: 'accepted', accepted_at: '2026-12-02' }],
    studio_quote_documents: [], studio_projects: []
  })), { projectId: 'p9', enquiryId: 'e2' });
  assert.equal(scoped.fees.length, 1, 'accepted basis with no project id is found through the enquiry');
  const basisCall = db.calls.find((call) => call.table === 'studio_proposal_basis');
  assert.ok(basisCall);

  const failed = await loadAcceptedFees(asDb(new FakeDb({ studio_income: [] }).fail('studio_income', 'select')));
  assert.equal(failed.unavailable, true);
});

test('BQ-17 recheck advances open obligations to due-soon and breached once per threshold', () => {
  const created = upsertResponse('enq-1', 'receipt-1', 'london-09-17', {
    receivedAt: '2026-12-16T10:00:00Z', now: '2026-12-16T10:01:00Z'
  });
  assert.equal(created.ok, true);
  assert.equal(created.obligation?.dueAt, '2026-12-16T17:00:00.000Z');

  const soon = recheckResponse(created.obligation!, '2026-12-16T16:20:00Z');
  assert.equal(soon.ok, true);
  assert.equal(soon.obligation?.state, 'open');
  assert.equal(soon.obligation?.dueAt, '2026-12-16T17:00:00.000Z', 'deadline is preserved');
  assert.ok(soon.events.some((event) => event.name === 'response.due_soon' && event.threshold === '60m'));
  assert.equal(soon.obligation?.notifications?.dueSoon, true);
  assert.ok((soon.obligation?.revision ?? 0) > (created.obligation?.revision ?? 0));

  const repeated = recheckResponse(soon.obligation!, '2026-12-16T16:30:00Z');
  assert.equal(repeated.events.some((event) => event.name === 'response.due_soon'), false, 'due-soon alert is not repeated');
  assert.equal(repeated.obligation?.state, 'open');

  const breached = recheckResponse(repeated.obligation!, '2026-12-16T17:05:00Z');
  assert.equal(breached.obligation?.state, 'breached');
  assert.ok(breached.events.some((event) => event.name === 'response.breached' && event.threshold === 'breach'));
  assert.equal(breached.obligation?.notifications?.breached, true);

  const answered = upsertResponse('enq-2', 'receipt-2', 'london-09-17', {
    receivedAt: '2026-12-16T10:00:00Z', now: '2026-12-16T10:30:00Z',
    call: { at: '2026-12-16T10:20:00Z', evidenceRef: 'call-note-1' }
  });
  const answeredCheck = recheckResponse(answered.obligation!, '2026-12-16T18:00:00Z');
  assert.equal(answeredCheck.obligation?.state, 'responded');
  assert.equal(answeredCheck.events.some((event) => event.name === 'response.breached' || event.name === 'response.due_soon'), false);
});

test('BQ-17 cron runner creates obligations, advances live rows and stores one in-app alert per threshold', async () => {
  const baseObligation = {
    calendar_id: 'london-09-17', calendar_version: 1, urgent: false, revision: 1,
    acknowledged_at: null, first_response_at: null, evidence_ref: null, exclusion_reason: null,
    followup_id: null, notified_due_soon_at: null, notified_breached_at: null
  };
  const db = new FakeDb({
    studio_enquiry_feed: [{ id: 'e-new', received_at: '2026-12-16T10:00:00Z' }],
    studio_response_obligation: [
      { ...baseObligation, id: 'ob-b', enquiry_id: 'e-b', received_at: '2026-12-16T10:00:00Z', due_at: '2026-12-16T17:00:00.000Z', state: 'open' },
      { ...baseObligation, id: 'ob-c', enquiry_id: 'e-c', received_at: '2026-12-16T08:30:00Z', due_at: '2026-12-16T10:00:00.000Z', state: 'breached' },
      { ...baseObligation, id: 'ob-d', enquiry_id: 'e-d', received_at: '2026-12-16T10:00:00Z', due_at: '2026-12-16T17:00:00.000Z', state: 'responded', first_response_at: '2026-12-16T11:00:00.000Z', evidence_ref: 'email:1' }
    ],
    studio_notifications: []
  });
  const result = await refreshResponseObligations(asDb(db), '2026-12-16T16:20:00.000Z');
  assert.equal(result.failed, 0);
  assert.equal(result.created, 1);
  assert.equal(result.updated, 2);
  assert.deepEqual(result.alerts.map((alert) => alert.eventKey).sort(), [
    'response:e-b:60m', 'response:e-c:breach', 'response:e-new:60m'
  ]);
  const notifications = db.rows('studio_notifications');
  assert.equal(notifications.length, 3);
  assert.equal(notifications.every((row) => row.kind === 'response_alert'), true);
  const breachNotice = notifications.find((row) => row.event_key === 'response:e-c:breach');
  assert.deepEqual(breachNotice?.payload, { threshold: 'breach', enquiry_id: 'e-c' });
  const newRow = db.rows('studio_response_obligation').find((row) => row.enquiry_id === 'e-new');
  assert.equal(newRow?.due_at, '2026-12-16T17:00:00.000Z');
  assert.equal(newRow?.notified_due_soon_at, '2026-12-16T16:20:00.000Z');
  assert.equal(newRow?.notified_breached_at, null);
  const cRow = db.rows('studio_response_obligation').find((row) => row.enquiry_id === 'e-c');
  assert.equal(cRow?.state, 'breached');
  assert.equal(cRow?.notified_breached_at, '2026-12-16T16:20:00.000Z');
  const bRow = db.rows('studio_response_obligation').find((row) => row.enquiry_id === 'e-b');
  assert.equal(bRow?.state, 'open');
  assert.equal(bRow?.notified_due_soon_at, '2026-12-16T16:20:00.000Z');
  const dRow = db.rows('studio_response_obligation').find((row) => row.enquiry_id === 'e-d');
  assert.equal(dRow?.state, 'responded');
  assert.equal(dRow?.updated_at, undefined, 'responded obligations are left alone');

  const second = await refreshResponseObligations(asDb(db), '2026-12-16T16:25:00.000Z');
  assert.equal(second.created, 0);
  assert.equal(second.updated, 0);
  assert.deepEqual(second.alerts, []);
  assert.equal(db.rows('studio_notifications').length, 3);

  const later = await refreshResponseObligations(asDb(db), '2026-12-17T17:05:00.000Z');
  assert.equal(later.failed, 0);
  assert.equal(later.created, 0);
  assert.deepEqual(later.alerts.map((alert) => alert.eventKey).sort(), ['response:e-b:breach', 'response:e-new:breach']);
  assert.equal(db.rows('studio_notifications').length, 5);
  for (const id of ['e-b', 'e-c', 'e-new']) {
    const row = db.rows('studio_response_obligation').find((candidate) => candidate.enquiry_id === id);
    assert.equal(row?.state, 'breached', `${id} advances to breached`);
    assert.ok(row?.notified_breached_at, `${id} stores the breach alert time`);
  }
  const cAfter = db.rows('studio_response_obligation').find((row) => row.enquiry_id === 'e-c');
  assert.equal(cAfter?.notified_breached_at, '2026-12-16T16:20:00.000Z', 'earlier alert time is kept');
});

test('BQ-15/BQ-14 margin uses net-of-VAT accepted fees and variation impacts, and gates reads on error', async () => {
  const marginTables = (): Record<string, Row[]> => ({
    studio_projects: [{ id: 'p1', title: 'Kitchen', source_enquiry_id: 'e1' }],
    studio_income: [{ id: 'i1', project_id: 'p1', accepted_quote_id: 'q1', accepted_quote_version: 2, accepted_on: '2026-12-01T10:00:00Z', amount_pence: 300000, kind: 'invoice', voided_at: null }],
    studio_proposal_basis: [{ id: 'b1', quote_id: 'q1', quote_version: 2, enquiry_id: 'e1', project_id: 'p1', total_pence: 999999, state: 'accepted', accepted_at: '2026-11-30T10:00:00Z', supersedes_id: null }],
    studio_quote_documents: [{ id: 'q1', enquiry_id: 'e1', status: 'sent' }],
    studio_variation_impact: [{ id: 'vi1', variation_id: 'v1', review_revision: 1, project_id: 'p1', price_delta_pence: 25000, no_charge: false, applied_at: '2026-12-05T10:00:00Z' }],
    studio_time_entry: [], studio_private_cost: [], studio_effort_plan: [], studio_expenses: [], studio_sourcing_items: []
  });
  const loaded = await loadMarginContext(asDb(new FakeDb(marginTables())), 'p1', '2026-12-15');
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.incomplete, false);
  assert.deepEqual(loaded.context.fees, [{ id: 'q1', status: 'accepted', netPence: 250000, evidenceRef: 'income:i1' }]);
  assert.deepEqual(loaded.feeVat, { grossPence: 300000, vatPence: 50000, netPence: 250000, bases: ['standard_20'] });
  assert.deepEqual(loaded.context.variations, [{
    id: 'v1:1', status: 'accepted', netPence: 25000, evidenceRef: 'variation:v1:1'
  }]);
  assert.equal(loaded.variationCount, 1);
  const margin = forecastMargin('p1', '2026-12-15', loaded.context);
  assert.equal(margin.ok, true);
  assert.equal(margin.state, 'ok');
  assert.equal(margin.revenuePence, 275000, '£2,500 net fee plus one £250 net variation');
  assert.equal(margin.marginBps, 10000);

  const variationFailed = await loadMarginContext(asDb(new FakeDb(marginTables()).fail('studio_variation_impact', 'select')), 'p1', '2026-12-15');
  assert.equal(variationFailed.unavailable, true, 'a failed variation read is unknown, not zero');
  assert.equal(variationFailed.incomplete, true);

  const failedDb = new FakeDb(marginTables()).fail('studio_expenses', 'select');
  const failed = await loadMarginContext(asDb(failedDb), 'p1', '2026-12-15');
  assert.equal(failed.unavailable, true);
  assert.equal(failed.incomplete, true);

  const basisOnly = marginTables();
  basisOnly.studio_income = [];
  basisOnly.studio_variation_impact = [];
  basisOnly.studio_proposal_basis = [{ id: 'b2', quote_id: 'q2', quote_version: 1, enquiry_id: 'e1', project_id: null, total_pence: 45000, state: 'accepted', accepted_at: '2026-12-02', supersedes_id: null }];
  basisOnly.studio_quote_documents = [{ id: 'q2', enquiry_id: 'e2', status: 'queued' }];
  const fallback = await loadMarginContext(asDb(new FakeDb(basisOnly)), 'p1', '2026-12-15');
  assert.deepEqual(fallback.context.fees, [{ id: 'q2', status: 'accepted', netPence: 37500, evidenceRef: 'proposal:b2:v1' }]);
  assert.deepEqual(fallback.feeVat, { grossPence: 45000, vatPence: 7500, netPence: 37500, bases: ['standard_20'] });
});

test('UI-01 reconciliation sourceHealth covers every source and failed reads make the close provisional', async () => {
  const tables: Array<[string, string]> = [
    ['studio_income', 'ledger'], ['studio_expenses', 'expenses'], ['studio_sourcing_items', 'sourcing'],
    ['studio_cash_anchor', 'anchors'], ['studio_client_promises', 'promises'], ['studio_finance_exception', 'priorExceptions'],
    ['studio_proposal_basis', 'acceptedQuotes'], ['studio_milestone_invoice_plans', 'acceptedQuotes'],
    ['studio_milestone_invoice_items', 'acceptedQuotes']
  ];
  const healthKeys = ['ledger', 'expenses', 'sourcing', 'anchors', 'promises', 'priorExceptions', 'acceptedQuotes'];
  const empty = () => Object.fromEntries(tables.map(([table]) => [table, [] as Row[]]));
  const healthy = await loadReconcileContext(asDb(new FakeDb(empty())), '2026-12', '2026-12-31');
  assert.equal(healthy.unavailable, false);
  assert.equal(healthy.incomplete, false);
  assert.deepEqual(Object.keys(healthy.context.sourceHealth), healthKeys);
  assert.equal(Object.values(healthy.context.sourceHealth).every(Boolean), true);
  const close = reconcileMonth('2026-12', '2026-12-31', healthy.context);
  assert.equal(close.ok, true);
  assert.equal(close.state, 'complete');
  assert.equal(close.incomplete, false);

  for (const [table, healthKey] of tables) {
    const db = new FakeDb(empty()).fail(table, 'select');
    const loaded = await loadReconcileContext(asDb(db), '2026-12', '2026-12-31');
    assert.equal(loaded.unavailable, true, table);
    assert.equal(loaded.incomplete, true, table);
    assert.equal((loaded.context.sourceHealth as Record<string, boolean>)[healthKey], false, table);
    assert.equal(Object.values(loaded.context.sourceHealth).filter((value) => !value).length, 1, table);
    const result = reconcileMonth('2026-12', '2026-12-31', loaded.context);
    assert.equal(result.ok, true);
    assert.equal(result.state, 'provisional', table);
    assert.equal(result.incomplete, true, table);
  }
});

test('UI-01 cash, collections, sourcing and content loaders report unavailable reads', async () => {
  const cashTables = () => ({
    studio_cash_anchor: [{ id: 'a1', as_of: '2026-12-16', balance_pence: 500000, reserve_pence: 0 }],
    studio_cash_schedule: [], studio_income: [], studio_expenses: [], studio_sourcing_items: []
  });
  const cash = await loadCashData(asDb(new FakeDb(cashTables())));
  assert.equal(cash.unavailable, false);
  assert.equal(cash.incomplete, false);
  assert.equal(cash.context.ledgerComplete, true);
  assert.equal(forecastCash('a1', '2026-12-16', 'base', cash.context).ok, true);
  const cashFailed = await loadCashData(asDb(new FakeDb(cashTables()).fail('studio_expenses', 'select')));
  assert.equal(cashFailed.unavailable, true);
  assert.equal(cashFailed.incomplete, true);
  assert.equal(cashFailed.context.ledgerComplete, false);
  const forecast = forecastCash('a1', '2026-12-16', 'base', cashFailed.context);
  assert.equal(forecast.ok, false);
  assert.equal(forecast.state, 'incomplete');

  const collections = await loadCollectionsData(asDb(new FakeDb({
    studio_collection_case: [], studio_collection_step: [], studio_income: [], studio_clients: []
  })), '2026-12-16');
  assert.equal(collections.unavailable, false);
  assert.equal(collections.incomplete, false);
  const collectionsFailed = await loadCollectionsData(asDb(new FakeDb({
    studio_collection_case: [], studio_collection_step: [], studio_income: [], studio_clients: []
  }).fail('studio_clients', 'select')), '2026-12-16');
  assert.equal(collectionsFailed.unavailable, true);

  const offersTables = () => ({ studio_projects: [], studio_sourcing_items: [], studio_supplier_offer: [], studio_offer_line: [] });
  const offers = await loadOffersData(asDb(new FakeDb(offersTables())), '2026-12-16');
  assert.equal(offers.unavailable, false);
  assert.equal(offers.comparison, null);
  const offersFailed = await loadOffersData(asDb(new FakeDb(offersTables()).fail('studio_offer_line', 'select')), '2026-12-16');
  assert.equal(offersFailed.unavailable, true);
  assert.equal(offersFailed.comparison, null);

  const supplyTables = () => ({ studio_sourcing_items: [], studio_procurement_watch: [], studio_sourcing_substitutions: [] });
  const supply = await loadSupplyData(asDb(new FakeDb(supplyTables())), '2026-12-16');
  assert.equal(supply.unavailable, false);
  assert.equal(supply.assessment, null);
  const supplyFailed = await loadSupplyData(asDb(new FakeDb(supplyTables()).fail('studio_procurement_watch', 'select')), '2026-12-16');
  assert.equal(supplyFailed.unavailable, true);
  assert.equal(supplyFailed.assessment, null);

  const contentTables = () => ({ studio_projects: [], studio_content_pack: [], studio_content_variant: [], studio_asset_right: [], studio_derivative: [] });
  const content = await loadContentData(asDb(new FakeDb(contentTables())), '2026-12-16');
  assert.equal(content.unavailable, false);
  assert.equal(content.preview, null);
  const contentFailed = await loadContentData(asDb(new FakeDb(contentTables()).fail('studio_asset_right', 'select')), '2026-12-16');
  assert.equal(contentFailed.unavailable, true);
  assert.equal(contentFailed.preview, null);
});

test('BQ-14/UI-01 attribution includes accepted income fees and marks a failed feed incomplete', async () => {
  const growthTables = () => ({
    studio_enquiry_feed: [{
      id: 'e1', reference: 'ENQ-1', contact_name: 'Alex', email: 'alex@example.test', enquiry_type: 'Kitchen',
      brief: 'Kitchen', status: 'new', received_at: '2026-12-05T10:00:00Z', company: null,
      account_status: null, account_match: null, recorded_at: '2026-12-05T10:01:00Z'
    }],
    studio_opportunities: [{
      id: 'o1', name: 'Kitchen', channel: 'instagram', stage: 'new', value_pence: 100000,
      source_enquiry_id: 'e1', campaign_id: null, created_at: '2026-12-05T10:05:00Z'
    }],
    studio_bookings: [],
    studio_income: [{
      id: 'i1', project_id: 'p1', accepted_quote_id: 'q1', accepted_quote_version: 1,
      accepted_on: '2026-12-10T10:00:00Z', amount_pence: 120000, kind: 'invoice', voided_at: null
    }],
    studio_proposal_basis: [],
    studio_quote_documents: [{ id: 'q1', enquiry_id: 'e1', status: 'sent' }],
    studio_projects: [{ id: 'p1', source_enquiry_id: 'e1' }],
    studio_campaign_touch: [{
      id: 't1', campaign_id: null, channel: 'instagram', enquiry_id: 'e1',
      observed_at: '2026-12-05T11:00:00Z', basis: 'first_touch', kind: 'social',
      source_code: null, previous_source: null, correction_reason: null
    }],
    studio_campaign_cost: [{ id: 'c1', period: '2026-12-01', campaign_id: 'camp1', pence: 5000, evidence_ref: 'invoice:1' }],
    studio_campaigns: [{ id: 'camp1', name: 'Winter', channel: 'instagram' }]
  });
  const loaded = await loadAttributionData(asDb(new FakeDb(growthTables())), '2026-12', '2026-12-20');
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.result.ok, true);
  assert.equal(loaded.result.totals?.leads, 1);
  assert.equal(loaded.result.totals?.acceptedNetFeesPence, 100000, '£1,200 gross invoice is £1,000 net');
  assert.equal(loaded.result.totals?.spendPence, 5000);
  const instagram = loaded.result.channels.find((row) => row.channel === 'instagram');
  assert.equal(instagram?.acceptedNetFeesPence, 100000);

  const failedDb = new FakeDb(growthTables()).fail('studio_enquiry_feed', 'select');
  const failed = await loadAttributionData(asDb(failedDb), '2026-12', '2026-12-20');
  assert.equal(failed.unavailable, true);
  assert.equal(failed.incomplete, true);
  assert.equal(failed.result.incomplete, true);
  assert.equal(failed.result.sourceHealth.enquiries, false);
});

test('J-19 booking attribution maps UTM and referrer without storing raw URLs or PII', () => {
  const parsed = parseBookingAttribution({
    utmSource: 'Instagram', utmMedium: 'social', utmCampaign: 'Winter Rooms',
    referrer: 'https://www.instagram.com/p/abc?igsh=secret'
  }, '2026-12-23T10:00:00.000Z');
  assert.equal(parsed.channel, 'instagram');
  assert.equal(parsed.attributed, true);
  assert.equal(parsed.referrerHost, 'instagram.com');
  assert.equal(parsed.campaign, 'Winter Rooms');
  assert.equal(JSON.stringify(parsed.stored).includes('igsh'), false);
  assert.equal(JSON.stringify(parsed.stored).includes('instagram.com/p'), false);
  assert.equal(parsed.stored.source_channel, 'instagram');
  assert.equal(BOOKING_CONSENT_VERSION, 'booking-consent-2026-12');
  const fields = bookingAttributionFields({ utmSource: ' Instagram ', utmMedium: 'social', referrer: 'https://instagram.com/p/1?secret=1' });
  assert.equal(fields.utm_source, 'Instagram');
  assert.equal(fields.utm_medium, 'social');
  assert.equal(fields.referrer.includes('?'), false, 'query strings are not carried into the form');

  const lead = bookingLeadRow({
    name: 'Sam', kind: 'consultation', startsAt: '2026-12-30T10:00:00.000Z',
    enquiryId: 'lead-1', attribution: parsed, campaignId: 'camp1'
  });
  assert.equal(lead.channel, 'instagram');
  assert.equal(lead.source_enquiry_id, 'lead-1');
  assert.equal(lead.stage, 'new');
  assert.equal(lead.campaign_id, 'camp1');
  assert.equal(lead.next_on, '2026-12-30');
  assert.match(lead.source_note, /Instagram/);
  assert.match(lead.source_note, /Winter Rooms/);
  const touch = bookingTouchRow({
    enquiryId: 'lead-1', attribution: parsed, campaignId: 'camp1', observedAt: '2026-12-23T10:00:01.000Z'
  });
  assert.equal(touch?.channel, 'instagram');
  assert.equal(touch?.basis, 'first_touch');
  assert.equal(touch?.kind, 'social');
  assert.equal(touch?.enquiry_id, 'lead-1');

  const direct = parseBookingAttribution({ utmSource: '', utmMedium: '', utmCampaign: '', referrer: '' }, '2026-12-23T10:00:00.000Z');
  assert.equal(direct.channel, 'website');
  assert.equal(direct.attributed, false);
  assert.equal(bookingTouchRow({ enquiryId: 'l', attribution: direct, observedAt: '2026-12-23T10:00:00Z' }), null);
  const google = parseBookingAttribution({ utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'Kitchens', referrer: '' }, '2026-12-23T10:00:00Z');
  assert.equal(google.channel, 'google');
  assert.equal(google.attributed, true);
  const referral = parseBookingAttribution({ utmSource: '', referrer: 'https://www.houzz.co.uk/pro/studio' }, '2026-12-23T10:00:00Z');
  assert.equal(referral.channel, 'referral');
  assert.equal(referral.referrerHost, 'houzz.co.uk');
  assert.equal(referral.attributed, true);
});

test('J-19 F28 counts booking-linked leads and consultations when the feed has no row', async () => {
  const tables = () => ({
    studio_enquiry_feed: [],
    studio_opportunities: [{
      id: 'o1', name: 'Sam', channel: 'instagram', stage: 'new', value_pence: null,
      source_enquiry_id: 'lead-1', campaign_id: 'camp1', created_at: '2026-12-10T10:00:00Z'
    }],
    studio_bookings: [{
      id: 'b1', name: 'Sam', email: 'sam@example.test', starts_at: '2026-12-15T10:00:00Z', status: 'pending',
      task_id: null, enquiry_id: 'lead-1', created_at: '2026-12-10T10:00:05Z',
      source: { channel: 'instagram', attributed: true }
    }],
    studio_income: [], studio_proposal_basis: [], studio_quote_documents: [], studio_projects: [],
    studio_campaign_touch: [{
      id: 't1', campaign_id: 'camp1', channel: 'instagram', enquiry_id: 'lead-1',
      observed_at: '2026-12-10T10:00:05Z', basis: 'first_touch', kind: 'social',
      source_code: 'instagram', previous_source: null, correction_reason: null
    }],
    studio_campaign_cost: [], studio_campaigns: [{ id: 'camp1', name: 'Winter', channel: 'instagram' }]
  });
  const loaded = await loadAttributionData(asDb(new FakeDb(tables())), '2026-12', '2026-12-20');
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.incomplete, false);
  assert.equal(loaded.result.ok, true);
  assert.equal(loaded.result.totals?.leads, 1);
  assert.equal(loaded.result.totals?.consultations, 1);
  assert.equal(loaded.result.totals?.qualified, 1);
  const instagram = loaded.result.channels.find((row) => row.channel === 'instagram');
  assert.equal(instagram?.leads, 1);
  assert.equal(instagram?.consultations, 1);
  assert.equal(loaded.result.totals?.knownSourceLeads, 1);

  const failed = await loadAttributionData(asDb(new FakeDb(tables()).fail('studio_enquiry_feed', 'select')), '2026-12', '2026-12-20');
  assert.equal(failed.incomplete, true);
  assert.equal(failed.result.incomplete, true);
  assert.equal(failed.result.sourceHealth.enquiries, false);
  assert.equal(failed.unavailable, true);
});

test('BQ-13 close loads accepted quote schedules, milestone invoices and ledger movements from anchors', async () => {
  const schedules = mapAcceptedQuoteSchedules({
    incomes: [{
      id: 'i1', project_id: 'p1', accepted_quote_id: 'q1', accepted_quote_version: 1,
      accepted_milestone_sequence: 1, amount_pence: 40000, kind: 'invoice', voided_at: null
    }],
    bases: [{ id: 'b1', quote_id: 'q1', quote_version: 1, project_id: 'p1', total_pence: 100000, state: 'accepted' }],
    plans: [{ quote_id: 'q1', quote_version: 1, project_id: 'p1' }],
    items: [
      { quote_id: 'q1', sequence: 1, due_on: '2026-12-01', amount_pence: 40000 },
      { quote_id: 'q1', sequence: 2, due_on: '2027-01-15', amount_pence: 60000 }
    ]
  });
  assert.equal(schedules.length, 1);
  assert.equal(schedules[0].id, 'q1');
  assert.equal(schedules[0].acceptedVersion, 1);
  assert.equal(schedules[0].acceptedValuePence, 100000);
  assert.equal(schedules[0].milestones?.length, 2);
  assert.equal(schedules[0].milestones?.[0].dueOn, '2026-12-01');
  assert.equal(schedules[0].milestones?.[0].amountPence, 40000);
  assert.equal(schedules[0].milestones?.[0].invoiceId, 'i1', 'the live accepted invoice matches its milestone sequence');
  assert.equal(schedules[0].milestones?.[1].invoiceId, null);

  const milestoneOnly = mapAcceptedQuoteSchedules({
    incomes: [],
    bases: [{ id: 'b2', quote_id: 'q2', quote_version: 1, project_id: null, total_pence: 50000, state: 'accepted' }],
    plans: [{ quote_id: 'q2', quote_version: 1, project_id: 'p2' }],
    items: [{ quote_id: 'q2', sequence: 1, due_on: '2026-12-02', amount_pence: 50000 }]
  });
  assert.equal(milestoneOnly.length, 1);
  assert.equal(milestoneOnly[0].milestones?.[0].invoiceId, null, 'no live invoice exposes the missing milestone');
  assert.equal(milestoneOnly[0].acceptedValuePence, 50000);

  const basisOnly = mapAcceptedQuoteSchedules({
    incomes: [], items: [],
    bases: [
      { id: 'b3', quote_id: 'q3', quote_version: 1, project_id: null, total_pence: 70000, state: 'accepted' },
      { id: 'b4', quote_id: 'q4', quote_version: 1, project_id: null, total_pence: 80000, state: 'accepted' },
      { id: 'b-draft', quote_id: 'q5', quote_version: 1, project_id: null, total_pence: 90000, state: 'draft' }
    ],
    plans: [{ quote_id: 'q4', quote_version: 1, project_id: 'p4' }]
  });
  assert.equal(basisOnly.length, 2, 'accepted basis is used when no invoice or milestone schedule exists');
  assert.equal(basisOnly.find((row) => row.id === 'q3')?.acceptedValuePence, 70000);
  assert.equal(basisOnly.some((row) => row.id === 'q5'), false);

  const tables = () => ({
    studio_income: [
      {
        id: 'i1', project_id: 'p1', customer: 'Client', reference: 'INV-1', accepted_quote_id: 'q1',
        accepted_quote_version: 1, accepted_milestone_sequence: 1, accepted_on: '2026-11-20',
        amount_pence: 100000, kind: 'invoice', voided_at: null, issued_on: '2026-11-20',
        due_on: '2026-12-01', status: 'part_paid',
        movements: [{ id: 'm1', kind: 'payment', amount_pence: 40000, effective_on: '2026-12-05' }]
      },
      {
        id: 'i2', project_id: 'p1', customer: 'Client', reference: 'INV-2', accepted_quote_id: null,
        accepted_quote_version: null, accepted_milestone_sequence: null, amount_pence: 15000,
        kind: 'invoice', voided_at: null, issued_on: '2026-12-15', due_on: '2026-12-20', status: 'paid',
        movements: [{ id: 'm2', kind: 'payment', amount_pence: 15000, effective_on: '2026-12-21' }]
      }
    ],
    studio_expenses: [{
      id: 'x1', project_id: 'p1', supplier: 'Supplier', reference: 'EXP-1', amount_pence: 5000, vat_pence: 0,
      document_date: '2026-12-10', paid_on: '2026-12-11', voided_at: null, status: 'paid'
    }],
    studio_sourcing_items: [],
    studio_cash_anchor: [
      { id: 'a0', as_of: '2026-11-30', balance_pence: 100000, reserve_pence: 0 },
      { id: 'a1', as_of: '2026-12-31', balance_pence: 150000, reserve_pence: 0 }
    ],
    studio_client_promises: [], studio_finance_exception: [],
    studio_proposal_basis: [{ id: 'b1', quote_id: 'q1', quote_version: 1, project_id: 'p1', total_pence: 100000, state: 'accepted' }],
    studio_milestone_invoice_plans: [{ quote_id: 'q1', quote_version: 1, project_id: 'p1' }],
    studio_milestone_invoice_items: [{ quote_id: 'q1', sequence: 1, due_on: '2026-12-01', amount_pence: 100000 }]
  });
  const loaded = await loadReconcileContext(asDb(new FakeDb(tables())), '2026-12', '2026-12-31');
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.incomplete, false);
  assert.equal(loaded.context.acceptedQuotes?.length, 1);
  assert.equal(loaded.context.acceptedQuotes?.[0].id, 'q1');
  assert.equal(loaded.context.invoices?.find((row) => row.id === 'i1')?.quoteId, 'q1');
  assert.deepEqual(loaded.context.openingBalance, { asOf: '2026-11-30', amountPence: 100000 });
  assert.equal(loaded.context.closingBalancePence, 150000);
  assert.equal(loaded.context.ledgerMovements?.length, 3);
  assert.equal(loaded.context.ledgerMovements?.reduce((sum, row) => sum + row.amountPence, 0), 50000);
  const close = reconcileMonth('2026-12', '2026-12-31', loaded.context);
  assert.equal(close.ok, true);
  assert.equal(close.state, 'complete');
  assert.equal(close.exceptions.length, 0);
  assert.equal(close.totals?.invoicedPence, 115000);
  assert.equal(close.totals?.paidPence, 55000);
  assert.equal(close.totals?.expensePence, 5000);

  const failedQuotes = await loadReconcileContext(asDb(new FakeDb(tables()).fail('studio_proposal_basis', 'select')), '2026-12', '2026-12-31');
  assert.equal(failedQuotes.incomplete, true);
  assert.equal(failedQuotes.context.sourceHealth.acceptedQuotes, false);
  assert.equal(reconcileMonth('2026-12', '2026-12-31', failedQuotes.context).state, 'provisional');
});

test('BQ-18 runSyncSource walks every page once and keeps the cursor on a failed page', async () => {
  const rows = Array.from({ length: 250 }, (_, index) => ({
    id: `row-${String(index + 1).padStart(4, '0')}`, updatedAt: '2026-12-01T00:00:00.000Z'
  }));
  const saved: Row[] = [];
  const cursors: Array<string | null> = [];
  const result = await runSyncSource('projects', null, async (afterId, limit) => {
    cursors.push(afterId);
    const start = rows.findIndex((row) => !afterId || row.id > afterId);
    return start < 0 ? [] : rows.slice(start, start + limit);
  }, async (checkpoint) => { saved.push({ ...checkpoint }); }, {
    pageSize: 100, maxPages: 10, now: () => '2026-12-02T00:00:00.000Z'
  });
  assert.equal(result.complete, true);
  assert.equal(result.pages, 3);
  assert.equal(result.rowsProcessed, 250);
  assert.deepEqual(cursors, [null, 'row-0100', 'row-0200']);
  assert.equal(new Set(result.changes.map((change) => change.id)).size, 250);
  assert.equal(saved.length, 3, 'each page saves a checkpoint; the short final page completes the scan');
  assert.equal(saved[0].cursor, 'row-0100');
  assert.equal(saved[0].completeness, 'partial');
  assert.equal(saved[1].cursor, 'row-0200');
  assert.equal(saved[1].completeness, 'partial');
  assert.equal(saved[2].completeness, 'complete');
  assert.equal(saved[2].cursor, null);

  const failedSaved: Row[] = [];
  let calls = 0;
  await assert.rejects(runSyncSource('projects', null, async (afterId, limit) => {
    calls += 1;
    if (calls === 2) throw new Error('db read failed');
    const start = rows.findIndex((row) => !afterId || row.id > afterId);
    return rows.slice(start, start + limit);
  }, async (checkpoint) => { failedSaved.push({ ...checkpoint }); }, {
    pageSize: 100, maxPages: 10, now: () => '2026-12-02T00:00:00.000Z'
  }), /db read failed/);
  assert.equal(calls, 2);
  assert.equal(failedSaved[0].cursor, 'row-0100');
  assert.equal(failedSaved[0].completeness, 'partial');
  assert.equal(failedSaved.at(-1)?.cursor, 'row-0100', 'a failed page keeps the last good cursor');
  assert.equal(failedSaved.at(-1)?.completeness, 'partial');
  assert.equal(failedSaved.at(-1)?.lastErrorCode, 'page_read_failed');
});
