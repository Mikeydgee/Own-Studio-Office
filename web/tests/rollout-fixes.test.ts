import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { loadAttributionData, loadContentData, factsFromApprovedBriefs, quotesFromApprovedFacts } from '../app/growth/rollout-data.ts';
import { loadMarginContext, loadReconcileContext } from '../app/finance/rollout-data.ts';
import {
  acceptedFeeLines, acceptedIncomeRows, acceptedObligations, attributionAcceptedQuotes, grossToNetPence, resolveVat
} from '../lib/rollout/accepted-basis.ts';
import { decide, issueApprovalConfirmation } from '../lib/rollout/f06-approvals.ts';
import { forecastMargin } from '../lib/rollout/f15-margin.ts';
import { reconcileMonth } from '../lib/rollout/f24-reconciliation.ts';
import { persistReconciliation, reconcilePeriodDate } from '../lib/rollout/reconcile-store.ts';
import { runRolloutJobs } from '../lib/rollout/cron-jobs.ts';
import { workerErrors } from '../lib/worker-health.ts';
import { workerFailures } from '../lib/worker-run.ts';

type Row = Record<string, any>;
type Res = { data: any; error: any };

/** Small in-memory PostgREST-like client for loader and cron tests. */
class FakeQuery implements PromiseLike<Res> {
  private filters: Array<(row: Row) => boolean> = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private limitN: number | null = null;
  private mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  private payload: any = null;
  private conflict = 'id';
  private singleMode: 'maybe' | 'single' | null = null;
  private wantsRows = false;

  private db: FakeDb;
  private table: string;

  constructor(db: FakeDb, table: string) { this.db = db; this.table = table; }

  select(_cols = '*') { if (this.mode !== 'select') this.wantsRows = true; return this; }
  insert(payload: any) { this.mode = 'insert'; this.payload = payload; return this; }
  upsert(payload: any, options?: { onConflict?: string }) {
    this.mode = 'upsert'; this.payload = payload; this.conflict = options?.onConflict ?? 'id'; return this;
  }
  update(payload: any) { this.mode = 'update'; this.payload = payload; return this; }
  eq(column: string, value: any) { this.filters.push((row) => row[column] === value); return this; }
  in(column: string, values: any[]) { this.filters.push((row) => values.includes(row[column])); return this; }
  lt(column: string, value: any) { this.filters.push((row) => row[column] != null && row[column] < value); return this; }
  lte(column: string, value: any) { this.filters.push((row) => row[column] != null && row[column] <= value); return this; }
  gt(column: string, value: any) { this.filters.push((row) => row[column] != null && row[column] > value); return this; }
  not(column: string, operator: string, value: any) {
    if (operator === 'is' && value === null) this.filters.push((row) => row[column] !== null && row[column] !== undefined);
    return this;
  }
  is(column: string, value: any) { this.filters.push((row) => (row[column] ?? null) === value); return this; }
  or(expression: string) {
    const clauses = expression.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
      const [column, operator, ...rest] = part.split('.');
      const value = rest.join('.');
      if (operator === 'eq') return (row: Row) => String(row[column] ?? '') === value;
      if (operator === 'is' && value === 'null') return (row: Row) => row[column] == null;
      return () => false;
    });
    if (clauses.length) this.filters.push((row) => clauses.some((check) => check(row)));
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    if (!this.orderBy) this.orderBy = { column, ascending: options?.ascending !== false };
    return this;
  }
  limit(count: number) { this.limitN = count; return this; }
  maybeSingle() { this.singleMode = 'maybe'; return this; }
  single() { this.singleMode = 'single'; return this; }
  then<TResult1 = Res, TResult2 = never>(
    onfulfilled?: ((value: Res) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.exec().then(onfulfilled, onrejected);
  }

  private matches(row: Row) { return this.filters.every((filter) => filter(row)); }

  async exec(): Promise<Res> {
    this.db.queries.push({ table: this.table, mode: this.mode });
    const store = this.db.tables[this.table] ?? (this.db.tables[this.table] = []);
    if (this.mode === 'select') {
      const readError = this.db.readErrors[this.table];
      if (readError) return { data: null, error: readError };
      let rows = store.filter((row) => this.matches(row));
      if (this.orderBy) {
        const { column, ascending } = this.orderBy;
        rows = [...rows].sort((a, b) => {
          const av = a[column]; const bv = b[column];
          if (av === bv) return 0;
          if (av == null) return 1;
          if (bv == null) return -1;
          const order = av < bv ? -1 : 1;
          return ascending ? order : -order;
        });
      }
      if (this.limitN !== null) rows = rows.slice(0, this.limitN);
      if (this.singleMode) return { data: rows[0] ? structuredClone(rows[0]) : null, error: null };
      return { data: rows.map((row) => structuredClone(row)), error: null };
    }
    const writeError = this.db.writeErrors[this.table];
    if (writeError) return { data: null, error: writeError };
    if (this.mode === 'insert') {
      const items = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((item: Row) => ({ id: randomUUID(), ...item }));
      store.push(...items);
      const out = structuredClone(items);
      return { data: this.singleMode ? out[0] : out, error: null };
    }
    if (this.mode === 'upsert') {
      const keys = this.conflict.split(',').map((key) => key.trim());
      const items = Array.isArray(this.payload) ? this.payload : [this.payload];
      const out: Row[] = [];
      for (const item of items) {
        const existing = store.find((row) => keys.every((key) => row[key] === item[key]));
        if (existing) { Object.assign(existing, item); out.push(structuredClone(existing)); }
        else { const created = { id: randomUUID(), ...item }; store.push(created); out.push(structuredClone(created)); }
      }
      return { data: out, error: null };
    }
    const matched = store.filter((row) => this.matches(row));
    for (const row of matched) Object.assign(row, this.payload);
    return { data: matched.length, error: null };
  }
}

