import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forecastCash } from '../lib/rollout/f21-cash.ts';
import { recordCollectionStep, reviewDebt } from '../lib/rollout/f22-collections.ts';
import { decideRecommendation, reportWeek } from '../lib/rollout/f23-commercial-report.ts';
import { csvCell, reconcileMonth, safeFinanceCsv } from '../lib/rollout/f24-reconciliation.ts';
import { authoriseUse, prepareDerivative, withdrawPermission, type AssetRightRecord } from '../lib/rollout/f25-rights.ts';
import { planAftercare, recordReferral } from '../lib/rollout/f26-aftercare.ts';
import { prepareCampaign } from '../lib/rollout/f27-campaigns.ts';
import { attributeCohort, createCampaignCode, createChannelCode } from '../lib/rollout/f28-attribution.ts';

test('F21 cash: 13 Monday weeks, partial first week, carry-forward and reserve alert', () => {
  const anchor = { id: 'anchor-1', asOf: '2026-12-16', balancePence: 1_000_000, reservePence: 900_000 };
  const result = forecastCash('anchor-1', '2026-12-16', 'base', {
    anchor,
    invoices: [{ id: 'inv-1', reference: 'INV-1', dueOn: '2026-12-18', amountPence: 200_000 }],
    supplierObligations: [{ id: 'sup-1', description: 'Supplier order', dueOn: '2026-12-18', amountPence: 350_000 }]
  });
  assert.equal(result.ok, true);
  assert.equal(result.weeks.length, 13);
  assert.equal(result.weeks[0].weekStart, '2026-12-14');
  assert.equal(result.weeks[0].partial, true);
  assert.equal(result.weeks[0].from, '2026-12-16');
  assert.equal(result.weeks[0].receiptsPence, 200_000);
  assert.equal(result.weeks[0].paymentsPence, 350_000);
  assert.equal(result.weeks[0].closingPence, 850_000);
  assert.equal(result.closingPence, 850_000);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].key, 'reserve:anchor-1:2026-12-14');
  const suppressed = forecastCash('anchor-1', '2026-12-16', 'base', {
    anchor, priorAlerts: ['reserve:anchor-1:2026-12-14']
  });
  assert.equal(suppressed.alerts.length, 0);
});

test('F21 cash: partial payment, credit, void, replaced milestone, missing/overdue dates and delayed receipt', () => {
  const anchor = { id: 'a1', asOf: '2026-12-16', balancePence: 500_000, reservePence: 0 };
  const common = {
    anchor,
    invoices: [
      { id: 'paid', dueOn: '2026-12-17', amountPence: 100_000, paidPence: 60_000, creditsPence: 10_000 },
      { id: 'void', dueOn: '2026-12-17', amountPence: 999_000, voided: true },
      { id: 'mil-inv', dueOn: '2026-12-18', amountPence: 50_000, replacesMilestoneId: 'm1' },
      { id: 'undated', dueOn: null, amountPence: 70_000 },
      { id: 'overdue', dueOn: '2026-12-10', amountPence: 80_000 }
    ],
    milestones: [{ id: 'm1', description: 'Deposit milestone', dueOn: '2026-12-18', amountPence: 50_000, state: 'approved' }],
    supplierObligations: [{ id: 'tax', dueOn: '2026-12-20', amountPence: 40_000, vatBps: 2000, description: 'VAT bill' }]
  };
  const base = forecastCash('a1', '2026-12-16', 'base', common);
  assert.equal(base.ok, true);
  const totalReceipts = base.weeks.reduce((sum, week) => sum + week.receiptsPence, 0);
  assert.equal(totalReceipts, 30_000 + 50_000);
  const reasons = new Set(base.actionList.map((row) => `${row.sourceId}:${row.reason}`));
  assert.ok(reasons.has('undated:missing_date'));
  assert.ok(reasons.has('overdue:overdue'));
  assert.ok(reasons.has('m1:replaced_by_invoice'));
  assert.equal(base.weeks.reduce((sum, week) => sum + week.paymentsPence, 0), 48_000);

  const delayedBase = forecastCash('a1', '2026-12-16', 'base', {
    anchor, invoices: [{ id: 'late', dueOn: '2027-03-10', amountPence: 100_000 }]
  });
  assert.equal(delayedBase.weeks[12].receiptsPence, 100_000);
  const delayed = forecastCash('a1', '2026-12-16', 'delayed_receipt', {
    anchor, invoices: [{ id: 'late', dueOn: '2027-03-10', amountPence: 100_000 }]
  });
  assert.equal(delayed.weeks[12].receiptsPence, 0);
  assert.ok(delayed.exceptions.some((row) => row.sourceId === 'late' && row.reason === 'delayed_beyond_horizon'));

  const incomplete = forecastCash('a1', '2026-12-16', 'base', { anchor, ledgerComplete: false, ledgerError: 'ledger timeout' });
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.state, 'incomplete');
  assert.equal(incomplete.sourceHealth.ledger, 'incomplete');

  const pipelineBase = forecastCash('a1', '2026-12-16', 'base', {
    anchor, invoices: [{ id: 'pipe', dueOn: '2026-12-18', amountPence: 100_000, pipeline: true }]
  });
  assert.equal(pipelineBase.weeks[0].receiptsPence, 0);
  const pipeline = forecastCash('a1', '2026-12-16', 'pipeline', {
    anchor, invoices: [{ id: 'pipe', dueOn: '2026-12-18', amountPence: 100_000, pipeline: true }]
  });
  assert.equal(pipeline.weeks[0].receiptsPence, 100_000);
});

test('F22 collections: checkpoints move to next working day, one stage per run and owner intervention at 14 days', () => {
  const invoice = {
    id: 'inv-1', reference: 'OWN-104', customerName: 'Alex Sample', customerEmail: 'alex@example.com',
    dueOn: '2026-12-18', amountPence: 120_000, status: 'issued', balanceVersion: 1
  };
  const first = reviewDebt('inv-1', 1, '2026-12-15', { invoice, terms: { reference: 'OWN-104' } });
  assert.equal(first.ok, true);
  assert.equal(first.action, 'send');
  assert.equal(first.checkpoint, -3);
  assert.ok(first.draft?.body.includes('OWN-104'));
  assert.ok(first.draft?.body.includes('£1200.00'));
  assert.ok(first.draft?.body.includes('2026-12-18'));
  assert.equal(first.draft?.includesNewBankDetails, false);
  assert.equal(first.draft?.includesPenalty, false);

  const weekend = reviewDebt('inv-1', 1, '2026-12-20', {
    invoice,
    sentStages: [{ checkpoint: -3, balanceVersion: 1, outcome: 'sent' }]
  });
  assert.equal(weekend.action, 'wait');
  assert.equal(weekend.nextCheckpoint, 1);
  assert.equal(weekend.nextDate, '2026-12-21');
  const monday = reviewDebt('inv-1', 1, '2026-12-21', {
    invoice,
    sentStages: [{ checkpoint: -3, balanceVersion: 1, outcome: 'sent' }]
  });
  assert.equal(monday.action, 'send');
  assert.equal(monday.checkpoint, 1);

  const outage = reviewDebt('inv-1', 1, '2027-01-05', { invoice });
  assert.equal(outage.checkpoint, 14);
  assert.equal(outage.ownerIntervention, true);
  assert.equal(outage.action, 'send');
  assert.equal(outage.draft?.checkpoint, 14);
});

