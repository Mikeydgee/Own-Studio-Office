import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  duplicatePeers, expenseFlags, expenseNextStep, expensePence, expenseSummary, expenseTotalBuckets,
  filterExpenses, financeCsvHeader, financeCsvRows, financeDate, financeRangePresets, formatExpensePounds,
  isExpenseDialogPanel, isExpenseTotalKey, isFinanceDate, isReceiptUrl, likelyDuplicateExpense,
  possibleDuplicateIds, type Expense
} from '../lib/finance.ts';

const base: Expense = {
  id: 'e1',
  project_id: null,
  sourcing_item_id: null,
  decision_id: null,
  supplier: 'Supplier',
  reference: 'INV-1',
  category: 'materials',
  document_date: '2026-12-01',
  amount_pence: 10_000,
  vat_pence: 1_000,
  status: 'committed',
  paid_on: null,
  receipt_url: null,
  notes: null,
  submitted_by: null,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  version: 1,
  voided_at: null,
  voided_by: null,
  void_reason: null
};

const row = (over: Partial<Expense>): Expense => ({ ...base, ...over });

test('expense money parses pounds and keeps pence', () => {
  assert.equal(expensePence('1250.50'), 125_050);
  assert.equal(expensePence('£1,250.50'), 125_050);
  assert.equal(expensePence('0'), 0);
  assert.equal(expensePence(''), null);
  assert.equal(expensePence('1.234'), undefined);
  assert.equal(expensePence('-1'), undefined);
  assert.equal(expensePence('1000000.01'), undefined);
  assert.equal(formatExpensePounds(125_050), '£1,250.50');
  assert.equal(formatExpensePounds(null), '—');
});

test('finance dates reject impossible calendar dates', () => {
  assert.equal(isFinanceDate('2024-02-29'), true);
  assert.equal(isFinanceDate('2026-02-29'), false);
  assert.equal(isFinanceDate('12/12/2026'), false);
  assert.equal(financeDate('2026-12-01'), '1 Dec 2026');
});

test('summary excludes voided rows and separates commitments from payments', () => {
  const summary = expenseSummary([
    row({ id: 'a', amount_pence: 10_000, vat_pence: 1_000, status: 'committed' }),
    row({ id: 'b', amount_pence: 20_000, vat_pence: 2_000, status: 'invoiced', receipt_url: 'https://example.com/b' }),
    row({ id: 'c', amount_pence: 30_000, vat_pence: 3_000, status: 'paid', paid_on: '2026-12-10' }),
    row({ id: 'd', amount_pence: 40_000, vat_pence: 4_000, status: 'paid', paid_on: '2026-12-11', voided_at: '2026-12-12T10:00:00.000Z', voided_by: 'owner', void_reason: 'Duplicate' })
  ]);
  assert.deepEqual(summary, {
    committedPence: 10_000,
    invoicedPence: 20_000,
    paidPence: 30_000,
    vatPence: 3_000,
    evidenceCount: 1,
    count: 3
  });
});

test('paid totals use the paid date, not the document date', () => {
  const summary = expenseSummary([
    row({ id: 'a', status: 'paid', amount_pence: 1_000, vat_pence: 100, paid_on: '2026-11-30', document_date: '2026-11-01' }),
    row({ id: 'b', status: 'paid', amount_pence: 2_000, vat_pence: 200, paid_on: '2026-12-10', document_date: '2026-11-20' }),
    row({ id: 'c', status: 'invoiced', amount_pence: 3_000, vat_pence: 300, document_date: '2026-10-01' })
  ], '2026-12-01', '2026-12-31');
  assert.equal(summary.paidPence, 2_000);
  assert.equal(summary.vatPence, 200);
  assert.equal(summary.invoicedPence, 3_000);
  assert.equal(summary.committedPence, 0);
});

test('the evidence filter shows invoices without a receipt link', () => {
  const rows = [
    row({ id: 'a', status: 'committed' }),
    row({ id: 'b', status: 'invoiced', receipt_url: 'https://example.com/b' }),
    row({ id: 'c', status: 'paid', receipt_url: null }),
    row({ id: 'd', status: 'invoiced', voided_at: '2026-12-12T10:00:00.000Z', voided_by: 'owner', void_reason: 'Duplicate' })
  ];
  assert.deepEqual(filterExpenses(rows, { evidence: true }).map((item) => item.id), ['c']);
  assert.deepEqual(filterExpenses(rows, { project: 'p1' }).map((item) => item.id), []);
  assert.deepEqual(filterExpenses([...rows, row({ id: 'e', project_id: 'p1' })], { project: 'p1' }).map((item) => item.id), ['e']);
});