class FakeDb {
  tables: Record<string, Row[]> = {};
  readErrors: Record<string, any> = {};
  writeErrors: Record<string, any> = {};
  queries: Array<{ table: string; mode: string }> = [];
  from(table: string) { return new FakeQuery(this, table); }
  rows(table: string) { return this.tables[table] ?? (this.tables[table] = []); }
}

const NOW = '2026-12-30T12:00:00.000Z';

// ------------------------------------------------------------ accepted basis

test('accepted basis: ledger rows give net and VAT, and void rows are ignored', () => {
  assert.equal(grossToNetPence(120_000, 2000), 100_000);
  const basis = {
    quote_id: 'q1', quote_version: 1, state: 'accepted', total_pence: 120_000,
    policy: { vat_bps: 2000, tax_treatment: 'standard', service: 'Interior design' }
  };
  const vat = resolveVat(120_000, basis);
  assert.equal(vat.netPence, 100_000);
  assert.equal(vat.vatPence, 20_000);
  assert.equal(vat.vatBps, 2000);
  const unknown = resolveVat(120_000, null);
  assert.equal(unknown.netPence, null);
  assert.equal(unknown.vatTreatment, 'unknown');

  const invoice = {
    id: 'i1', project_id: 'p1', kind: 'invoice', status: 'sent', amount_pence: 120_000,
    accepted_quote_id: 'q1', accepted_quote_version: 1, accepted_on: '2026-12-12',
    quote: { id: 'q1', enquiry_id: 'e1', version: 1, total_pence: 120_000 }
  };
  const rows = acceptedIncomeRows([
    invoice,
    { ...invoice, id: 'void', status: 'void' },
    { ...invoice, id: 'voided', voided_at: '2026-12-13T00:00:00Z' },
    { ...invoice, id: 'dupe' },
    { ...invoice, id: 'credit', kind: 'credit_note', accepted_quote_id: 'q9' }
  ]);
  assert.deepEqual(rows.map((row) => row.id), ['i1']);

  const fees = acceptedFeeLines(rows, [basis], 'p1');
  assert.equal(fees.length, 1);
  assert.equal(fees[0].netPence, 100_000);
  assert.equal(fees[0].grossPence, 120_000);
  assert.equal(fees[0].accepted, true);

  const schedules = acceptedObligations(rows, [
    basis,
    { quote_id: 'q2', quote_version: 1, enquiry_id: 'e2', project_id: 'p2', state: 'accepted', total_pence: 50_000, policy: { vat_bps: 2000, tax_treatment: 'standard' } }
  ]);
  assert.equal(schedules.length, 2);
  assert.equal(schedules.find((row) => row.quoteId === 'q2')?.incomeId, null);
  assert.equal(schedules.find((row) => row.quoteId === 'q1')?.enquiryId, 'e1');

  const attribution = attributionAcceptedQuotes(rows, [basis]);
  assert.equal(attribution.vatComplete, true);
  assert.equal(attribution.quotes[0].netFeePence, 100_000);
  assert.equal(attribution.quotes[0].acceptedAt, '2026-12-12');
  const incomplete = attributionAcceptedQuotes(rows, []);
  assert.equal(incomplete.vatComplete, false);
  assert.equal(incomplete.quotes[0].netFeePence, 0);
});