test('F22 collections: suppress void, dispute, plan, uncertain, missing recipient, pending delivery and refresh dispatch', () => {
  const base = {
    id: 'inv-2', reference: 'OWN-105', customerName: 'Sam', customerEmail: 'sam@example.com',
    dueOn: '2026-12-18', amountPence: 100_000, status: 'issued', balanceVersion: 1
  };
  for (const [patch, expected] of [
    [{ voided: true }, 'invoice_not_collectable'],
    [{ status: 'void' }, 'invoice_not_collectable'],
    [{ disputed: true }, 'disputed'],
    [{ paymentPlan: true }, 'payment_plan'],
    [{ uncertainBalance: true }, 'uncertain_balance'],
    [{ pendingDelivery: true }, 'pending_delivery'],
    [{ customerEmail: 'not-an-email' }, 'missing_recipient'],
    [{ recipientValid: false }, 'missing_recipient']
  ] as const) {
    const result = reviewDebt('inv-2', 1, '2026-12-21', { invoice: { ...base, ...patch } });
    assert.equal(result.action, 'hold', expected);
    assert.equal(result.reason, expected);
    assert.equal(result.draft, null);
  }
  const settled = reviewDebt('inv-2', 1, '2026-12-21', { invoice: { ...base, paidPence: 100_000 } });
  assert.equal(settled.action, 'complete');
  assert.equal(settled.reason, 'settled');

  const partialCredit = reviewDebt('inv-2', 2, '2026-12-21', {
    invoice: { ...base, balanceVersion: 2, creditsPence: 20_000 }
  });
  assert.equal(partialCredit.action, 'send');
  assert.equal(partialCredit.outstandingPence, 80_000);
  assert.ok(partialCredit.draft?.body.includes('£800.00'));

  const paidBeforeDispatch = reviewDebt('inv-2', 2, '2026-12-21', {
    invoice: { ...base, balanceVersion: 2, paidPence: 100_000 },
    mode: 'dispatch',
    priorDraft: { balanceVersion: 1, recipient: base.customerEmail, outstandingPence: 100_000, checkpoint: -3 }
  });
  assert.ok(['complete', 'hold'].includes(paidBeforeDispatch.action));
  assert.equal(paidBeforeDispatch.draft, null);

  const changedBeforeDispatch = reviewDebt('inv-2', 2, '2026-12-21', {
    invoice: { ...base, balanceVersion: 2, creditsPence: 20_000 },
    mode: 'dispatch',
    priorDraft: { balanceVersion: 1, recipient: base.customerEmail, outstandingPence: 100_000, checkpoint: -3 }
  });
  assert.equal(changedBeforeDispatch.action, 'hold');
  assert.equal(changedBeforeDispatch.reason, 'changed_before_dispatch');

  const stale = reviewDebt('inv-2', 1, '2026-12-21', { invoice: base, currentVersion: 2 });
  assert.equal(stale.action, 'conflict');
  assert.equal(stale.reason, 'stale_balance');
});

test('F22 collections: one successful contact per checkpoint and exact replay', () => {
  const first = recordCollectionStep('case-1', 1, 1, 'sent', { sentAt: '2026-12-21T09:00:00Z', recipient: 'a@example.com' });
  assert.equal(first.outcome, 'recorded');
  const replay = recordCollectionStep('case-1', 1, 1, 'sent', {
    previous: [first.step!], sentAt: '2026-12-21T09:00:00Z', recipient: 'a@example.com'
  });
  assert.equal(replay.outcome, 'replayed');
  const duplicate = recordCollectionStep('case-1', 1, 2, 'sent', { previous: [first.step!] });
  assert.equal(duplicate.outcome, 'duplicate');
  assert.equal(duplicate.ok, false);
  const failed = recordCollectionStep('case-1', 1, 2, 'failed', { previous: [first.step!] });
  assert.equal(failed.outcome, 'recorded');
  const invalid = recordCollectionStep('case-1', 3, 1, 'sent');
  assert.equal(invalid.outcome, 'invalid');
});

function metric(key: string, value: number | null, extra: Record<string, unknown> = {}) {
  return { key, value, completeness: value === null ? 'missing' as const : 'complete' as const, sourceRefs: [`source:${key}`], ...extra };
}

