import assert from 'node:assert/strict';
import test from 'node:test';
import { canApplyCredit, incomePence, incomeSummary, projectMargin, type Income } from '../lib/income.ts';

function row(overrides: Partial<Income>): Income {
  return {
    id: 'row-1',
    project_id: 'project-1',
    customer: 'Ada Lovelace',
    reference: 'INV-1',
    kind: 'invoice',
    status: 'due',
    amount_pence: 100_000,
    paid_pence: 0,
    credit_pence: 0,
    undated_pence: 0,
    movements: [],
    issued_on: '2026-12-01',
    due_on: '2026-12-14',
    paid_on: null,
    notes: null,
    created_by: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    version: 1,
    voided_at: null,
    voided_by: null,
    void_reason: null,
    ...overrides,
    ...(overrides.movements === undefined && overrides.paid_pence && overrides.paid_on ? {
      movements: [payment(overrides.id ?? 'm', overrides.paid_pence, overrides.paid_on)]
    } : {})
  };
}

function payment(id: string, amount_pence: number, effective_on: string) {
  return { id, amount_pence, effective_on, kind: 'payment' as const, evidence: null };
}

test('pounds input becomes pence and keeps the same rules as expenses', () => {
  assert.equal(incomePence('2400.50'), 240_050);
  assert.equal(incomePence('£1,200'), 120_000);
  assert.equal(incomePence(''), null);
  assert.equal(incomePence('12.345'), undefined);
  assert.equal(incomePence('12,50'), undefined);
  assert.equal(incomePence('-5'), undefined);
});

test('invoiced and received follow the dates, outstanding keeps open rows', () => {
  const rows = [
    row({ id: 'a', amount_pence: 120_000, paid_pence: 120_000, status: 'paid', paid_on: '2026-12-05' }),
    row({ id: 'b', amount_pence: 80_000, paid_pence: 30_000, status: 'part_paid', paid_on: '2026-12-06' }),
    row({ id: 'c', amount_pence: 50_000, status: 'due', issued_on: '2026-11-01', due_on: '2026-11-20' }),
    row({ id: 'd', amount_pence: 999_000, status: 'void', voided_at: '2026-12-02T09:00:00Z', void_reason: 'Duplicate' }),
    row({ id: 'e', amount_pence: 60_000, status: 'due', issued_on: '2027-01-04', due_on: '2027-01-20' })
  ];
  const summary = incomeSummary(rows, '2026-12-01', '2026-12-31', '2026-12-13');
  assert.equal(summary.invoicedPence, 200_000);
  assert.equal(summary.receivedPence, 150_000);
  assert.equal(summary.outstandingPence, 50_000 + 50_000 + 60_000);
  assert.equal(summary.openCount, 3);
  assert.equal(summary.overdueCount, 1);
});

test('a part payment counts once, and a voided row counts for nothing', () => {
  const part = row({ amount_pence: 100_000, paid_pence: 25_000, status: 'part_paid', paid_on: '2026-12-10' });
  const voided = row({ id: 'v', status: 'void', voided_at: '2026-12-11T09:00:00Z', void_reason: 'Wrong customer' });
  const summary = incomeSummary([part, voided], '2026-12-01', '2026-12-31', '2026-12-13');
  assert.equal(summary.receivedPence, 25_000);
  assert.equal(summary.outstandingPence, 75_000);
  assert.equal(summary.overdueCount, 0);
});