// ------------------------------------------------------------ finance loaders

function marginDb() {
  const db = new FakeDb();
  db.tables.studio_projects = [{ id: 'p1', title: 'Kitchen', source_enquiry_id: 'e1' }];
  db.tables.studio_income = [{
    id: 'i1', project_id: 'p1', customer: 'Ada', reference: 'INV-1', kind: 'invoice', status: 'sent',
    amount_pence: 120_000, voided_at: null, accepted_quote_id: 'q1', accepted_quote_version: 1,
    accepted_milestone_sequence: null, accepted_on: '2026-12-12',
    quote: { id: 'q1', enquiry_id: 'e1', version: 1, total_pence: 120_000 }
  }];
  db.tables.studio_proposal_basis = [{
    quote_id: 'q1', quote_version: 1, enquiry_id: 'e1', project_id: 'p1', state: 'accepted',
    total_pence: 120_000, accepted_at: '2026-12-12',
    line_trace: [{ netPence: 100_000, vatPence: 20_000, vatBps: 2000 }], policy: null
  }];
  return db;
}

test('F15 loader maps accepted ledger invoices to net fees, not impossible quote statuses', async () => {
  const db = marginDb();
  const loaded = await loadMarginContext(db as any, 'p1', '2026-12-31');
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.incomplete, false);
  const margin = forecastMargin('p1', '2026-12-31', loaded.context);
  assert.equal(margin.revenuePence, 100_000);
  assert.equal(margin.missingRefs.some((ref: string) => ref.startsWith('fee:')), false);

  db.tables.studio_income = [];
  db.tables.studio_proposal_basis = [];
  const unknown = await loadMarginContext(db as any, 'p1', '2026-12-31');
  const unknownMargin = forecastMargin('p1', '2026-12-31', unknown.context);
  assert.equal(unknownMargin.revenuePence, 0);
  assert.ok(unknownMargin.missingRefs.includes('accepted_fee_basis'));
});

test('persistReconciliation normalises period to a date and checks every write error', async () => {
  assert.equal(reconcilePeriodDate('2026-12'), '2026-12-01');
  assert.equal(reconcilePeriodDate('2026-13'), null);
  const db = new FakeDb();
  const input = {
    period: '2026-12', cutoff: '2026-12-31', state: 'complete' as const, totals: { net: 1 },
    exportData: { version: 'v1' },
    exceptions: [{
      rule: 'quote_missing_invoice', sourceRefs: ['quote:q2'], variancePence: 50_000, state: 'open',
      reviewer: null, expiresAt: null, resolutionNote: null, materialHash: 'hash-1'
    }]
  };
  const first = await persistReconciliation(db as any, 'uid-1', input);
  assert.equal(first.ok, true);
  assert.equal(db.rows('studio_reconciliation_run').length, 1);
  assert.equal(db.rows('studio_reconciliation_run')[0].period, '2026-12-01');
  assert.equal(db.rows('studio_finance_exception')[0].run_id, first.runId);
  const replay = await persistReconciliation(db as any, 'uid-1', input);
  assert.equal(replay.ok, true);
  assert.equal(replay.runId, first.runId);
  assert.equal(db.rows('studio_reconciliation_run').length, 1);
  assert.equal(db.rows('studio_finance_exception').length, 1);

  assert.deepEqual(await persistReconciliation(db as any, 'uid-1', { ...input, period: '2026-12-1' }),
    { ok: false, stage: 'period' });
  db.readErrors.studio_reconciliation_run = { message: 'lookup down' };
  assert.deepEqual(await persistReconciliation(db as any, 'uid-1', input), { ok: false, stage: 'lookup' });
  db.readErrors = {};
  const insertDb = new FakeDb();
  insertDb.writeErrors.studio_reconciliation_run = { message: 'insert down' };
  assert.deepEqual(await persistReconciliation(insertDb as any, 'uid-1', input), { ok: false, stage: 'insert' });
  const exceptionDb = new FakeDb();
  exceptionDb.writeErrors.studio_finance_exception = { message: 'exception down' };
  assert.deepEqual(await persistReconciliation(exceptionDb as any, 'uid-1', input), { ok: false, stage: 'exception' });
});