test('F23 weekly report: comparisons, missing dash, owner gate, causal summary rejected and cross-BST week', () => {
  const current = [
    metric('leads', 12), metric('overdue_replies', 2), metric('issued_work', 5),
    metric('accepted_fees', 500_000), metric('overdue_invoices', 3), metric('reserve_breaches', 1),
    metric('margin_risks', 2), metric('capacity_gaps', 1)
  ];
  const previous = [
    metric('leads', 10), metric('overdue_replies', 4), metric('issued_work', 5),
    metric('accepted_fees', 400_000), metric('overdue_invoices', 2), metric('reserve_breaches', 0),
    metric('margin_risks', 1), metric('capacity_gaps', 3)
  ];
  const trailingFour = [1, 2, 3, 4].map((week) => [
    metric('leads', 8 + week), metric('accepted_fees', 350_000 + week * 10_000), metric('overdue_invoices', 2),
    metric('issued_work', 4), metric('overdue_replies', 3), metric('reserve_breaches', 0),
    metric('margin_risks', 1), metric('capacity_gaps', 2)
  ]);
  const recommendations = [
    { metricKey: 'capacity_gaps', reasonCode: 'gap', action: 'Review capacity', deadline: '2026-12-18', exposurePence: 10_000, evidenceRefs: ['cap:1'] },
    { metricKey: 'overdue_invoices', reasonCode: 'cash', action: 'Chase two invoices', deadline: '2026-12-16', exposurePence: 20_000, evidenceRefs: ['inv:1'] },
    { metricKey: 'margin_risks', reasonCode: 'margin', action: 'Review margin risk', deadline: '2026-12-16', exposurePence: 50_000, evidenceRefs: ['m:1'] },
    { metricKey: 'leads', reasonCode: 'followup', action: 'Follow up new leads', deadline: '2026-12-20', exposurePence: 5_000, evidenceRefs: ['lead:1'] }
  ];
  const report = reportWeek('2026-12-07', '2026-12-14', 'v1', {
    current, previous, trailingFour, recommendations, owner: true,
    modelSummary: 'Fees will increase because we sent more quotes, projected savings are huge.'
  });
  assert.equal(report.ok, true);
  assert.equal(report.period?.start, '2026-12-07');
  assert.equal(report.period?.end, '2026-12-13');
  assert.equal(report.metrics.find((row) => row.key === 'leads')?.current, 12);
  assert.equal(report.metrics.find((row) => row.key === 'leads')?.changeVsPrevious, 2);
  assert.equal(report.recommendations.length, 3);
  // Deadline first, then verified exposure descending.
  assert.equal(report.recommendations[0].metricKey, 'margin_risks');
  assert.equal(report.recommendations[1].metricKey, 'overdue_invoices');
  assert.equal(report.recommendations[2].metricKey, 'capacity_gaps');
  assert.equal(report.summaryRejected, true);
  assert.ok(!/\b(projected savings|will increase|because)\b/i.test(report.summary));
  assert.equal(report.metrics.find((row) => row.key === 'accepted_fees')?.current, 500_000);

  const noFinance = reportWeek('2026-12-07', '2026-12-14', 'v1', {
    current, previous, trailingFour, recommendations: [recommendations[1]], owner: true, financeFeedAvailable: false
  });
  assert.equal(noFinance.incomplete, true);
  assert.equal(noFinance.metrics.find((row) => row.key === 'accepted_fees')?.current, null);
  assert.equal(noFinance.metrics.find((row) => row.key === 'accepted_fees')?.display, '—');
  assert.equal(noFinance.recommendations.length, 0);

  const missing = reportWeek('2026-12-07', '2026-12-14', 'v1', {
    current: [metric('leads', null), { key: 'accepted_fees', numerator: 100, denominator: 0, completeness: 'complete' }],
    owner: true
  });
  assert.equal(missing.metrics.find((row) => row.key === 'leads')?.display, '—');
  assert.equal(missing.metrics.find((row) => row.key === 'accepted_fees')?.current, null);
  assert.equal(missing.incomplete, true);

  const denied = reportWeek('2026-12-07', '2026-12-14', 'v1', { current, owner: false });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'owner_required');

  const bst = reportWeek('2026-10-26', '2026-11-02', 'v1', { current, owner: true });
  assert.equal(bst.period?.start, '2026-10-26');
  assert.equal(bst.period?.end, '2026-11-01');
  const monthEnd = reportWeek('2027-03-29', '2027-04-05', 'v1', { current, owner: true });
  assert.equal(monthEnd.period?.end, '2027-04-04');
});

test('F23 weekly report: quote revisions do not duplicate leads or fees, and repeat action is idempotent', () => {
  const report = reportWeek('2026-12-07', '2026-12-14', 'v1', {
    owner: true,
    current: [metric('leads', 0), metric('accepted_fees', 0)],
    previous: [metric('leads', 0), metric('accepted_fees', 0)],
    leads: [
      { id: 'lead-1', enquiryId: 'enq-1', createdAt: '2026-12-08T10:00:00Z' },
      { id: 'lead-2', enquiryId: 'enq-1', createdAt: '2026-12-09T10:00:00Z' }
    ],
    quoteRevisions: [
      { quoteId: 'q1', enquiryId: 'enq-1', revision: 1, accepted: true, valuePence: 100_000 },
      { quoteId: 'q1', enquiryId: 'enq-1', revision: 2, accepted: true, valuePence: 120_000 }
    ]
  });
  assert.equal(report.metrics.find((row) => row.key === 'leads')?.current, 1);
  assert.equal(report.metrics.find((row) => row.key === 'accepted_fees')?.current, 120_000);

  const first = decideRecommendation('rec-1', 'create_task');
  assert.equal(first.ok, true);
  assert.equal(first.status, 'task_created');
  assert.ok(first.taskRef);
  const repeat = decideRecommendation('rec-1', 'create_task', { existing: { status: 'task_created', taskRef: first.taskRef } });
  assert.equal(repeat.replayed, true);
  assert.equal(repeat.taskRef, first.taskRef);
  const dismissed = decideRecommendation('rec-2', 'dismiss', { reason: 'Known seasonal timing' });
  assert.equal(dismissed.status, 'dismissed');
  assert.equal(dismissed.dismissReason, 'Known seasonal timing');
});

