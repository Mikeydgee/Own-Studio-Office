import assert from 'node:assert/strict';
import test from 'node:test';
import { incomePence, incomeSummary, projectMargin, type Income } from '../lib/income.ts';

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
    ...overrides
  };
}

test('pounds input becomes pence and keeps the same rules as expenses', () => {
  assert.equal(incomePence('2400.50'), 240_050);
  assert.equal(incomePence('£1,200'), 120_000);
  assert.equal(incomePence(''), null);
  assert.equal(incomePence('12.345'), undefined);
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