function reconcileDb() {
  const db = new FakeDb();
  db.tables.studio_income = [
    {
      id: 'i1', project_id: 'p1', customer: 'Ada', reference: 'INV-1', kind: 'invoice', status: 'sent',
      amount_pence: 120_000, paid_pence: 0, credit_pence: 0, issued_on: '2026-12-02', due_on: '2026-12-20',
      voided_at: null, accepted_quote_id: 'q1', accepted_quote_version: 1, accepted_milestone_sequence: null,
      accepted_on: '2026-12-01', quote: { id: 'q1', enquiry_id: 'e1', version: 1, total_pence: 120_000 },
      movements: []
    },
    {
      id: 'i0', project_id: 'p0', customer: 'Ben', reference: 'INV-0', kind: 'invoice', status: 'paid',
      amount_pence: 100_000, paid_pence: 100_000, credit_pence: 0, issued_on: '2026-11-02', due_on: '2026-11-20',
      voided_at: null, accepted_quote_id: null, accepted_quote_version: null, accepted_milestone_sequence: null,
      accepted_on: null, quote: null, movements: []
    }
  ];
  db.tables.studio_proposal_basis = [
    {
      quote_id: 'q1', quote_version: 1, enquiry_id: 'e1', project_id: 'p1', state: 'accepted',
      total_pence: 120_000, accepted_at: '2026-12-01',
      line_trace: [{ netPence: 100_000, vatPence: 20_000, vatBps: 2000 }], policy: null
    },
    {
      quote_id: 'q2', quote_version: 1, enquiry_id: 'e2', project_id: 'p2', state: 'accepted',
      total_pence: 50_000, accepted_at: '2026-12-03',
      line_trace: [{ netPence: 41_666, vatPence: 8_333, vatBps: 2000 }], policy: null
    }
  ];
  db.tables.studio_cash_anchor = [
    { as_of: '2026-11-30', balance_pence: 0 },
    { as_of: '2026-12-31', balance_pence: 0 }
  ];
  return db;
}

test('F24 invoice VAT uses the accepted basis revision, not a later revision', async () => {
  const db = reconcileDb();
  db.tables.studio_proposal_basis.push({
    quote_id: 'q1', quote_version: 2, enquiry_id: 'e1', project_id: 'p1', state: 'draft',
    total_pence: 120_000, accepted_at: null,
    line_trace: [{ netPence: 120_000, vatPence: 0, vatBps: 0 }], policy: null
  });
  const loaded = await loadReconcileContext(db as any, '2026-12', '2026-12-31');
  const invoice = loaded.context.invoices.find((row: any) => row.id === 'i1');
  assert.ok(invoice);
  assert.equal(invoice.vatBps, 2000);
  assert.equal(invoice.vatTreatment, 'standard');
});

test('F24 loader supplies accepted quotes, VAT and full source health and flags accepted quotes with no invoice', async () => {
  const db = reconcileDb();
  const loaded = await loadReconcileContext(db as any, '2026-12', '2026-12-31');
  const { context } = loaded;
  assert.equal(context.acceptedQuotes.length, 2);
  const invoice = context.invoices.find((row: any) => row.id === 'i1');
  assert.ok(invoice);
  assert.equal(invoice.quoteId, 'q1');
  assert.equal(invoice.vatBps, 2000);
  assert.equal(invoice.vatTreatment, 'standard');
  const health = context.sourceHealth as Record<string, boolean>;
  for (const key of ['ledger', 'expenses', 'sourcing', 'anchors', 'promises', 'priorExceptions', 'acceptedQuotes']) {
    assert.equal(health[key], true, key);
  }
  const result = reconcileMonth('2026-12', '2026-12-31', context);
  assert.equal(result.ok, true);
  assert.equal(result.exceptions.some((row) => row.rule === 'quote_missing_invoice' && row.sourceRefs.includes('quote:q2')), true);
  assert.equal(result.exceptions.some((row) => row.rule === 'missing_opening_balance'), false);
  assert.equal(result.state, 'complete');

  db.readErrors.studio_sourcing_items = { message: 'sourcing down' };
  const partial = await loadReconcileContext(db as any, '2026-12', '2026-12-31');
  assert.equal(partial.context.sourceHealth.sourcing, false);
  assert.equal(partial.unavailable, true);
  const provisional = reconcileMonth('2026-12', '2026-12-31', partial.context);
  assert.equal(provisional.incomplete, true);
  assert.equal(provisional.state, 'provisional');
});