test('F24 reconciliation: duplicate invoice, credit across period, missing receipt, promise and opening mismatch detected once', () => {
  const context = {
    acceptedQuotes: [{ id: 'q1', acceptedValuePence: 100_000, milestones: [{ sequence: 1, amountPence: 100_000, dueOn: '2026-12-20', invoiceId: 'inv-1' }] }],
    invoices: [
      { id: 'inv-1', reference: 'INV-1', quoteId: 'q1', projectId: 'p1', amountPence: 100_000, vatBps: 2000, issuedOn: '2026-12-10' },
      { id: 'inv-2', reference: 'INV-1', projectId: 'p1', amountPence: 100_000, vatBps: 2000, issuedOn: '2026-12-11' }
    ],
    payments: [
      { id: 'pay-1', invoiceId: 'inv-1', kind: 'payment', amountPence: 50_000, effectiveOn: '2026-12-15' },
      { id: 'pay-2', invoiceId: 'inv-1', kind: 'credit', amountPence: 10_000, effectiveOn: '2027-01-02' }
    ],
    supplierOrders: [{ id: 'o1', projectId: 'p1', reference: 'PO-1', amountPence: 45_000, orderOn: '2026-12-12' }],
    expenses: [],
    openingBalance: { asOf: '2026-12-01', amountPence: 100_000 },
    closingBalancePence: 50_000,
    ledgerMovements: [{ id: 'mov-1', amountPence: -20_000, effectiveOn: '2026-12-31' }],
    promises: [{ id: 'pr-1', title: 'Send sample', projectId: 'p1', dueOn: '2026-12-20', state: 'open' }],
    owner: true
  };
  const first = reconcileMonth('2026-12', '2027-01-05', context);
  assert.equal(first.ok, true);
  const rules = first.exceptions.map((row) => row.rule);
  assert.ok(rules.includes('duplicate_invoice'));
  assert.ok(rules.includes('credit_crosses_period'));
  assert.ok(rules.includes('missing_receipt'));
  assert.ok(rules.includes('overdue_promise'));
  assert.ok(rules.includes('opening_balance_mismatch'));
  assert.equal(new Set(first.exceptions.map((row) => row.canonicalKey)).size, first.exceptions.length);
  assert.equal(first.exportStatus, 'provisional');
  assert.equal(first.incomplete, false);
  const duplicate = first.exceptions.find((row) => row.rule === 'duplicate_invoice')!;
  assert.equal(duplicate.sourceRefs.length, 2);
  const again = reconcileMonth('2026-12', '2027-01-05', context);
  assert.equal(again.exceptions.length, first.exceptions.length);
  assert.equal(again.runId, first.runId);

  // A dismissed exception with the same material stays closed.
  const suppressed = reconcileMonth('2026-12', '2027-01-05', {
    ...context,
    priorExceptions: [{ rule: duplicate.rule, canonicalKey: duplicate.canonicalKey, state: 'dismissed', materialHash: duplicate.materialHash, reviewer: 'john' }]
  });
  const suppressedDup = suppressed.exceptions.find((row) => row.rule === 'duplicate_invoice')!;
  assert.equal(suppressedDup.state, 'dismissed');
  assert.equal(suppressedDup.reopened, false);

  // A material change reopens the exception.
  const changed = reconcileMonth('2026-12', '2027-01-05', {
    ...context,
    invoices: [context.invoices[0], { ...context.invoices[1], amountPence: 110_000 }],
    priorExceptions: [{ rule: duplicate.rule, canonicalKey: duplicate.canonicalKey, state: 'dismissed', materialHash: duplicate.materialHash, reviewer: 'john' }]
  });
  const reopened = changed.exceptions.find((row) => row.rule === 'duplicate_invoice')!;
  assert.equal(reopened.state, 'open');
  assert.equal(reopened.reopened, true);

  const incomplete = reconcileMonth('2026-12', '2027-01-05', {
    ...context, sourceHealth: { ledger: false }
  });
  assert.equal(incomplete.incomplete, true);
  assert.equal(incomplete.state, 'provisional');
  assert.equal(incomplete.exportStatus, 'provisional');

  const staff = reconcileMonth('2026-12', '2027-01-05', { ...context, staff: true });
  assert.equal(staff.ok, false);
  assert.equal(staff.error, 'owner_required');
  const noOwner = reconcileMonth('2026-12', '2027-01-05', { ...context, owner: false });
  assert.equal(noOwner.error, 'owner_required');

  const superseding = reconcileMonth('2026-12', '2027-01-05', {
    ...context, previousRun: { runId: 'run-old', sourceHash: 'different-hash' }
  });
  assert.equal(superseding.export?.supersedesRunId, 'run-old');
  assert.equal(superseding.supersedesRunId, 'run-old');

  assert.equal(csvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvCell('+cmd'), "'+cmd");
  assert.equal(csvCell('@import'), "'@import");
  const csv = safeFinanceCsv([{ ...duplicate, summary: '=SUM(A1:A2)' }]);
  assert.ok(csv.includes("'=SUM(A1:A2)"));
  assert.ok(!/(^|,)=SUM\(A1:A2\)/.test(csv));
});

test('F25 rights: default deny, exact/blanket grants, expiry, conflict, derivative review and withdrawal', () => {
  const right: AssetRightRecord = {
    id: 'right-1', assetHash: 'asset-hash-1', purpose: 'marketing', channel: 'website',
    grantorRef: 'client:alex', licenceRef: 'licence-1', evidenceRef: 'evidence-1',
    allowedFrom: '2026-12-01', allowedUntil: '2027-12-01', version: 1,
    attribution: 'Photo: Alex Sample', locationGranularity: 'city'
  };
  const website = authoriseUse('asset-hash-1', 'marketing', 'website', '2026-12-16', { rights: [right] });
  assert.equal(website.allowed, true);
  assert.equal(website.code, 'allowed');
  assert.equal(website.grantRef, 'right-1');
  assert.equal(website.basis, 'exact');

  const social = authoriseUse('asset-hash-1', 'marketing', 'social', '2026-12-16', { rights: [right] });
  assert.equal(social.allowed, false);
  assert.equal(social.code, 'use_not_permitted');
  const noRights = authoriseUse('asset-hash-1', 'marketing', 'website', '2026-12-16', { rights: [] });
  assert.equal(noRights.allowed, false);
  assert.equal(noRights.code, 'no_rights');
  const expired = authoriseUse('asset-hash-1', 'marketing', 'website', '2027-12-02', { rights: [right] });
  assert.equal(expired.allowed, false);
  assert.equal(expired.code, 'rights_expired');
  const incomplete = authoriseUse('asset-hash-1', 'marketing', 'website', '2026-12-16', {
    rights: [{ ...right, evidenceRef: null }]
  });
  assert.equal(incomplete.allowed, false);
  assert.equal(incomplete.code, 'rights_incomplete');
  const conflict = authoriseUse('asset-hash-1', 'marketing', 'website', '2026-12-16', {
    rights: [{ ...right, conflict: true }]
  });
  assert.equal(conflict.code, 'rights_conflict');
  const ambiguous = authoriseUse('asset-hash-1', 'marketing', 'website', '2026-12-16', {
    rights: [right, { ...right, id: 'right-1b' }]
  });
  assert.equal(ambiguous.code, 'rights_ambiguous');

  const blanket: AssetRightRecord = {
    id: 'blanket-1', assetHash: 'asset-hash-1', purpose: 'all', channel: ['website', 'social'],
    grantorRef: 'client:alex', licenceRef: 'licence-2', evidenceRef: 'evidence-2',
    allowedFrom: '2026-12-01', allowedUntil: '2027-12-01', blanketGrant: true, version: 1
  };
  const socialBlanket = authoriseUse('asset-hash-1', 'marketing', 'social', '2026-12-16', { rights: [blanket] });
  assert.equal(socialBlanket.allowed, true);
  assert.equal(socialBlanket.basis, 'blanket');

  const unapproved = prepareDerivative({ id: 'asset-1', assetHash: 'asset-hash-1', hasPeople: true, hasPaperwork: true, hasAddresses: true, hasReflections: true });
  assert.equal(unapproved.ok, true);
  assert.deepEqual(unapproved.flags, ['addresses', 'paperwork', 'people', 'reflections']);
  assert.equal(unapproved.derivative.metadataStripped, true);
  assert.equal(unapproved.canProceed, false);
  assert.equal(unapproved.derivative.reviewState, 'review');

  const broadRights: AssetRightRecord[] = [{ ...blanket, id: 'blanket-derivative' }];
  const approvedDerivative = prepareDerivative(
    { id: 'asset-1', assetHash: 'asset-hash-1', hasPeople: true },
    {
      review: {
        approved: true, approvedBy: 'john', crop: '4:5 crop', caption: 'Garden room', attribution: 'Alex Sample',
        locationDisclosure: 'Nottingham', rights: broadRights, asOf: '2026-12-16', purpose: 'marketing', channel: 'social'
      }
    }
  );
  assert.equal(approvedDerivative.canProceed, true);
  assert.equal(approvedDerivative.derivative.reviewState, 'approved');
  const approvedUse = authoriseUse(approvedDerivative.derivative.assetHash, 'marketing', 'social', '2026-12-16', {
    rights: broadRights, derivative: approvedDerivative.derivative
  });
  assert.equal(approvedUse.allowed, true);
  assert.equal(approvedUse.derivativeApproved, true);
  const rejectedUse = authoriseUse(unapproved.derivative.assetHash, 'marketing', 'social', '2026-12-16', {
    rights: broadRights, derivative: unapproved.derivative
  });
  assert.equal(rejectedUse.allowed, false);
  assert.equal(rejectedUse.code, 'derivative_not_approved');

  const withdrawal = withdrawPermission('right-1', '2026-12-16', {
    rights: [right],
    drafts: [{ id: 'draft-1', assetHash: 'asset-hash-1', state: 'draft', url: 'https://desk.example/draft-1' }],
    scheduled: [{ id: 'post-waiting', assetHash: 'asset-hash-1', state: 'scheduled', url: 'https://social.example/post-1' }],
    liveDestinations: [
      { id: 'dest-1', assetHash: 'asset-hash-1', url: 'https://social.example/live-1' },
      { id: 'dest-2', assetHash: 'asset-hash-1', url: 'https://website.example/live-2' }
    ],
    accessUrls: ['https://desk.example/private-link'],
    existingTasks: [{ key: 'takedown:right-1:dest-2', taskRef: 'task-2' }]
  });
  assert.equal(withdrawal.ok, true);
  assert.equal(withdrawal.code, 'withdrawn');
  assert.deepEqual(withdrawal.frozenDrafts, ['draft-1']);
  assert.deepEqual(withdrawal.frozenScheduled, ['post-waiting']);
  assert.ok(withdrawal.invalidatedUrls.includes('https://social.example/post-1'));
  assert.ok(withdrawal.invalidatedUrls.includes('https://desk.example/private-link'));
  assert.equal(withdrawal.takedownTasks.length, 2);
  assert.equal(withdrawal.takedownTasks.find((row) => row.destinationId === 'dest-1')?.status, 'open');
  assert.equal(withdrawal.takedownTasks.find((row) => row.destinationId === 'dest-2')?.status, 'existing');
  assert.equal(withdrawal.updatedRight?.state, 'withdrawn');
  const afterWithdrawal = authoriseUse('asset-hash-1', 'marketing', 'website', '2026-12-16', {
    rights: [withdrawal.updatedRight!]
  });
  assert.equal(afterWithdrawal.allowed, false);
  assert.equal(afterWithdrawal.code, 'rights_withdrawn');
  const replay = withdrawPermission('right-1', '2026-12-16', { rights: [withdrawal.updatedRight!] });
  assert.equal(replay.code, 'already_withdrawn');
  assert.equal(replay.replayed, true);
  assert.equal(replay.takedownTasks.length, 0);
});