test('project margin is money received minus paid spend', () => {
  const income = [
    row({ id: 'a', project_id: 'p1', status: 'paid', paid_pence: 300_000, amount_pence: 300_000, paid_on: '2026-12-02' }),
    row({ id: 'b', project_id: 'p1', status: 'due', paid_pence: 0 }),
    row({ id: 'c', project_id: 'p2', status: 'void', voided_at: '2026-12-03T09:00:00Z', void_reason: 'Error', paid_pence: 0 })
  ];
  const expenses = [
    { project_id: 'p1', amount_pence: 120_000, status: 'paid', voided_at: null },
    { project_id: 'p1', amount_pence: 40_000, status: 'invoiced', voided_at: null },
    { project_id: 'p2', amount_pence: 90_000, status: 'paid', voided_at: null },
    { project_id: 'p1', amount_pence: 10_000, status: 'paid', voided_at: '2026-12-04T09:00:00Z' },
    { project_id: null, amount_pence: 5_000, status: 'paid', voided_at: null }
  ];
  const margins = projectMargin(income, expenses);
  assert.deepEqual(margins.find((entry) => entry.projectId === 'p1'), {
    projectId: 'p1', receivedPence: 300_000, spentPence: 120_000, marginPence: 180_000
  });
  assert.deepEqual(margins.find((entry) => entry.projectId === 'p2'), {
    projectId: 'p2', receivedPence: 0, spentPence: 90_000, marginPence: -90_000
  });
  assert.equal(margins.length, 2);
});

test('date each instalment and show credits separately from cash and invoice revenue', () => {
  const invoice = row({ id: 'inv', amount_pence: 70_000, paid_pence: 70_000, credit_pence: 20_000,
    status: 'paid', issued_on: '2026-11-01', paid_on: '2026-12-03',
    movements: [payment('first', 20_000, '2026-11-10'), payment('second', 30_000, '2026-12-03'),
      { id: 'credit', kind: 'credit', amount_pence: 20_000, effective_on: '2026-12-03', evidence: null }]
  });
  const credit = row({ id: 'cred', kind: 'credit_note', amount_pence: 20_000, paid_pence: 20_000,
    credit_pence: 20_000, status: 'paid', movements: [] });
  const nov = incomeSummary([invoice, credit], '2026-11-01', '2026-11-30', '2026-12-13');
  const dec = incomeSummary([invoice, credit], '2026-12-01', '2026-12-31', '2026-12-13');
  assert.equal(nov.receivedPence, 20_000);
  assert.equal(dec.receivedPence, 30_000);
  assert.equal(nov.invoicedPence, 70_000);
  assert.equal(dec.invoicedPence, 0);
  assert.equal(dec.creditsIssuedPence, 20_000);
  assert.equal(dec.creditsAppliedPence, 20_000);
  assert.equal(dec.outstandingPence, 0);
  assert.equal(projectMargin([invoice, credit], [])[0].receivedPence, 50_000);
});

test('unreconciled receipts keep their value but never inherit the legacy latest date', () => {
  const invoice = row({ paid_pence: 50_000, undated_pence: 30_000, status: 'part_paid', paid_on: '2026-12-02',
    movements: [payment('evidence-backed', 20_000, '2026-12-02')] });
  const summary = incomeSummary([invoice], '2026-12-01', '2026-12-31', '2026-12-13');
  assert.equal(summary.receivedPence, 20_000);
  assert.equal(summary.undatedPence, 30_000);
  assert.equal(summary.outstandingPence, 50_000);
  assert.equal(projectMargin([invoice], [])[0].receivedPence, 50_000);
});

test('project margin uses the requested project for income and expenses', () => {
  const expenses = [{ project_id: 'other', amount_pence: 50_000, status: 'paid', voided_at: null }];
  assert.deepEqual(projectMargin([row({})], expenses, 'project-1'), [
    { projectId: 'project-1', receivedPence: 0, spentPence: 0, marginPence: 0 }
  ]);
});

test('credit matching requires the selected invoice, project and customer', () => {
  const credit = row({ kind: 'credit_note' });
  assert.equal(canApplyCredit(credit, row({ customer: 'ada Lovelace ' })), true);
  assert.equal(canApplyCredit(credit, row({ customer: 'Ada Wilson' })), false);
  assert.equal(canApplyCredit(credit, row({ project_id: 'other' })), false);
  assert.equal(canApplyCredit(row({ ...credit, status: 'part_paid', paid_pence: 50 }), row({})), false);
});