// ------------------------------------------------------------ growth loaders

function attributionDb() {
  const db = new FakeDb();
  db.tables.studio_enquiry_feed = [{
    id: 'e1', reference: 'WEB-1', contact_name: 'Ada', email: 'ada@example.com',
    enquiry_type: 'Booking: consultation', brief: 'Kitchen refresh', status: 'new',
    received_at: '2026-12-05T10:00:00Z', company: null, account_status: null, account_match: 'unavailable',
    recorded_at: '2026-12-05T10:00:00Z'
  }];
  db.tables.studio_opportunities = [{
    id: 'o1', name: 'Ada', channel: 'instagram', stage: 'new', value_pence: null,
    source_enquiry_id: 'e1', campaign_id: null, created_at: '2026-12-05T10:00:00Z'
  }];
  db.tables.studio_bookings = [{
    id: 'b1', name: 'Ada', email: 'ada@example.com', starts_at: '2026-12-06T10:00:00Z',
    status: 'pending', task_id: null, enquiry_id: 'e1'
  }];
  db.tables.studio_income = [{
    id: 'i1', project_id: 'p1', customer: 'Ada', reference: 'INV-1', kind: 'invoice', status: 'sent',
    amount_pence: 120_000, voided_at: null, accepted_quote_id: 'q1', accepted_quote_version: 1,
    accepted_milestone_sequence: null, accepted_on: '2026-12-12',
    quote: { id: 'q1', enquiry_id: 'e1', version: 1, total_pence: 120_000 }
  }];
  db.tables.studio_proposal_basis = [{
    quote_id: 'q1', quote_version: 1, enquiry_id: 'e1', project_id: 'p1', state: 'accepted',
    total_pence: 120_000, accepted_at: '2026-12-12',
    line_trace: [{ netPence: 100_000, vatPence: 20_000, vatBps: 2000 }], policy: null
  }];
  db.tables.studio_quote_documents = [{ id: 'q1', enquiry_id: 'e1' }];
  db.tables.studio_campaign_touch = [{
    id: 't1', campaign_id: null, channel: 'instagram', enquiry_id: 'e1',
    observed_at: '2026-12-05T09:00:00Z', basis: 'first_touch', kind: 'campaign',
    source_code: null, previous_source: null, correction_reason: null
  }];
  return db;
}

test('F28 loader counts linked consultations and accepted ledger fees with source health', async () => {
  const db = attributionDb();
  const data = await loadAttributionData(db as any, '2026-12', '2026-12-31');
  assert.equal(data.result.ok, true);
  assert.equal(data.result.totals!.consultations, 1);
  assert.equal(data.result.totals!.acquiredClients, 1);
  assert.equal(data.result.totals!.acceptedNetFeesPence, 100_000);
  const instagram = data.result.channels.find((row) => row.channel === 'instagram');
  assert.ok(instagram);
  assert.equal(instagram.leads, 1);
  assert.equal(instagram.consultations, 1);
  assert.equal(instagram.acquiredClients, 1);
  assert.equal(instagram.acceptedNetFeesPence, 100_000);
  assert.equal(data.result.incomplete, false);
  assert.equal(data.unavailable, false);
  assert.equal(data.incomplete, false);

  db.readErrors.studio_enquiry_feed = { message: 'feed down' };
  db.readErrors.studio_bookings = { message: 'bookings down' };
  const broken = await loadAttributionData(db as any, '2026-12', '2026-12-31');
  assert.equal(broken.unavailable, true);
  assert.equal(broken.incomplete, true);
  assert.equal(broken.result.incomplete, true);
  assert.equal(broken.result.totals!.consultations, 0);
});