test('F26 aftercare: handover wins over legacy completion, one cycle, snag pause and resume, opt-out and reply', () => {
  const handover = { revision: 2, acceptedAt: '2026-12-01T10:00:00Z', completedOn: '2026-12-01', state: 'accepted' as const };
  const base = planAftercare('proj-1', 2, '2026-12-02', { handover });
  assert.equal(base.ok, true);
  assert.equal(base.state, 'active');
  assert.equal(base.anchorReason, 'handover');
  assert.equal(base.checkpoints[0].dueOn, '2027-01-12');
  assert.equal(base.checkpoints[1].dueOn, '2027-01-26');
  assert.equal(base.referralAllowed, false);
  assert.equal(base.publicationRightsInferred, false);
  assert.ok(base.checkpoints[1].invitation?.includes('honest feedback'));
  assert.ok(!/positive|5 star|five star/i.test(base.checkpoints[1].invitation ?? ''));

  const legacy = planAftercare('proj-2', 0, '2026-12-02', {
    completion: { verified: true, verifiedOn: '2026-12-01' }
  });
  assert.equal(legacy.anchorReason, 'legacy_completion');
  assert.equal(legacy.checkpoints[0].dueOn, '2027-01-12');

  const pending = planAftercare('proj-1', 2, '2026-12-02', { handover: { ...handover, state: 'draft' } });
  assert.equal(pending.state, 'pending');
  assert.equal(pending.reason, 'handover_not_accepted');

  const namedWithLegacyCycle = planAftercare('proj-1', 2, '2026-12-02', {
    handover,
    existingCycle: { id: 'old-cycle', handoverRevision: null, anchorOn: '2026-12-01', state: 'active' },
    existingDrafts: [{ id: 'old-draft', purpose: 'check_in', dueOn: '2027-01-12', state: 'scheduled', handoverRevision: null }]
  });
  assert.equal(namedWithLegacyCycle.action, 'supersede');
  assert.equal(namedWithLegacyCycle.supersedesId, 'old-cycle');
  assert.deepEqual(namedWithLegacyCycle.retiredDraftIds, ['old-draft']);

  const duplicate = planAftercare('proj-1', 2, '2026-01-16', {
    handover,
    existingCycle: { id: 'cycle-live', handoverRevision: 2, anchorOn: '2026-12-01', state: 'active' },
    existingDrafts: [{ id: 'draft-live', purpose: 'check_in', dueOn: '2027-01-12', state: 'scheduled', handoverRevision: 2 }],
    duplicateCompletionEvents: 2
  });
  assert.equal(duplicate.action, 'unchanged');
  assert.equal(duplicate.duplicateCompletionIgnored, 1);
  assert.deepEqual(duplicate.existingDraftIds, ['draft-live']);
  assert.equal(duplicate.nextCheck, '2027-01-12');

  const snag = planAftercare('proj-1', 2, '2026-12-10', {
    handover, openSnags: [{ id: 'snag-1', description: 'Loose handle' }]
  });
  assert.equal(snag.state, 'paused');
  assert.equal(snag.reason, 'open_service_issue');
  assert.equal(snag.nextCheck, null);
  assert.equal(snag.internalServiceTasks.length, 1);
  assert.equal(snag.checkpoints.every((row) => row.state === 'suppressed'), true);

  const resolvedNoCheck = planAftercare('proj-1', 2, '2026-12-11', {
    handover, openSnags: [{ id: 'snag-1', closedAt: '2026-12-10T12:00:00Z' }], contactCheckedAt: '2026-12-09'
  });
  assert.equal(resolvedNoCheck.state, 'paused');
  assert.equal(resolvedNoCheck.reason, 'fresh_contact_check_required');

  const resolved = planAftercare('proj-1', 2, '2026-12-12', {
    handover, openSnags: [{ id: 'snag-1', closedAt: '2026-12-10T12:00:00Z' }], contactCheckedAt: '2026-12-11'
  });
  assert.equal(resolved.state, 'active');
  assert.equal(resolved.nextCheck, '2027-01-12');

  const optedOut = planAftercare('proj-1', 2, '2026-12-12', { handover, optOut: true });
  assert.equal(optedOut.state, 'suppressed');
  assert.equal(optedOut.reason, 'client_opted_out');
  assert.equal(optedOut.checkpoints.every((row) => row.state === 'suppressed'), true);

  const replied = planAftercare('proj-1', 2, '2026-12-12', { handover, clientRepliedAt: '2026-12-05' });
  assert.equal(replied.checkpoints.find((row) => row.purpose === 'check_in')?.reason, 'client_replied');
  assert.equal(replied.checkpoints.find((row) => row.purpose === 'feedback')?.state, 'scheduled');

  const referred = planAftercare('proj-1', 2, '2026-12-12', {
    handover, contactPermission: true, referralPolicyAllowed: true, praise: 'Five star service!'
  });
  assert.equal(referred.referralAllowed, true);
  const noPolicy = planAftercare('proj-1', 2, '2026-12-12', { handover, contactPermission: true, referralPolicyAllowed: false, praise: 'Five star service!' });
  assert.equal(noPolicy.referralAllowed, false);
  assert.equal(noPolicy.referralDeniedReason, 'referral_policy_not_approved');
});