test('possible duplicates use the supplier, reference and nearby amount', () => {
  const flagged = possibleDuplicateIds([
    row({ id: 'a', supplier: 'Supplier', reference: 'INV-1', amount_pence: 10_000, document_date: '2026-12-01' }),
    row({ id: 'b', supplier: ' supplier ', reference: 'inv-1', amount_pence: 9_000, document_date: '2026-12-02' }),
    row({ id: 'c', supplier: 'Other', reference: 'INV-1', amount_pence: 10_000, document_date: '2026-12-01' }),
    row({ id: 'd', supplier: 'Supplier', reference: 'INV-2', amount_pence: 10_000, document_date: '2026-12-03', voided_at: '2026-12-12T10:00:00.000Z', voided_by: 'owner', void_reason: 'Duplicate' })
  ]);
  assert.deepEqual([...flagged].sort(), ['a', 'b']);
  assert.deepEqual([...possibleDuplicateIds([
    row({ id: 'a', supplier: 'Supplier', reference: 'A', amount_pence: 10_000, document_date: '2026-12-01' }),
    row({ id: 'b', supplier: 'Supplier', reference: 'B', amount_pence: 10_000, document_date: '2026-12-08' })
  ])].sort(), ['a', 'b']);
  assert.deepEqual([...possibleDuplicateIds([
    row({ id: 'a', supplier: 'Supplier', reference: 'A', amount_pence: 10_000, document_date: '2026-12-01' }),
    row({ id: 'b', supplier: 'Supplier', reference: 'B', amount_pence: 10_000, document_date: '2026-12-09' })
  ])], []);
});

test('an empty CSV still has the documented header', () => {
  assert.deepEqual(financeCsvRows([], new Map()), []);
  assert.match(financeCsvHeader, /^"Date","Supplier",/);
  assert.match(financeCsvHeader, /"Gross","Paid on"/);
  assert.match(financeCsvHeader, /"Voided"$/);
});

test('the CSV export uses project names and separates net, VAT and gross', () => {
  const output = financeCsvRows([
    row({ project_id: 'p1', supplier: 'Fabric house', reference: 'INV-9', category: 'materials',
      amount_pence: 125_050, vat_pence: 20_000, status: 'paid', paid_on: '2026-12-10',
      receipt_url: 'https://example.com/receipt', notes: 'Living room' })
  ], new Map([['p1', 'Kitchen and living room']]));
  assert.deepEqual(output, [{
    Date: '2026-12-01',
    Supplier: 'Fabric house',
    Reference: 'INV-9',
    Project: 'Kitchen and living room',
    Category: 'Materials and finishes',
    Status: 'Paid',
    Net: '1050.50',
    VAT: '200.00',
    Gross: '1250.50',
    'Paid on': '2026-12-10',
    'Receipt link': 'https://example.com/receipt',
    Notes: 'Living room',
    Voided: ''
  }]);
});

test('receipt links must be https and within the stored limit', () => {
  assert.equal(isReceiptUrl('https://drive.example.com/receipt.pdf'), true);
  assert.equal(isReceiptUrl('http://drive.example.com/receipt.pdf'), false);
  assert.equal(isReceiptUrl('https://drive.example.com/receipt with space.pdf'), false);
  assert.equal(isReceiptUrl('javascript:alert(1)'), false);
  assert.equal(isReceiptUrl(null), false);
  assert.equal(isReceiptUrl(undefined), false);
  assert.equal(isReceiptUrl(`https://example.com/${'a'.repeat(2040)}`), false);
});

test('missing pieces come from the row state and ignore voided rows', () => {
  assert.deepEqual(expenseFlags(row({ status: 'committed' })).map((flag) => flag.key), ['not_invoiced']);
  assert.deepEqual(expenseFlags(row({ status: 'committed' }), true).map((flag) => flag.key), ['possible_duplicate', 'not_invoiced']);
  assert.deepEqual(expenseFlags(row({ status: 'invoiced', receipt_url: null })).map((flag) => flag.key), ['not_paid', 'no_receipt']);
  assert.deepEqual(expenseFlags(row({ status: 'invoiced', receipt_url: 'https://example.com/r' })).map((flag) => flag.key), ['not_paid']);
  assert.deepEqual(expenseFlags(row({ status: 'paid', receipt_url: null })).map((flag) => flag.key), ['no_receipt']);
  assert.deepEqual(expenseFlags(row({ status: 'paid', receipt_url: 'https://example.com/r' })), []);
  assert.deepEqual(expenseFlags(row({ status: 'paid', receipt_url: null, voided_at: '2026-12-12T10:00:00.000Z' })), []);
});