function contentDb() {
  const db = new FakeDb();
  db.tables.studio_projects = [{
    id: 'p1', title: 'Garden Room', status: 'complete', description: 'A calm garden room.',
    completed_on: '2026-11-20', signoff_status: 'signed', signoff_note: 'A light, calm studio.',
    location: 'Nottingham', project_type: 'Residential', source_enquiry_id: 'e1', updated_at: '2026-11-25T10:00:00Z'
  }];
  db.tables.studio_brief_revision = [{
    id: 'br1', project_id: 'p1', version: 2,
    facts: { challenge: 'A dark kitchen', outcome: 'More daylight in the room', client_quote: 'We love the new space' },
    approved_by: 'owner-1', approved_at: '2026-11-25T10:00:00Z'
  }];
  db.tables.studio_proposal_basis = [{
    quote_id: 'q1', quote_version: 1, enquiry_id: 'e1', project_id: 'p1', state: 'accepted',
    policy: { vat_bps: 2000, tax_treatment: 'standard', service: 'Interior design' }
  }];
  db.tables.studio_derivative = [{
    id: 'd1', parent_id: null, project_id: 'p1', asset_hash: 'abc123', metadata_stripped: true,
    review_state: 'approved', rights_version: 'v1', updated_at: '2026-11-26T10:00:00Z'
  }];
  db.tables.studio_asset_right = [{
    id: 'r1', asset_id: 'a1', asset_hash: 'abc123', project_id: 'p1', purpose: 'marketing', channel: ['website', 'instagram'],
    grantor_ref: 'client', licence_ref: 'L1', evidence_ref: 'E1', allowed_from: '2026-11-01',
    allowed_until: '2027-12-31', revoked_at: null, state: 'active', version: 1
  }];
  return db;
}

test('F27 loader uses approved brief facts, quotes and rights-cleared derivatives for a signed project', async () => {
  const db = contentDb();
  const data = await loadContentData(db as any, '2026-12-31', 'p1');
  assert.equal(data.evidenceComplete, true);
  assert.equal(data.unavailable, false);
  assert.ok(data.preview);
  assert.equal(data.preview.ok, true);
  assert.equal(data.preview.blocked, false);
  const caseStudy = data.preview.variants.find((row: any) => row.kind === 'case_study');
  assert.ok(caseStudy);
  assert.equal(data.preview.issues.some((issue: any) => issue.code === 'no_approved_facts'), false);
  assert.ok(caseStudy.body.includes('We love the new space'));
  assert.ok(caseStudy.citations.includes('brief:br1:v2'));
  const altText = data.preview.variants.find((row: any) => row.kind === 'alt_text');
  assert.ok(altText);
  assert.equal(data.preview.issues.some((issue: any) => issue.code === 'no_cleared_assets'), false);

  const facts = factsFromApprovedBriefs(db.rows('studio_brief_revision'));
  assert.equal(quotesFromApprovedFacts(facts).length, 1);

  // An unapproved derivative must never clear the rights check.
  db.tables.studio_derivative[0].review_state = 'draft';
  const unapproved = await loadContentData(db as any, '2026-12-31', 'p1');
  assert.ok(unapproved.preview);
  assert.equal(unapproved.preview.ok, true);
  assert.ok(unapproved.preview.issues.some((issue: any) => issue.code === 'rights_not_cleared'));
  assert.ok(unapproved.preview.issues.some((issue: any) => issue.code === 'no_cleared_assets'));

  // Closeout requires signoff_status === 'signed' (not the impossible 'approved').
  db.tables.studio_derivative[0].review_state = 'approved';
  const project = db.tables.studio_projects[0];
  project.signoff_status = 'pending';
  project.completed_on = null;
  project.signoff_note = null;
  const unsigned = await loadContentData(db as any, '2026-12-31', 'p1');
  assert.ok(unsigned.preview);
  assert.equal(unsigned.preview.ok, false);
  assert.equal(unsigned.preview.error, 'project_not_eligible');

  // A failed evidence read withholds the preview instead of showing an empty pack.
  db.readErrors.studio_brief_revision = { message: 'brief down' };
  const broken = await loadContentData(db as any, '2026-12-31', 'p1');
  assert.equal(broken.evidenceComplete, false);
  assert.equal(broken.preview, null);
  assert.equal(broken.unavailable, true);
});

// ------------------------------------------------------------ cron jobs

function clockDb() {
  const db = new FakeDb();
  return db;
}