test('F26 aftercare: referrals require permission and never contact a third party directly', () => {
  const denied = recordReferral('proj-1', 'enq-9', { contactPermission: false, policyAllowed: true, permissionRef: 'perm-1' });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'denied');
  const allowed = recordReferral('proj-1', 'enq-9', { contactPermission: true, policyAllowed: true, permissionRef: 'perm-1', evidenceRef: 'email-1' }, { asOf: '2026-12-12' });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.code, 'recorded');
  assert.equal(allowed.referral?.outboundContact, false);
  assert.equal(allowed.referral?.originProject, 'proj-1');
  const replay = recordReferral('proj-1', 'enq-9', { contactPermission: true, policyAllowed: true, permissionRef: 'perm-1' }, {
    existing: [{ originProject: 'proj-1', enquiryId: 'enq-9', permissionRef: 'perm-1' }]
  });
  assert.equal(replay.code, 'replayed');
});

function campaignRights(): AssetRightRecord[] {
  return [
    { id: 'r-before', assetHash: 'before-1', purpose: 'marketing', channel: ['website', 'instagram', 'pinterest', 'google_business'], grantorRef: 'client', licenceRef: 'lic-1', evidenceRef: 'ev-1', allowedFrom: '2026-01-01', allowedUntil: '2027-12-31', version: 1 },
    { id: 'r-after', assetHash: 'after-1', purpose: 'marketing', channel: ['website', 'instagram', 'pinterest', 'google_business'], grantorRef: 'client', licenceRef: 'lic-2', evidenceRef: 'ev-2', allowedFrom: '2026-01-01', allowedUntil: '2027-12-31', version: 1 }
  ];
}

function campaignProject(overrides: Record<string, unknown> = {}) {
  return {
    id: 'proj-c1', title: 'Garden Room', status: 'completed', completedOn: '2026-11-20',
    service: 'Home', serviceApproved: true, location: 'West Bridgford', broadLocation: 'Nottingham',
    approvedLocationTerms: ['Nottingham'],
    facts: [{ key: 'design', label: 'Design', value: 'Oak joinery and a quiet reading corner.', sourceRef: 'fact:1', approved: true }],
    outcome: 'A calm room used every day.', outcomeSourceRef: 'fact:2',
    quotes: [{ text: 'It feels like a different house.', client: 'Alex', sourceRef: 'quote:1', approved: true }],
    beforeAfter: [{ beforeHash: 'before-1', afterHash: 'after-1', room: 'Garden room', roomIdentity: 'garden-room', viewpointConfirmed: true }],
    visualReview: { 'before-1': { approved: true }, 'after-1': { approved: true } },
    ...overrides
  };
}

test('F27 campaigns: rights-cleared variants, citations, channel previews and export-only unsupported channels', () => {
  const rights = campaignRights();
  const result = prepareCampaign('proj-c1', 'rights-v1', ['website', 'instagram', 'pinterest', 'google_business', 'facebook'], {
    project: campaignProject(), rights, asOf: '2026-12-16'
  });
  assert.equal(result.ok, true);
  assert.equal(result.requiresApproval, true);
  assert.equal(result.editingResetsApproval, false);
  assert.equal(result.blocked, false);
  const channels = new Set(result.variants.map((row) => row.channel));
  for (const channel of ['website', 'instagram', 'pinterest', 'google_business', 'facebook']) assert.ok(channels.has(channel));
  const caseStudy = result.variants.find((row) => row.kind === 'case_study')!;
  assert.ok(caseStudy.body.includes('Garden Room'));
  assert.ok(caseStudy.body.includes('Oak joinery'));
  assert.ok(caseStudy.citations.includes('fact:1'));
  assert.ok(caseStudy.citations.includes('quote:1'));
  assert.ok(caseStudy.rightsExpiry.includes('2027-12-31'));
  assert.equal(caseStudy.state, 'draft');
  assert.equal(caseStudy.publishable, true);
  for (const variant of result.variants) {
    assert.ok(variant.length <= variant.lengthLimit || variant.issues.some((issue) => issue.code === 'too_long'));
    assert.equal(variant.alreadyPublished, false);
  }
  const facebook = result.variants.find((row) => row.channel === 'facebook')!;
  assert.equal(facebook.supported, false);
  assert.equal(facebook.state, 'export_only');
  assert.equal(facebook.publishable, false);
  assert.equal(result.releaseCalendar.length, 3);
});