test('each row has one next step that matches the owner or staff view', () => {
  const committed = row({ status: 'committed' });
  const ownerCommitted = expenseNextStep(committed, { owner: true });
  assert.equal(ownerCommitted.key, 'record_invoice');
  assert.equal(ownerCommitted.actionLabel, 'Record invoice date');
  assert.equal(ownerCommitted.panel, 'invoice');
  assert.equal(ownerCommitted.ownerOnly, true);
  assert.equal(ownerCommitted.waitsOn, 'you');
  const staffCommitted = expenseNextStep(committed, { owner: false });
  assert.equal(staffCommitted.actionLabel, null);
  assert.equal(staffCommitted.panel, null);
  assert.equal(staffCommitted.ownerOnly, true);
  assert.equal(staffCommitted.waitsOn, 'owner');
  assert.match(staffCommitted.text, /owner/);

  const duplicateOwner = expenseNextStep(row({ status: 'invoiced', receipt_url: 'https://example.com/r' }), { owner: true, duplicate: true });
  assert.equal(duplicateOwner.key, 'review_duplicate');
  assert.equal(duplicateOwner.panel, 'duplicate');
  assert.equal(duplicateOwner.ownerOnly, true);
  const duplicateStaff = expenseNextStep(row({ status: 'invoiced', receipt_url: 'https://example.com/r' }), { owner: false, duplicate: true });
  assert.equal(duplicateStaff.actionLabel, 'View duplicate');
  assert.equal(duplicateStaff.waitsOn, 'owner');

  const noReceipt = row({ status: 'invoiced', receipt_url: null });
  const addReceipt = expenseNextStep(noReceipt, { owner: true });
  assert.equal(addReceipt.key, 'add_receipt');
  assert.equal(addReceipt.panel, 'receipt');
  assert.equal(addReceipt.ownerOnly, false);
  assert.equal(expenseNextStep(noReceipt, { owner: false }).actionLabel, 'Add receipt link');

  const invoiced = row({ status: 'invoiced', receipt_url: 'https://example.com/r' });
  assert.equal(expenseNextStep(invoiced, { owner: true }).key, 'mark_paid');
  assert.equal(expenseNextStep(invoiced, { owner: true }).panel, 'paid');
  assert.equal(expenseNextStep(invoiced, { owner: false }).actionLabel, null);
  assert.equal(expenseNextStep(invoiced, { owner: false }).waitsOn, 'owner');

  assert.equal(expenseNextStep(row({ status: 'paid', receipt_url: 'https://example.com/r', paid_on: '2026-12-10' }), { owner: true }).key, 'none');
  assert.equal(expenseNextStep(row({ status: 'paid', receipt_url: null, paid_on: '2026-12-10' }), { owner: true }).key, 'add_receipt');

  const voided = expenseNextStep(row({ voided_at: '2026-12-12T10:00:00.000Z', status: 'paid' }), { owner: true });
  assert.equal(voided.key, 'none');
  assert.equal(voided.actionLabel, null);
  assert.equal(voided.waitsOn, 'nobody');
  assert.deepEqual(voided.flags, []);
});

test('duplicate peers compare only the matching active rows', () => {
  const rows = [
    row({ id: 'a', supplier: 'Supplier', reference: 'INV-1', amount_pence: 10_000, document_date: '2026-12-01' }),
    row({ id: 'b', supplier: ' supplier ', reference: 'inv-1', amount_pence: 9_000, document_date: '2026-12-02' }),
    row({ id: 'c', supplier: 'Other', reference: 'INV-1', amount_pence: 10_000, document_date: '2026-12-01' }),
    row({ id: 'd', supplier: 'Supplier', reference: 'INV-1', amount_pence: 10_000, document_date: '2026-12-03', voided_at: '2026-12-12T10:00:00.000Z' })
  ];
  assert.deepEqual(duplicatePeers(rows, 'a').map((item) => item.id), ['b']);
  assert.deepEqual(duplicatePeers(rows, 'b').map((item) => item.id), ['a']);
  assert.deepEqual(duplicatePeers(rows, 'c'), []);
  assert.deepEqual(duplicatePeers(rows, 'd'), []);
  assert.deepEqual(duplicatePeers(rows, 'missing'), []);
  assert.equal(likelyDuplicateExpense(rows[0], rows[1]), true);
  assert.equal(likelyDuplicateExpense(rows[0], rows[2]), false);
  assert.equal(likelyDuplicateExpense(rows[0], rows[0]), false);
  assert.equal(likelyDuplicateExpense(rows[0], rows[3]), false);
});