test('cron response deadlines advance existing obligations to breached and queue one alert', async () => {
  const db = clockDb();
  db.tables.studio_enquiry_feed = [{ id: 'e1', received_at: '2026-12-29T09:00:00Z' }];
  db.tables.studio_response_obligation = [{
    id: 'r1', enquiry_id: 'e1', received_at: '2026-12-29T09:00:00Z', due_at: '2026-12-29T17:00:00Z',
    assignee: 'owner', calendar_id: 'london-09-17', calendar_version: 1, urgent: false,
    acknowledged_at: null, first_response_at: null, evidence_ref: null, exclusion_reason: null,
    state: 'open', revision: 1, followup_id: null, due_soon_notified_at: null, breach_notified_at: null
  }];
  const first = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(first.failures, []);
  const obligation = db.rows('studio_response_obligation')[0];
  assert.equal(obligation.state, 'breached');
  assert.equal(obligation.breach_notified_at, NOW);
  const alerts = db.rows('studio_notifications');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'response_alert');
  assert.equal(alerts[0].event_key, 'response:e1:breach');
  assert.equal(alerts[0].payload.threshold, 'breach');
  assert.equal(first.counts.responses, 1);

  const second = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => '2026-12-30T13:00:00.000Z', deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(second.failures, []);
  assert.equal(db.rows('studio_notifications').length, 1);
  assert.equal(db.rows('studio_response_obligation')[0].breach_notified_at, NOW);
});

test('a failed response alert insert leaves the threshold unset so the next run queues it once', async () => {
  const db = clockDb();
  db.tables.studio_response_obligation = [{
    id: 'r1', enquiry_id: 'e1', received_at: '2026-12-29T09:00:00Z', due_at: '2026-12-29T17:00:00Z',
    assignee: 'owner', calendar_id: 'london-09-17', calendar_version: 1, urgent: false,
    acknowledged_at: null, first_response_at: null, evidence_ref: null, exclusion_reason: null,
    state: 'open', revision: 1, followup_id: null, due_soon_notified_at: null, breach_notified_at: null
  }];
  db.writeErrors.studio_notifications = { message: 'notify down' };
  const failed = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.ok(failed.failures.includes('responses'));
  assert.equal(db.rows('studio_response_obligation')[0].breach_notified_at, null);
  assert.equal(db.rows('studio_notifications').length, 0);

  db.writeErrors = {};
  const next = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(next.failures, []);
  assert.equal(db.rows('studio_notifications').length, 1);
  assert.equal(db.rows('studio_response_obligation')[0].breach_notified_at, NOW);
  const third = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(third.failures, []);
  assert.equal(db.rows('studio_notifications').length, 1);
});

test('the response deadline pass writes each page in bulk instead of one row at a time', async () => {
  const db = clockDb();
  db.tables.studio_response_obligation = Array.from({ length: 250 }, (_, index) => ({
    id: `r-${String(index + 1).padStart(3, '0')}`, enquiry_id: `e-${String(index + 1).padStart(3, '0')}`,
    received_at: '2026-12-29T09:00:00Z', due_at: '2026-12-29T17:00:00Z',
    assignee: 'owner', calendar_id: 'london-09-17', calendar_version: 1, urgent: false,
    acknowledged_at: null, first_response_at: null, evidence_ref: null, exclusion_reason: null,
    state: 'open', revision: 1, followup_id: null, due_soon_notified_at: null, breach_notified_at: null
  }));
  db.queries = [];
  const result = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(result.failures, []);
  assert.equal(result.counts.responses, 250);
  const obligationUpserts = db.queries.filter((query) => query.table === 'studio_response_obligation' && query.mode === 'upsert').length;
  const alertUpserts = db.queries.filter((query) => query.table === 'studio_notifications' && query.mode === 'upsert').length;
  assert.ok(obligationUpserts <= 3, `expected at most 3 obligation upserts, got ${obligationUpserts}`);
  assert.ok(alertUpserts <= 3, `expected at most 3 alert upserts, got ${alertUpserts}`);
  assert.equal(db.rows('studio_notifications').length, 250);
  assert.equal(db.rows('studio_response_obligation').every((row) => row.breach_notified_at === NOW), true);
});

test('cron paginates beyond the first page for procurement and collections', async () => {
  const db = clockDb();
  db.tables.studio_sourcing_items = Array.from({ length: 30 }, (_, index) => ({
    id: `item-${String(index + 1).padStart(2, '0')}`, terms_revision: 1, expected_on: '2026-12-01', status: 'ordered'
  }));
  db.tables.studio_income = Array.from({ length: 30 }, (_, index) => ({
    id: `inv-${String(index + 1).padStart(2, '0')}`, amount_pence: 10_000, paid_pence: 0, credit_pence: 0,
    due_on: '2026-12-01', status: 'sent', voided_at: null, kind: 'invoice'
  }));
  const result = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(result.failures, []);
  assert.equal(result.counts.procurement, 30);
  assert.equal(result.counts.collections, 30);
  assert.equal(db.rows('studio_procurement_watch').length, 30);
  assert.equal(db.rows('studio_collection_case').length, 30);
  assert.equal(result.durationsMs.procurement >= 0, true);
});