test('F27 campaigns: disallowed location, invented quote, award claim, mixed-room images and rights withdrawal block variants', () => {
  const rights = campaignRights();
  const location = prepareCampaign('proj-c1', 'r1', ['website'], {
    project: campaignProject({ location: '12 Main Street, Nottingham NG1 1AA', broadLocation: null }),
    rights, asOf: '2026-12-16'
  });
  assert.ok(location.issues.some((row) => row.code === 'disallowed_location'));
  assert.equal(location.variants.every((row) => row.state === 'blocked'), true);

  const inventedQuote = prepareCampaign('proj-c1', 'r1', ['website'], {
    project: campaignProject(), rights, requestedQuote: 'Best designer in the world', asOf: '2026-12-16'
  });
  assert.ok(inventedQuote.issues.some((row) => row.code === 'unsupported_quote'));
  assert.equal(inventedQuote.variants.every((row) => row.state === 'blocked'), true);

  const award = prepareCampaign('proj-c1', 'r1', ['website'], {
    project: campaignProject({ awards: [{ title: 'Regional Design Award' }] }), rights, asOf: '2026-12-16'
  });
  assert.ok(award.issues.some((row) => row.code === 'unsupported_award'));
  assert.equal(award.variants.every((row) => row.state === 'blocked'), true);

  const mixedRoom = prepareCampaign('proj-c1', 'r1', ['website'], {
    project: campaignProject({ beforeAfter: [{ beforeHash: 'before-1', afterHash: 'after-1', room: 'Kitchen', viewpointConfirmed: false }] }),
    rights, asOf: '2026-12-16'
  });
  assert.ok(mixedRoom.issues.some((row) => row.code === 'mixed_room_images'));
  assert.equal(mixedRoom.variants.every((row) => row.state === 'blocked'), true);

  const withdrawnRights = rights.map((right) => right.assetHash === 'before-1' ? { ...right, revokedAt: '2026-12-15T09:00:00Z', state: 'withdrawn' } : right);
  const withdrawn = prepareCampaign('proj-c1', 'r1', ['website', 'instagram'], {
    project: campaignProject(), rights: withdrawnRights, asOf: '2026-12-16'
  });
  assert.ok(withdrawn.issues.some((row) => row.code === 'rights_not_cleared'));
  assert.equal(withdrawn.variants.every((row) => row.state === 'blocked'), true);
});

test('F27 campaigns: approval is per destination and content version; edits reset it; publications are idempotent', () => {
  const rights = campaignRights();
  const project = campaignProject();
  const draft = prepareCampaign('proj-c1', 'r1', ['website', 'instagram', 'facebook'], { project, rights, asOf: '2026-12-16' });
  const websiteCase = draft.variants.find((row) => row.kind === 'case_study')!;
  const instagram = draft.variants.find((row) => row.channel === 'instagram')!;
  const facebook = draft.variants.find((row) => row.channel === 'facebook')!;
  const approval = { channel: 'website', kind: 'case_study', contentHash: websiteCase.contentHash, approvalRef: 'appr-website', approvedBy: 'john', approvedAt: '2026-12-16T11:00:00Z' };
  const approved = prepareCampaign('proj-c1', 'r1', ['website', 'instagram', 'facebook'], {
    project, rights, asOf: '2026-12-16', approval, providerAvailable: { instagram: true, facebook: true }
  });
  const approvedCase = approved.variants.find((row) => row.kind === 'case_study')!;
  assert.equal(approvedCase.state, 'approved');
  assert.equal(approvedCase.approvalRef, 'appr-website');
  assert.equal(approved.variants.find((row) => row.channel === 'instagram')!.state, 'draft');
  assert.equal(approved.variants.find((row) => row.channel === 'facebook')!.state, 'export_only');

  const edited = prepareCampaign('proj-c1', 'r1', ['website'], {
    project, rights, asOf: '2026-12-16', approval, editing: { textChanged: true }
  });
  const editedCase = edited.variants.find((row) => row.kind === 'case_study')!;
  assert.equal(editedCase.state, 'draft');
  assert.ok(edited.editingResetsApproval);
  assert.ok(edited.issues.some((row) => row.code === 'approval_reset_after_edit'));

  const stale = prepareCampaign('proj-c1', 'r1', ['website'], {
    project, rights, asOf: '2026-12-16', approval: { ...approval, contentHash: 'different-content-hash' }
  });
  assert.ok(stale.issues.some((row) => row.code === 'approval_stale'));

  const published = prepareCampaign('proj-c1', 'r1', ['website'], {
    project, rights, asOf: '2026-12-16', approval,
    existingPublications: [{ channel: 'website', kind: 'case_study', publishKey: websiteCase.publishKey, receipt: 'receipt-1', url: 'https://own.example/journal/garden-room', publishedAt: '2026-12-16T12:00:00Z' }]
  });
  const publishedCase = published.variants.find((row) => row.kind === 'case_study')!;
  assert.equal(publishedCase.state, 'published');
  assert.equal(publishedCase.alreadyPublished, true);
  assert.equal(publishedCase.publicationRef, 'receipt-1');
  assert.ok(!published.publishKeys.includes(websiteCase.publishKey));

  const providerMissing = prepareCampaign('proj-c1', 'r1', ['instagram'], {
    project, rights, asOf: '2026-12-16', providerAvailable: { instagram: false },
    approval: { channel: 'instagram', kind: 'instagram', contentHash: instagram.contentHash, approvalRef: 'appr-insta', approvedBy: 'john', approvedAt: '2026-12-16T11:00:00Z' }
  });
  assert.equal(providerMissing.variants.find((row) => row.channel === 'instagram')!.state, 'export_only');

  const facebookApproved = prepareCampaign('proj-c1', 'r1', ['facebook'], {
    project, rights, asOf: '2026-12-16',
    approval: { channel: 'facebook', kind: 'export_pack', contentHash: facebook.contentHash, approvalRef: 'appr-fb', approvedBy: 'john', approvedAt: '2026-12-16T11:00:00Z' }
  });
  assert.equal(facebookApproved.variants.find((row) => row.channel === 'facebook')!.state, 'export_only');
});