test('totals name the exact rows they count', () => {
  const rows = [
    row({ id: 'c1', status: 'committed', amount_pence: 10_000, document_date: '2026-10-01' }),
    row({ id: 'i1', status: 'invoiced', amount_pence: 20_000, document_date: '2026-11-01' }),
    row({ id: 'p1', status: 'paid', amount_pence: 30_000, paid_on: '2026-12-10', document_date: '2026-11-20' }),
    row({ id: 'p2', status: 'paid', amount_pence: 40_000, paid_on: '2026-11-30', document_date: '2026-11-01' }),
    row({ id: 'v1', status: 'invoiced', amount_pence: 50_000, voided_at: '2026-12-12T10:00:00.000Z' })
  ];
  const buckets = expenseTotalBuckets(rows, '2026-12-01', '2026-12-31');
  assert.deepEqual(buckets.committed.rows.map((item) => item.id), ['c1']);
  assert.equal(buckets.committed.pence, 10_000);
  assert.equal(buckets.committed.count, 1);
  assert.match(buckets.committed.detail, /across all dates/i);
  assert.deepEqual(buckets.invoiced.rows.map((item) => item.id), ['i1']);
  assert.equal(buckets.invoiced.pence, 20_000);
  assert.equal(buckets.invoiced.count, 1);
  assert.match(buckets.invoiced.detail, /across all dates/i);
  assert.deepEqual(buckets.paid.rows.map((item) => item.id), ['p1']);
  assert.equal(buckets.paid.pence, 30_000);
  assert.equal(buckets.paid.count, 1);
  assert.match(buckets.paid.detail, /paid date from 1 Dec 2026 to 31 Dec 2026/i);
  assert.match(buckets.paid.shortLabel, /1 Dec 2026/);
  assert.match(buckets.paid.shortLabel, /31 Dec 2026/);
  const summary = expenseSummary(rows, '2026-12-01', '2026-12-31');
  assert.equal(buckets.committed.pence, summary.committedPence);
  assert.equal(buckets.invoiced.pence, summary.invoicedPence);
  assert.equal(buckets.paid.pence, summary.paidPence);
  const allDates = expenseTotalBuckets(rows);
  assert.deepEqual(allDates.paid.rows.map((item) => item.id), ['p1', 'p2']);
  assert.equal(allDates.paid.pence, 70_000);
  assert.equal(allDates.paid.detail, 'Every paid row that is not voided with any paid date. Amounts include VAT.');
});

test('quick ranges use studio calendar dates and handle January', () => {
  assert.deepEqual(financeRangePresets('2026-12-29').map((preset) => [preset.key, preset.from, preset.to]), [
    ['this_month', '2026-12-01', '2026-12-29'],
    ['last_month', '2026-11-01', '2026-11-30'],
    ['last_30', '2026-11-30', '2026-12-29'],
    ['this_year', '2026-01-01', '2026-12-29']
  ]);
  assert.deepEqual(financeRangePresets('2026-01-15').map((preset) => [preset.key, preset.from, preset.to]), [
    ['this_month', '2026-01-01', '2026-01-15'],
    ['last_month', '2025-12-01', '2025-12-31'],
    ['last_30', '2025-12-17', '2026-01-15'],
    ['this_year', '2026-01-01', '2026-01-15']
  ]);
  assert.deepEqual(financeRangePresets('not-a-date'), []);
});

test('dialog and total query values accept only known names', () => {
  assert.equal(isExpenseDialogPanel('invoice'), true);
  assert.equal(isExpenseDialogPanel('paid'), true);
  assert.equal(isExpenseDialogPanel('add'), false);
  assert.equal(isExpenseDialogPanel(null), false);
  assert.equal(isExpenseTotalKey('paid'), true);
  assert.equal(isExpenseTotalKey('voided'), false);
  assert.equal(isExpenseTotalKey(undefined), false);
});