test('cron aftercare orders projects, pages past completed cycles and skips them next run', async () => {
  const db = clockDb();
  db.tables.studio_projects = Array.from({ length: 25 }, (_, index) => ({
    id: `proj-${String(index + 1).padStart(2, '0')}`, completed_on: '2026-09-01', completion_handover_revision: 1
  }));
  db.tables.studio_aftercare_cycle = Array.from({ length: 20 }, (_, index) => ({
    id: `cycle-${index}`, project_id: `proj-${String(index + 1).padStart(2, '0')}`,
    handover_revision: 1, anchor_on: '2026-09-03', state: 'complete'
  }));
  const first = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(first.failures, []);
  assert.equal(first.counts.aftercare, 5);
  const cycles = db.rows('studio_aftercare_cycle');
  assert.equal(cycles.length, 25);
  assert.deepEqual(cycles.slice(20).map((row) => row.project_id).sort(), ['proj-21', 'proj-22', 'proj-23', 'proj-24', 'proj-25']);
  const second = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(second.failures, []);
  assert.equal(second.counts.aftercare, 0);
  assert.equal(db.rows('studio_aftercare_cycle').length, 25);
});

test('cron reports rollout failures, labels them as rollout and defers work past the deadline', async () => {
  const db = clockDb();
  db.tables.studio_sourcing_items = Array.from({ length: 30 }, (_, index) => ({
    id: `item-${String(index + 1).padStart(2, '0')}`, terms_revision: 1, expected_on: '2026-12-01', status: 'ordered'
  }));
  db.readErrors.studio_sourcing_items = { message: 'sourcing down' };
  const failed = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() + 60_000 });
  assert.deepEqual(failed.failures, ['procurement']);
  assert.match(failed.errors.procurement, /sourcing down|procurement watch read failed/);
  assert.equal(failed.counts.procurement, 0);
  assert.equal(workerErrors.rollout, 'Rollout background jobs');
  assert.deepEqual(workerFailures([{ count: 0, failure: 'rollout' }]), ['rollout']);

  db.readErrors = {};
  const deferred = await runRolloutJobs({ db: db as any, today: '2026-12-30', now: () => NOW, deadlineAt: Date.now() - 1 });
  assert.deepEqual(deferred.failures, []);
  assert.ok(deferred.deferred.includes('procurement'));
  assert.ok(deferred.deferred.includes('collections'));
  assert.ok(deferred.deferred.includes('aftercare'));
  assert.equal(deferred.counts.procurement, 0);
  assert.equal(db.rows('studio_procurement_watch').length, 0);
});

// ------------------------------------------------------------ approvals

test('F06 record-only decisions are honest non-binding notes and reject missing sources', () => {
  const owner = { uid: 'owner-1', role: 'owner' as const, owner: true, enabled: true, aal: 'aal2' };
  const payload = { subjectRef: 'task:1', version: 1, decision: 'approve', delegateTo: null, snoozeUntil: null };
  const issued = issueApprovalConfirmation({ subjectRef: 'task:1', version: 1, decision: 'approve', payload, actor: owner, now: '2026-12-30T10:00:00Z' });
  assert.equal(issued.ok, true);
  const confirmation = issued.confirmation!;
  const context = {
    confirmations: [confirmation], actor: owner, subjectVersion: 1, payload, now: '2026-12-30T10:01:00Z',
    sourceAvailable: true, alreadyQueued: false, recordOnly: true
  };
  const accepted = decide('task:1', 1, 'approve', confirmation.id, context);
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.queued, false);
  assert.equal(accepted.nonBinding, true);
  assert.match(accepted.message ?? '', /non-binding note/i);
  assert.match(accepted.message ?? '', /unchanged/i);
  const replay = decide('task:1', 1, 'approve', confirmation.id, { ...context, confirmations: { [confirmation.id]: { ...confirmation, usedAt: '2026-12-30T10:01:00Z' } } });
  assert.equal(replay.status, 'replayed');
  assert.equal(replay.queued, false);
  const missing = decide('task:1', 1, 'approve', confirmation.id, { ...context, sourceAvailable: false });
  assert.equal(missing.status, 'conflict');
  assert.equal(missing.code, 'source_unavailable');
});