test('F28 attribution: opaque codes, first-touch wins, revised accepted fee once, Unknown group, suppression below ten leads and CPA rules', () => {
  assert.equal(createChannelCode('Referral'), createChannelCode('referral'));
  const code = createCampaignCode('instagram', { seed: 'seed-1', campaignId: 'camp-1' });
  assert.match(code, /^c_[0-9a-f]{10}$/);
  assert.ok(!code.includes('alex@example.com'));
  assert.notEqual(code, createCampaignCode('instagram', { seed: 'seed-2', campaignId: 'camp-1' }));

  const enquiries = Array.from({ length: 12 }, (_, index) => ({
    id: `enq-${index + 1}`,
    receivedAt: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
    status: index === 0 ? 'qualified' : index === 1 ? 'qualified' : 'new',
    qualified: index === 0 || index === 1
  }));
  const touches = [
    ...Array.from({ length: 10 }, (_, index) => ({
      id: `touch-r-${index + 1}`, enquiryId: `enq-${index + 1}`, channel: 'referral', observedAt: `2026-12-${String(index + 1).padStart(2, '0')}T09:00:00Z`, basis: 'first_touch'
    })),
    { id: 'touch-assist-1', enquiryId: 'enq-1', channel: 'instagram', observedAt: '2026-12-02T09:00:00Z', basis: 'assist' },
    { id: 'touch-s-1', enquiryId: 'enq-11', channel: 'instagram', observedAt: '2026-12-11T09:00:00Z', basis: 'first_touch' }
  ];
  const context = {
    owner: true,
    enquiries,
    touches,
    bookings: [{ id: 'b1', enquiryId: 'enq-1', status: 'confirmed', startsAt: '2026-12-15T10:00:00Z' }],
    opportunities: [{ id: 'o1', enquiryId: 'enq-1', stage: 'qualified' }],
    acceptedQuotes: [
      { id: 'q1-r1', quoteId: 'q1', enquiryId: 'enq-1', revision: 1, accepted: true, acceptedAt: '2026-12-20T10:00:00Z', netFeePence: 200_000 },
      { id: 'q1-r2', quoteId: 'q1', enquiryId: 'enq-1', revision: 2, accepted: true, acceptedAt: '2026-12-21T10:00:00Z', netFeePence: 250_000 },
      { id: 'q2', quoteId: 'q2', enquiryId: 'enq-2', revision: 1, accepted: true, acceptedAt: '2026-12-22T10:00:00Z', netFeePence: 999_999, voided: true }
    ],
    costs: [{ period: '2026-12-01', channel: 'referral', pence: 100_000, evidenceRef: 'cost:1' }],
    cashReceipts: [{ enquiryId: 'enq-1', amountPence: 50_000, receivedOn: '2026-12-28' }]
  };
  const report = attributeCohort('2026-12', '2026-12-31', 'first_touch', context);
  assert.equal(report.ok, true);
  assert.equal(report.totals?.leads, 12);
  assert.equal(report.totals?.knownSourceLeads, 11);
  assert.equal(report.totals?.unknownSourceLeads, 1);
  assert.equal(report.totals?.acquiredClients, 1);
  assert.equal(report.totals?.acceptedNetFeesPence, 250_000);
  assert.equal(report.totals?.consultations, 1);
  assert.equal(report.totals?.assists, 1);
  assert.equal(report.totals?.acceptedNetFeesPence, 250_000);
  const referral = report.channels.find((row) => row.channel === 'referral')!;
  assert.equal(referral.leads, 10);
  assert.equal(referral.acquiredClients, 1);
  assert.equal(referral.acceptedNetFeesPence, 250_000);
  assert.equal(referral.spendPence, 100_000);
  assert.equal(referral.costPerAcquisitionPence, 100_000);
  assert.equal(referral.rankingVisible, true);
  assert.equal(referral.rank, 1);
  const instagram = report.channels.find((row) => row.channel === 'instagram')!;
  assert.equal(instagram.leads, 1);
  assert.equal(instagram.rankingVisible, false);
  assert.equal(instagram.rank, null);
  assert.equal(instagram.costPerAcquisitionPence, null);
  assert.ok(instagram.unavailable.includes('cost_per_acquisition'));
  const unknown = report.unknown!;
  assert.equal(unknown.channel, 'Unknown');
  assert.equal(unknown.leads, 1);
  assert.equal(unknown.rank, null);
  assert.equal(report.corrections.length, 0);
  assert.equal(report.experiment?.durationDays, 30);
  assert.equal(report.experiment?.requiresOwnerApproval, true);
  assert.equal(report.metricSummary?.acceptedFeesPence, 250_000);
  assert.equal(report.totals?.cashReceivedPence, 50_000);

  // Manual correction keeps the prior source and reason.
  const corrected = attributeCohort('2026-12', '2026-12-31', 'first_touch', {
    ...context,
    touches: [
      ...touches,
      { id: 'corr-1', enquiryId: 'enq-2', channel: 'pinterest', observedAt: '2026-12-20T09:00:00Z', basis: 'manual_correction', correctionReason: 'Client confirmed Pinterest' }
    ]
  });
  assert.equal(corrected.corrections.length, 1);
  assert.equal(corrected.corrections[0].previousSource, 'referral');
  assert.equal(corrected.corrections[0].newSource, 'pinterest');
  assert.equal(corrected.channels.find((row) => row.channel === 'pinterest')?.leads, 1);
  assert.equal(corrected.channels.find((row) => row.channel === 'referral')?.leads, 9);
  assert.equal(corrected.channels.find((row) => row.channel === 'referral')?.rankingVisible, false);
  assert.equal(corrected.channels.find((row) => row.channel === 'referral')?.rank, null);

  // A correction without a reason is ignored.
  const badCorrection = attributeCohort('2026-12', '2026-12-31', 'first_touch', {
    ...context,
    touches: [...touches, { id: 'corr-2', enquiryId: 'enq-2', channel: 'pinterest', observedAt: '2026-12-20T09:00:00Z', basis: 'manual_correction' }]
  });
  assert.equal(badCorrection.corrections.length, 0);
  assert.equal(badCorrection.channels.find((row) => row.channel === 'referral')?.leads, 10);

  // Removing a touch leaves the enquiry intact in Unknown.
  const removedTag = attributeCohort('2026-12', '2026-12-31', 'first_touch', {
    ...context, touches: touches.filter((row) => row.enquiryId !== 'enq-11')
  });
  assert.equal(removedTag.totals?.leads, 12);
  assert.equal(removedTag.totals?.unknownSourceLeads, 2);
  assert.equal(removedTag.channels.find((row) => row.channel === 'instagram'), undefined);

  // Missing spend yields unavailable CPA; zero acquisitions also yields unavailable CPA.
  const { costs: _costs, ...withoutCosts } = context;
  const missingSpend = attributeCohort('2026-12', '2026-12-31', 'first_touch', withoutCosts);
  assert.equal(missingSpend.totals?.spendPence, null);
  assert.equal(missingSpend.totals?.costPerAcquisitionPence, null);
  assert.ok(missingSpend.channels.every((row) => row.costPerAcquisitionPence === null));
  const noAcquisition = attributeCohort('2026-12', '2026-12-31', 'first_touch', { ...context, acceptedQuotes: [] });
  assert.equal(noAcquisition.totals?.acquiredClients, 0);
  assert.equal(noAcquisition.totals?.costPerAcquisitionPence, null);

  // As-of excludes later touches and accepted quotes, and a failed source marks the report incomplete.
  const asOf = attributeCohort('2026-12', '2026-12-10', 'first_touch', context);
  assert.ok(asOf.totals!.leads <= 10);
  assert.equal(asOf.totals?.acceptedNetFeesPence, 0);
  const health = attributeCohort('2026-12', '2026-12-31', 'first_touch', { ...context, sourceHealth: { touches: false } });
  assert.equal(health.incomplete, true);
  const denied = attributeCohort('2026-12', '2026-12-31', 'first_touch', { ...context, owner: false });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'owner_required');
});
