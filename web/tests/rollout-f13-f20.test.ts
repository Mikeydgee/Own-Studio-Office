import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  confirmTime, remainingEffort, startTimer, visibleTimeEntry, weeklyReview, type TimeEntry, type TimeRate
} from '../lib/rollout/f13-time.ts';
import { assessChange, lockBaseline, type ScopeBaseline } from '../lib/rollout/f14-scope.ts';
import { forecastMargin } from '../lib/rollout/f15-margin.ts';
import { applyVariation, canUnlockWork, type VariationContext } from '../lib/rollout/f16-variation.ts';
import { compareOffers, selectOffer, type SupplierOffer } from '../lib/rollout/f17-offers.ts';
import { planCapacity, type CapacityBlock, type CapacityRule } from '../lib/rollout/f18-capacity.ts';
import { assessSupply, type SupplyItem, type ProcurementWatchRow } from '../lib/rollout/f19-procurement.ts';
import { prepareUpdate, type UpdateAudienceMember, type UpdateChange } from '../lib/rollout/f20-updates.ts';

const owner = { uid: 'owner-1', role: 'owner', owner: true, enabled: true, aal: 'aal2' };
const staff = { uid: 'staff-1', role: 'staff', enabled: true, aal: 'aal2' };
const rates: TimeRate[] = [
  { rateVersion: 'r-2027', hourlyRatePence: 4000, effectiveFrom: '2027-01-01', effectiveTo: '2027-12-31' }
];

test('F13 confirms 90 minutes at £40/hour to an immutable £60 cost and hides cost from staff', () => {
  const entry: TimeEntry = {
    id: 'entry-1', memberId: 'staff-1', projectId: 'proj-1', role: 'designer',
    startedAt: '2027-05-04T09:00:00.000Z', endedAt: '2027-05-04T10:30:00.000Z',
    minutes: null, version: 1, state: 'submitted'
  };
  const result = confirmTime('entry-1', 90, 1, {
    entry, rates, actor: owner, now: '2027-05-04T10:35:00.000Z'
  });
  assert.equal(result.ok, true);
  assert.equal(result.outcome, 'accepted');
  assert.equal(result.cost?.costPence, 6000);
  assert.equal(result.cost?.rateVersion, 'r-2027');
  assert.equal(result.cost?.immutable, true);
  assert.equal(result.entry?.state, 'confirmed');
  assert.equal(result.entry?.version, 2);

  const replay = confirmTime('entry-1', 90, 2, {
    entry: result.entry, rates, actor: owner, now: '2027-05-04T10:36:00.000Z'
  });
  assert.equal(replay.outcome, 'replayed');
  assert.equal(replay.cost?.costPence, 6000);

  const stale = confirmTime('entry-1', 90, 1, { entry: result.entry, rates, actor: owner });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale_version');

  const staffOwn = confirmTime('staff-entry', 90, 1, {
    entry: { id: 'staff-entry', memberId: 'staff-1', startedAt: '2027-05-05T09:00:00.000Z', state: 'submitted', version: 1 },
    rates, actor: staff, now: '2027-05-05T10:30:00.000Z'
  });
  assert.equal(staffOwn.ok, true);
  assert.equal(staffOwn.cost, undefined);
  assert.equal(staffOwn.entry && 'costPence' in staffOwn.entry, false);
  assert.equal(staffOwn.visible?.privateCostVisible, false);
  assert.equal(visibleTimeEntry({ ...entry, costPence: 6000, rateVersion: 'r-2027', ratePence: 4000 }, staff).privateCostVisible, false);

  const otherStaff = confirmTime('entry-1', 90, 2, { entry: result.entry, rates, actor: { ...staff, uid: 'staff-2' } });
  assert.equal(otherStaff.ok, false);
  assert.equal(otherStaff.code, 'own_time_only');
});

test('F13 handles concurrent timers, midnight and long sessions, corrections and missing rates', () => {
  const running: TimeEntry = { id: 'run-1', memberId: 'staff-1', startedAt: '2027-05-04T08:00:00.000Z', state: 'running', minutes: null, version: 1 };
  const blocked = startTimer('staff-1', 'proj-1', 'task-1', { running: [running], actor: staff, now: '2027-05-04T09:00:00.000Z' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'stop_prior_required');
  assert.equal(blocked.priorTimer?.id, 'run-1');

  const fresh = startTimer('staff-1', 'proj-1', 'task-1', { actor: staff, now: '2027-05-04T09:00:00.000Z' });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.timer?.state, 'running');
  assert.equal(fresh.autoSubmitted, false);

  const longEntry: TimeEntry = {
    id: 'long', memberId: 'staff-1', startedAt: '2027-05-04T08:00:00.000Z',
    endedAt: '2027-05-04T23:30:00.000Z', version: 1, state: 'submitted'
  };
  const long = confirmTime('long', 900, 1, { entry: longEntry, rates, actor: owner });
  assert.equal(long.ok, true);
  assert.ok(long.flags?.includes('long_session'));
  assert.ok(long.flags?.includes('forgotten_timer_review'));

  const midnightEntry: TimeEntry = {
    id: 'midnight', memberId: 'staff-1', startedAt: '2027-01-04T23:30:00.000Z',
    endedAt: '2027-01-05T00:30:00.000Z', version: 1, state: 'submitted'
  };
  const midnight = confirmTime('midnight', 60, 1, { entry: midnightEntry, rates, actor: owner });
  assert.equal(midnight.ok, true);
  assert.ok(midnight.flags?.includes('crosses_midnight'));

  const original = confirmTime('entry-2', 90, 1, {
    entry: { id: 'entry-2', memberId: 'staff-1', startedAt: '2027-05-04T09:00:00.000Z', version: 1, state: 'submitted' },
    rates, actor: owner, now: '2027-05-04T10:30:00.000Z'
  });
  const correction = confirmTime('entry-2', 60, 2, {
    entry: original.entry, entries: [original.entry!], rates, actor: owner,
    correction: true, reason: 'Client call was not billable', now: '2027-05-05T09:00:00.000Z'
  });
  assert.equal(correction.ok, true);
  assert.equal(correction.cost?.costPence, 4000);
  assert.equal(correction.superseded?.state, 'superseded');
  assert.equal(correction.entry?.reversesId, 'entry-2');
  const noReason = confirmTime('entry-2', 60, 2, {
    entry: original.entry, entries: [original.entry!], rates, actor: owner, correction: true
  });
  assert.equal(noReason.ok, false);
  assert.equal(noReason.code, 'correction_reason_required');

  const missingRate = confirmTime('entry-3', 90, 1, {
    entry: { id: 'entry-3', memberId: 'staff-1', startedAt: '2027-05-04T09:00:00.000Z', version: 1, state: 'submitted' },
    rates: [], actor: owner
  });
  assert.equal(missingRate.ok, false);
  assert.equal(missingRate.code, 'missing_rate');
});

test('F13 weekly review never auto-confirms and effort plans flag missing and stale forecasts', () => {
  const entries: TimeEntry[] = [
    { id: 'e1', memberId: 'staff-1', startedAt: '2027-05-05T09:00:00.000Z', minutes: 90, version: 2, state: 'confirmed' },
    { id: 'running', memberId: 'staff-1', startedAt: '2027-05-06T09:00:00.000Z', minutes: null, version: 1, state: 'running' }
  ];
  const review = weeklyReview('staff-1', '2027-05-03', {
    entries, activities: [{ id: 'a1', taskId: 't1', projectId: 'p1', title: 'Joinery review', at: '2027-05-04T10:00:00.000Z' }],
    actor: staff
  });
  assert.equal(review.ok, true);
  assert.equal(review.entries.length, 1);
  assert.equal(review.totalMinutes, 90);
  assert.equal(review.requiresConfirmation, true);
  assert.equal(review.autoBilled, false);
  assert.equal(review.suggestedTasks.length, 1);
  assert.equal(review.suggestedTasks[0].autoConfirmed, false);

  const effort = remainingEffort('p1', '2027-05-20', {
    now: '2027-05-20T10:00:00.000Z',
    plans: [
      { projectId: 'p1', stage: 'Design', role: 'designer', remainingMinutes: 360, baseMinutes: 300, unapprovedMinutes: 60, asOf: '2027-05-18' },
      { projectId: 'p1', stage: 'Install', role: 'fit-out', remainingMinutes: null, asOf: '2027-05-18' },
      { projectId: 'p1', stage: 'Old', role: 'admin', remainingMinutes: 60, asOf: '2027-05-01' }
    ]
  });
  assert.equal(effort.ok, true);
  assert.equal(effort.totalBaseMinutes, 360);
  assert.equal(effort.stages.find((stage) => stage.stage === 'Design')?.baseMinutes, 300);
  assert.equal(effort.totalUnapprovedMinutes, 60);
  assert.equal(effort.complete, false);
  assert.equal(effort.stale, true);
  assert.ok(effort.unknownRoles.includes('Install:fit-out'));
  assert.ok(effort.unknownRoles.includes('Old:admin'));
});

test('F14 counts revision rounds by accepted revision, flags exhaustion and groups repeats', () => {
  const baseline: ScopeBaseline = {
    projectId: 'p1', version: 1, locked: true, quoteRef: 'Q-1',
    rooms: ['Kitchen'], deliverables: ['3D views'], revisionAllowance: 2,
    drawings: ['GA-01'], exclusions: ['Structural works']
  };
  const inScope = assessChange('email-1', 1, {
    baseline,
    request: { items: [{ kind: 'room', value: 'Kitchen' }, { kind: 'other', value: 'Clarify worktop edge' }] },
    rounds: [
      { revisionId: 'rev-1', accepted: true, kind: 'revision' },
      { revisionId: 'rev-1', accepted: true, kind: 'message' }
    ]
  });
  assert.equal(inScope.ok, true);
  assert.equal(inScope.signal?.disposition, 'in_scope');
  assert.equal(inScope.signal?.proposedDelta.revisionRoundsConsumed, 1);
  assert.equal(inScope.signal?.holdWork, false);

  const third = assessChange('email-2', 1, {
    baseline,
    request: { revisionId: 'rev-3', isRevision: true, items: [{ kind: 'revision', value: 'Third revision' }] },
    rounds: [{ revisionId: 'rev-1', accepted: true }, { revisionId: 'rev-2', accepted: true }],
    actor: owner
  });
  assert.equal(third.signal?.disposition, 'possible_extra');
  assert.equal(third.signal?.proposedDelta.revisionRoundsConsumed, 2);
  assert.equal(third.signal?.proposedDelta.revisionRoundsRequested, 1);
  assert.equal(third.signal?.proposedDelta.revisionAllowance, 2);
  assert.ok(third.signal?.clauseRefs.includes('baseline:revision-exhausted'));
  assert.equal(third.signal?.proposedDelta.affectedWork.includes('revisions'), true);
  assert.equal(third.signal?.proposedHold, true);
  assert.equal(third.signal?.requiresOwnerConfirmation, true);
  assert.equal(third.signal?.holdWork, false);
  const confirmed = assessChange('email-2', 1, {
    baseline,
    request: { revisionId: 'rev-3', isRevision: true },
    rounds: [{ revisionId: 'rev-1', accepted: true }, { revisionId: 'rev-2', accepted: true }],
    actor: owner, holdConfirmed: true
  });
  assert.equal(confirmed.signal?.holdWork, true);
  const staffHold = assessChange('email-2', 1, {
    baseline,
    request: { revisionId: 'rev-3', isRevision: true },
    rounds: [{ revisionId: 'rev-1', accepted: true }, { revisionId: 'rev-2', accepted: true }],
    actor: staff, holdConfirmed: true
  });
  assert.equal(staffHold.signal?.holdWork, false);

  const firstRepeat = assessChange('email-a', 1, {
    baseline, request: { items: [{ kind: 'deliverable', value: 'Window seat' }] }
  });
  const secondRepeat = assessChange('email-b', 1, {
    baseline, request: { items: [{ kind: 'deliverable', value: 'Window seat' }] },
    existing: [firstRepeat.signal!]
  });
  assert.equal(firstRepeat.signal?.disposition, 'possible_extra');
  assert.equal(secondRepeat.outcome, 'grouped');
  assert.equal(secondRepeat.signal?.sourceRef, 'email-a');
  assert.ok(secondRepeat.signal?.evidenceRefs.includes('email-b'));
  assert.equal(secondRepeat.signals.length, 1);
});

test('F14 marks studio-error corrections non-chargeable and applies only accepted addenda', () => {
  const baseline: ScopeBaseline = {
    projectId: 'p1', version: 1, locked: true, quoteRef: 'Q-1',
    rooms: ['Kitchen'], deliverables: ['3D views'], revisionAllowance: 1,
    addenda: [{ id: 'add-1', accepted: true, rooms: ['Utility'] }, { id: 'add-2', accepted: false, rooms: ['Lounge'] }]
  };
  const error = assessChange('email-err', 1, {
    baseline, request: { isStudioError: true, items: [{ kind: 'deliverable', value: 'Redraw sink elevation' }] }
  });
  assert.equal(error.signal?.disposition, 'non_chargeable');
  assert.equal(error.signal?.proposedHold, false);
  assert.equal(error.signal?.holdWork, false);

  const added = assessChange('email-add', 1, { baseline, request: { rooms: ['Utility'] } });
  assert.equal(added.signal?.disposition, 'in_scope');
  assert.ok(added.acceptedAddenda?.includes('add-1'));
  assert.ok(!added.acceptedAddenda?.includes('add-2'));

  const rejected = assessChange('email-lounge', 1, { baseline, request: { rooms: ['Lounge'] } });
  assert.equal(rejected.signal?.disposition, 'possible_extra');
  assert.deepEqual(rejected.signal?.proposedDelta.newRooms, ['Lounge']);

  const legacy = assessChange('email-legacy', 1, { baseline: { ...baseline, locked: false }, request: {} });
  assert.equal(legacy.ok, false);
  assert.equal(legacy.code, 'baseline_unconfirmed');
  const wrongVersion = assessChange('email-v2', 2, { baseline, request: {} });
  assert.equal(wrongVersion.ok, false);
  assert.equal(wrongVersion.code, 'baseline_mismatch');

  const locked = lockBaseline({ ...baseline, locked: false });
  assert.equal(locked.ok, true);
  if (locked.ok) assert.equal(locked.baseline.locked, true);
});

test('F15 reconciles £5,000 less costs to £1,550 and 31% and never double-counts a commitment', () => {
  const result = forecastMargin('p1', '2027-05-05', {
    fees: [{ id: 'fee-1', status: 'accepted', netPence: 500000 }],
    labour: [{ id: 'l1', confirmedPence: 180000 }],
    remainingPlans: [{ id: 'r1', role: 'designer', remainingMinutes: 2400, hourlyRatePence: 3000 }],
    expenses: [{ id: 'e1', amountPence: 45000, status: 'paid' }],
    floorBps: 3000
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.revenuePence, 500000);
  assert.equal(result.labourPence, 180000);
  assert.equal(result.remainingPence, 120000);
  assert.equal(result.otherPence, 45000);
  assert.equal(result.contributionPence, 155000);
  assert.equal(result.marginBps, 3100);
  assert.equal(result.state, 'ok');
  assert.equal(result.healthy, true);

  const commitment = forecastMargin('p1', '2027-05-05', {
    fees: [{ id: 'fee-1', status: 'accepted', netPence: 500000 }],
    labour: [{ id: 'l1', confirmedPence: 180000 }],
    remainingPlans: [{ id: 'r1', role: 'designer', remainingMinutes: 2400, hourlyRatePence: 3000 }],
    commitments: [{ id: 'c1', orderRef: 'PO-1', orderedPence: 45000, invoicedPence: 30000 }],
    expenses: [{ id: 'e1', amountPence: 30000, status: 'paid', commitmentId: 'c1' }]
  });
  assert.equal(commitment.ok, true);
  if (!commitment.ok) return;
  assert.equal(commitment.otherPence, 45000);
  assert.equal(commitment.contributionPence, 155000);

  const substituted = forecastMargin('p1', '2027-05-05', {
    fees: [{ id: 'fee-1', status: 'accepted', netPence: 500000 }],
    commitments: [{ id: 'c1', orderedPence: 45000, invoicedPence: 0, substituted: true }]
  });
  assert.equal(substituted.ok && substituted.otherPence, 0);
});

test('F15 excludes unaccepted work, reverses reductions once, separates pass-through and flags unknown', () => {
  const varied = forecastMargin('p1', '2027-05-05', {
    fees: [
      { id: 'fee-1', status: 'accepted', netPence: 500000 },
      { id: 'fee-2', status: 'unaccepted', netPence: 999900 },
      { id: 'fee-pass', status: 'accepted', netPence: 100000, passThrough: true }
    ],
    variations: [
      { id: 'v-reduce', status: 'approved', netPence: -5000 },
      { id: 'v-reverse', status: 'approved', netPence: 5000, reversesId: 'v-reduce' },
      { id: 'v-reverse', status: 'approved', netPence: 5000, reversesId: 'v-reduce' },
      { id: 'v-pending', status: 'pending', netPence: 25000 }
    ]
  });
  assert.equal(varied.ok, true);
  if (!varied.ok) return;
  assert.equal(varied.revenuePence, 500000);
  assert.equal(varied.passThrough.revenuePence, 100000);
  assert.equal(varied.contributionPence, 500000);

  const unknown = forecastMargin('p1', '2027-05-05', {
    fees: [{ id: 'fee-1', status: 'accepted', netPence: 500000 }],
    remainingPlans: [{ id: 'r-missing', role: 'unknown-role', remainingMinutes: 120 }],
    rates: []
  });
  assert.equal(unknown.ok, true);
  if (!unknown.ok) return;
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.marginBps, null);
  assert.equal(unknown.healthy, false);
  assert.ok(unknown.missingRefs.some((ref) => ref.startsWith('rate:')));

  const alert = forecastMargin('p1', '2027-05-05', {
    fees: [{ id: 'fee-1', status: 'accepted', netPence: 500000 }],
    labour: [{ id: 'l1', confirmedPence: 180000 }],
    remainingPlans: [{ id: 'r1', role: 'designer', remainingMinutes: 2400, hourlyRatePence: 3000 }],
    expenses: [{ id: 'e1', amountPence: 45000, status: 'paid' }],
    floorBps: 3500, previousMarginBps: 3800,
    pendingChanges: [{ id: 'p1', costPence: 5000 }]
  });
  assert.equal(alert.ok, true);
  if (!alert.ok) return;
  assert.equal(alert.state, 'alert');
  assert.equal(alert.alert.active, true);
  assert.equal(alert.downside.contributionPence, 150000);
  const recovered = forecastMargin('p1', '2027-05-05', {
    fees: [{ id: 'fee-1', status: 'accepted', netPence: 500000 }],
    labour: [{ id: 'l1', confirmedPence: 180000 }],
    remainingPlans: [{ id: 'r1', role: 'designer', remainingMinutes: 2400, hourlyRatePence: 3000 }],
    expenses: [{ id: 'e1', amountPence: 45000, status: 'paid' }],
    floorBps: 3000, previousAlert: { active: true, key: 'old' }
  });
  assert.equal(recovered.ok && recovered.alert.cleared, true);
});

function variationContext(overrides: Partial<VariationContext> = {}): VariationContext {
  return {
    variation: {
      id: 'v1', projectId: 'p1', status: 'requested', reviewId: 'rv1', quoteId: 'q1', quoteVersion: 3,
      baselineVersion: 1, termsHash: 'terms-a', priceDeltaPence: 12000, costDeltaPence: 5000,
      minutesDelta: 120, programmeDays: 2, blocksInstallation: true, affectedWork: ['joinery']
    },
    review: {
      id: 'rv1', projectId: 'p1', variationId: 'v1', currentRevision: 2, quoteId: 'q1',
      quoteVersion: 3, termsHash: 'terms-a', expiresAt: '2027-05-10T12:00:00.000Z', status: 'open'
    },
    quote: { id: 'q1', projectId: 'p1', version: 3, termsHash: 'terms-a' },
    receipt: {
      id: 'r1', reviewId: 'rv1', variationId: 'v1', projectId: 'p1', revision: 2, outcome: 'accepted',
      acceptedBy: 'client', evidenceRef: 'client-receipt-1', decidedAt: '2027-05-01T10:00:00.000Z',
      termsHash: 'terms-a', quoteId: 'q1', quoteVersion: 3
    },
    now: '2027-05-01T11:00:00.000Z',
    ...overrides
  };
}

test('F16 applies an evidenced variation once, replays safely and rejects stale or foreign links', () => {
  const applied = applyVariation('v1', 2, 'r1', variationContext());
  assert.equal(applied.ok, true);
  if (!applied.ok) return;
  assert.equal(applied.outcome, 'applied');
  assert.equal(applied.impact?.priceDeltaPence, 12000);
  assert.equal(applied.impact?.reviewRevision, 2);
  assert.equal(applied.impact?.appliedAt, '2027-05-01T11:00:00.000Z');
  assert.equal(applied.billingSuggestion?.amountPence, 12000);
  assert.equal(applied.billingSuggestion?.posted, false);
  assert.equal(applied.notifyOwner, true);
  assert.equal(canUnlockWork(applied), true);

  const replay = applyVariation('v1', 2, 'r1', variationContext({
    applied: [{ variationId: 'v1', reviewRevision: 2, receiptId: 'r1', impactId: applied.impact!.id, appliedAt: applied.impact!.appliedAt }]
  }));
  assert.equal(replay.ok, true);
  if (!replay.ok) return;
  assert.equal(replay.outcome, 'replayed');
  assert.equal(replay.impact?.id, applied.impact?.id);

  const differentRevision = applyVariation('v1', 2, 'r1', variationContext({
    applied: [{ variationId: 'v1', reviewRevision: 1, receiptId: 'r0', impactId: 'old', appliedAt: '2027-04-01T10:00:00.000Z' }]
  }));
  assert.equal(differentRevision.ok, false);
  assert.equal(differentRevision.code, 'already_applied_other_revision');

  const stale = applyVariation('v1', 1, 'r1', variationContext());
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale_review_revision');
  assert.equal(stale.hold?.requiresNewReview, true);

  const foreign = applyVariation('v1', 2, 'r1', variationContext({
    quote: { id: 'q1', projectId: 'p2', version: 3, termsHash: 'terms-a' }
  }));
  assert.equal(foreign.ok, false);
  assert.equal(foreign.code, 'project_mismatch');

  const changed = applyVariation('v1', 2, 'r1', variationContext({
    receipt: { ...variationContext().receipt!, termsHash: 'terms-old' }
  }));
  assert.equal(changed.ok, false);
  assert.equal(changed.code, 'terms_changed');

  const expired = applyVariation('v1', 2, 'r1', variationContext({ now: '2027-05-11T10:00:00.000Z' }));
  assert.equal(expired.ok, false);
  assert.equal(expired.code, 'review_expired');
  assert.equal(expired.hold?.requiresNewReview, true);
});

test('F16 requires a dated receipt for no-charge work and handles declines and email-only notices', () => {
  const noCharge = variationContext({ variation: { ...variationContext().variation!, noCharge: true, priceDeltaPence: 9999 } });
  noCharge.receipt = null;
  const missing = applyVariation('v1', 2, 'r-missing', noCharge);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'receipt_missing');

  const noChargeReceipt = { ...variationContext().receipt!, id: 'r-nocharge' };
  const approved = applyVariation('v1', 2, 'r-nocharge', { ...noCharge, receipt: noChargeReceipt });
  assert.equal(approved.ok, true);
  if (!approved.ok) return;
  assert.equal(approved.impact?.noCharge, true);
  assert.equal(approved.impact?.priceDeltaPence, 0);
  assert.equal(approved.billingSuggestion, null);
  assert.equal(approved.impact?.acceptedReceipt, 'r-nocharge');

  const declined = applyVariation('v1', 2, 'r1', variationContext({
    receipt: { ...variationContext().receipt!, outcome: 'declined' }
  }));
  assert.equal(declined.ok, true);
  if (!declined.ok) return;
  assert.equal(declined.outcome, 'declined');
  assert.equal(declined.cancelledExtras, true);
  assert.equal(declined.originalAgreementRetained, true);
  assert.equal(declined.releaseAffectedWork, false);
  assert.equal(declined.notifyOwner, true);

  const emailOnly = applyVariation('v1', 2, 'r1', variationContext({
    receipt: { ...variationContext().receipt!, acceptedBy: 'email', channel: 'email' }
  }));
  assert.equal(emailOnly.ok, false);
  assert.equal(emailOnly.code, 'client_decision_required');

  const alreadyDeclined = applyVariation('v1', 2, 'r1', variationContext({
    variation: { ...variationContext().variation!, status: 'declined' }
  }));
  assert.equal(alreadyDeclined.ok, false);
  assert.equal(alreadyDeclined.code, 'variation_declined');
});

function baseOffer(overrides: Partial<SupplierOffer> = {}): SupplierOffer {
  return {
    id: 'offer-a', projectId: 'p1', supplierRef: 'sup-a', supplierName: 'Supplier A',
    documentHash: 'hash-a', revision: 1, currency: 'GBP', verified: true, verifiedBy: 'staff-1',
    verifiedAt: '2027-05-01T10:00:00.000Z', deliveryPence: 0, deliveryBasis: 'equal',
    leadDays: 5, calendarBasis: 'calendar',
    lines: [{
      requirementId: 'req-1', sku: 'SKU-A', description: 'Oak table', finish: 'Oak',
      quantity: 1, unit: 'unit', unitPricePence: 10000, discountBps: 0,
      vatBps: 2000, vatKnown: true, vatIncluded: false, leadDays: 5, calendarBasis: 'calendar',
      evidence: 'page 1'
    }],
    ...overrides
  };
}

test('F17 compares VAT-inclusive and exclusive offers equally and normalises packs to units', () => {
  const requirement = { id: 'req-1', projectId: 'p1', quantity: 1, finish: 'Oak', requiredBy: '2027-06-01' };
  const inclusive = baseOffer({
    id: 'offer-inclusive', supplierRef: 'sup-a', documentHash: 'h-inc', deliveryPence: 0,
    lines: [{ ...baseOffer().lines[0], unitPricePence: 12000, vatBps: 2000, vatIncluded: true }]
  });
  const exclusive = baseOffer({
    id: 'offer-exclusive', supplierRef: 'sup-b', documentHash: 'h-exc', deliveryPence: 0,
    lines: [{ ...baseOffer().lines[0], unitPricePence: 10000, vatBps: 2000, vatIncluded: false }]
  });
  const result = compareOffers('req-1', ['offer-inclusive', 'offer-exclusive'], {
    asOf: '2027-05-01', requirement, offers: [inclusive, exclusive]
  });
  assert.equal(result.ok, true);
  assert.equal(result.eligibleCount, 2);
  const inc = result.comparison.find((row) => row.offerId === 'offer-inclusive')!;
  const exc = result.comparison.find((row) => row.offerId === 'offer-exclusive')!;
  assert.equal(inc.netPence, 10000);
  assert.equal(inc.vatPence, 2000);
  assert.equal(inc.totalGrossPence, 12000);
  assert.equal(exc.totalGrossPence, 12000);
  assert.equal(inc.isCheapest, true);
  assert.equal(exc.isCheapest, true);
  assert.deepEqual([...result.cheapestOfferIds].sort(), ['offer-exclusive', 'offer-inclusive']);

  const rack = { id: 'req-pack', projectId: 'p1', quantity: 10 };
  const pack = baseOffer({
    id: 'offer-pack', documentHash: 'h-pack', deliveryPence: 0,
    lines: [{ ...baseOffer().lines[0], requirementId: 'req-pack', quantity: 1, unit: 'pack', packSize: 10, unitPricePence: 10000, vatBps: 0 }]
  });
  const units = baseOffer({
    id: 'offer-units', documentHash: 'h-unit', deliveryPence: 0,
    lines: [{ ...baseOffer().lines[0], requirementId: 'req-pack', quantity: 10, unit: 'unit', unitPricePence: 1000, vatBps: 0 }]
  });
  const packs = compareOffers('req-pack', ['offer-pack', 'offer-units'], {
    asOf: '2027-05-01', requirement: rack, offers: [pack, units]
  });
  assert.equal(packs.eligibleCount, 2);
  assert.equal(packs.comparison.every((row) => row.totalGrossPence === 10000), true);
});

test('F17 excludes incomplete, unverified and expired offers from cheapest and reconciles shared delivery', () => {
  const requirement = { id: 'req-1', projectId: 'p1', quantity: 1 };
  const missingDelivery = baseOffer({
    id: 'offer-missing', supplierRef: 'sup-cheap', documentHash: 'h-missing', deliveryPence: null,
    lines: [{ ...baseOffer().lines[0], unitPricePence: 100 }]
  });
  const complete = baseOffer({ id: 'offer-complete', supplierRef: 'sup-good', documentHash: 'h-good', deliveryPence: 0 });
  const unknownVat = baseOffer({
    id: 'offer-vat', supplierRef: 'sup-vat', documentHash: 'h-vat', deliveryPence: 0,
    lines: [{ ...baseOffer().lines[0], unitPricePence: 200, vatBps: null, vatKnown: false }]
  });
  const unverified = baseOffer({ id: 'offer-unverified', supplierRef: 'sup-unverified', documentHash: 'h-unverified', verified: false });
  const expired = baseOffer({ id: 'offer-expired', supplierRef: 'sup-expired', documentHash: 'h-expired', expiresOn: '2027-04-01' });
  const result = compareOffers('req-1', ['offer-missing', 'offer-complete', 'offer-vat', 'offer-unverified', 'offer-expired', 'offer-complete'], {
    asOf: '2027-05-01', requirement,
    offers: [missingDelivery, complete, unknownVat, unverified, expired]
  });
  assert.equal(result.ok, true);
  assert.equal(result.eligibleCount, 1);
  assert.equal(result.cheapestOfferIds[0], 'offer-complete');
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.expiredCount, 1);
  for (const id of ['offer-missing', 'offer-vat', 'offer-unverified']) {
    const row = result.comparison.find((item) => item.offerId === id)!;
    assert.equal(row.status, 'incomplete', id);
    assert.equal(row.isCheapest, false, id);
  }
  assert.equal(result.comparison.find((item) => item.offerId === 'offer-missing')?.gaps.some((gap) => gap.code === 'missing_delivery'), true);
  assert.equal(result.comparison.find((item) => item.offerId === 'offer-vat')?.gaps.some((gap) => gap.code === 'unknown_vat'), true);
  assert.equal(result.comparison.find((item) => item.offerId === 'offer-expired')?.status, 'expired');

  const onlyIncomplete = compareOffers('req-1', ['offer-missing'], {
    asOf: '2027-05-01', requirement, offers: [missingDelivery]
  });
  assert.equal(onlyIncomplete.cheapest, null);

  const shared = baseOffer({
    id: 'offer-shared', supplierRef: 'sup-shared', documentHash: 'h-shared', deliveryPence: 1000, deliveryBasis: 'quantity',
    lines: [
      { ...baseOffer().lines[0], requirementId: 'req-1', quantity: 1, unitPricePence: 10000, vatBps: 0 },
      { ...baseOffer().lines[0], id: 'line-2', requirementId: 'req-2', quantity: 2, unitPricePence: 10000, vatBps: 0 }
    ]
  });
  const first = compareOffers('req-1', ['offer-shared'], { asOf: '2027-05-01', requirement: { id: 'req-1', projectId: 'p1', quantity: 1 }, offers: [shared] });
  const second = compareOffers('req-2', ['offer-shared'], { asOf: '2027-05-01', requirement: { id: 'req-2', projectId: 'p1', quantity: 2 }, offers: [shared] });
  assert.equal(first.comparison[0].allocatedDeliveryPence, 333);
  assert.equal(second.comparison[0].allocatedDeliveryPence, 667);
  assert.equal(first.comparison[0].allocatedDeliveryPence + second.comparison[0].allocatedDeliveryPence, 1000);

  const foreign = baseOffer({ id: 'offer-foreign', projectId: 'p2', documentHash: 'h-foreign' });
  const mismatch = compareOffers('req-1', ['offer-foreign'], { asOf: '2027-05-01', requirement, offers: [foreign] });
  assert.equal(mismatch.comparison[0].gaps.some((gap) => gap.code === 'project_mismatch'), true);

  const usd = baseOffer({
    id: 'offer-usd', currency: 'USD', documentHash: 'h-usd',
    lines: [{ ...baseOffer().lines[0], currency: 'USD', unitPricePence: 10000 }]
  });
  const manual = compareOffers('req-1', ['offer-usd'], { asOf: '2027-05-01', requirement, offers: [usd] });
  assert.equal(manual.comparison[0].status, 'incomplete');
  assert.equal(manual.comparison[0].gaps.some((gap) => gap.code === 'unsupported_currency'), true);
  const converted = compareOffers('req-1', ['offer-usd'], {
    asOf: '2027-05-01', requirement,
    offers: [{ ...usd, exchangeRateBps: 8500, exchangeRateDate: '2027-05-01' }]
  });
  assert.equal(converted.comparison[0].status, 'eligible');
  assert.equal(converted.comparison[0].manualConversion?.rateBps, 8500);
  assert.equal(converted.comparison[0].totalNetPence, 8500);

  const selection = selectOffer('req-1', 'offer-complete', { asOf: '2027-05-01', requirement, offers: [complete], termsChanged: true });
  assert.equal(selection.ok, true);
  if (selection.ok) {
    assert.equal(selection.placesOrder, false);
    assert.equal(selection.requiresApproval, true);
    assert.equal(selection.freshApprovalRequired, true);
  }
  const refused = selectOffer('req-1', 'offer-missing', { asOf: '2027-05-01', requirement, offers: [missingDelivery] });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.code, 'offer_incomplete');
});

function weekdayRules(memberId = 'm1', reserveBps = 1000): CapacityRule[] {
  return [1, 2, 3, 4, 5].map((weekday) => ({
    memberId, weekday, minutes: 480, startMinute: 540, endMinute: 1020,
    reserveBps, skills: ['design'], effectiveFrom: '2027-01-01', effectiveTo: '2027-12-31'
  }));
}

test('F18 computes 40 hours less blocked, reserve and committed as four free hours with unioned overlaps', () => {
  const blocks: CapacityBlock[] = [
    { origin: 'leave', memberId: 'm1', startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T13:00:00Z' },
    { origin: 'meeting', memberId: 'm1', startsAt: '2027-01-05T09:00:00Z', endsAt: '2027-01-05T11:00:00Z' },
    { origin: 'leave', memberId: 'm1', startsAt: '2027-01-05T10:00:00Z', endsAt: '2027-01-05T13:00:00Z' }
  ];
  const allocations = [
    { id: 'c1', memberId: 'm1', day: '2027-01-04', minutes: 192, state: 'confirmed' as const },
    { id: 'c2', memberId: 'm1', day: '2027-01-05', minutes: 192, state: 'confirmed' as const },
    { id: 'c3', memberId: 'm1', day: '2027-01-06', minutes: 432, state: 'confirmed' as const },
    { id: 'c4', memberId: 'm1', day: '2027-01-07', minutes: 432, state: 'confirmed' as const },
    { id: 'c5', memberId: 'm1', day: '2027-01-08', minutes: 192, state: 'confirmed' as const }
  ];
  const result = planCapacity('2027-01-04', [], 'confirmed', {
    rules: weekdayRules(), blocks, allocations, now: '2027-01-04T08:35:00.000Z',
    calendarFreshness: { checkedAt: '2027-01-04T08:30:00.000Z', maxAgeMinutes: 60 }
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.provisional, false);
  const firstWeek = result.slots.filter((slot) => slot.day >= '2027-01-04' && slot.day <= '2027-01-10');
  assert.equal(firstWeek.reduce((sum, slot) => sum + slot.workingMinutes, 0), 2400);
  assert.equal(firstWeek.reduce((sum, slot) => sum + slot.blockedMinutes, 0), 480);
  assert.equal(firstWeek.reduce((sum, slot) => sum + slot.reservedMinutes, 0), 240);
  assert.equal(firstWeek.reduce((sum, slot) => sum + slot.committedMinutes, 0), 1440);
  assert.equal(firstWeek.reduce((sum, slot) => sum + slot.freeMinutes, 0), 240);
  assert.equal(result.totals.workingMinutes, 31200);
  assert.equal(result.totals.blockedMinutes, 480);
  assert.equal(result.totals.reservedMinutes, 3120);
  assert.equal(result.totals.committedMinutes, 1440);
  assert.equal(result.totals.freeMinutes, 26160);
  assert.equal(result.overloads.length, 0);
  assert.equal(result.slots.find((slot) => slot.day === '2027-01-04')?.startsAt, '2027-01-04T09:00:00.000Z');
  assert.equal(result.slots.find((slot) => slot.day === '2027-01-04')?.blockedMinutes, 240);
});

test('F18 flags stale calendars, competing and expired holds, dependencies, delays and the horizon', () => {
  const stale = planCapacity('2027-01-04', [], 'confirmed', { rules: weekdayRules('m1', 0) });
  assert.equal(stale.ok, true);
  if (stale.ok) {
    assert.equal(stale.provisional, true);
    assert.equal(stale.staleCalendar, true);
  }
  const fresh = planCapacity('2027-01-04', [], 'confirmed', {
    rules: weekdayRules('m1', 0), now: '2027-01-04T08:35:00.000Z',
    calendarFreshness: { checkedAt: '2027-01-04T08:30:00.000Z' }
  });
  assert.equal(fresh.ok && fresh.provisional, false);

  const holds = [
    { id: 'h1', memberId: 'm1', day: '2027-01-04', startsAt: '2027-01-04T09:00:00.000Z', minutes: 300, state: 'tentative' as const, effortRef: 'e1', expiresAt: '2027-01-04T12:00:00.000Z' },
    { id: 'h2', memberId: 'm1', day: '2027-01-04', startsAt: '2027-01-04T09:00:00.000Z', minutes: 300, state: 'tentative' as const, effortRef: 'e2', expiresAt: '2027-01-04T12:00:00.000Z' }
  ];
  const whatIf = planCapacity('2027-01-04', [], { id: 'what-if', includeTentative: true }, {
    rules: weekdayRules('m1', 0), allocations: holds, now: '2027-01-04T08:00:00.000Z',
    calendarFreshness: { checkedAt: '2027-01-04T08:00:00.000Z' }
  });
  assert.equal(whatIf.ok, true);
  if (whatIf.ok) {
    assert.equal(whatIf.competingHolds.length, 1);
    assert.equal(whatIf.competingHolds[0].effortRefs.length, 2);
    assert.ok(whatIf.overloads.some((item) => item.reason === 'tentative_hold_exceeds_capacity'));
    assert.equal(whatIf.totals.committedMinutes, 600);
  }
  const confirmedOnly = planCapacity('2027-01-04', [], 'confirmed', {
    rules: weekdayRules('m1', 0), allocations: holds, now: '2027-01-04T08:00:00.000Z',
    calendarFreshness: { checkedAt: '2027-01-04T08:00:00.000Z' }
  });
  assert.equal(confirmedOnly.ok && confirmedOnly.overloads.length, 0);
  assert.equal(confirmedOnly.ok && confirmedOnly.totals.committedMinutes, 0);

  const expired = planCapacity('2027-01-04', [], { id: 'what-if', includeTentative: true }, {
    rules: weekdayRules('m1', 0),
    allocations: [{ ...holds[0], expiresAt: '2027-01-04T07:00:00.000Z' }],
    now: '2027-01-04T08:00:00.000Z', calendarFreshness: { checkedAt: '2027-01-04T08:00:00.000Z' }
  });
  assert.equal(expired.ok, true);
  if (expired.ok) {
    assert.deepEqual(expired.expiredHolds, ['h1']);
    assert.equal(expired.totals.committedMinutes, 0);
  }

  const delayed = planCapacity('2027-01-04', [
    { ref: 'install', projectId: 'p1', stage: 'Install', skill: 'design', minutes: 240, earliestMaterialDate: '2027-01-14', dueDate: '2027-01-20' }
  ], 'confirmed', {
    rules: weekdayRules('m1', 0), now: '2027-01-04T08:00:00.000Z',
    calendarFreshness: { checkedAt: '2027-01-04T08:00:00.000Z' }
  });
  assert.equal(delayed.ok, true);
  if (delayed.ok) {
    assert.equal(delayed.allocations.length, 1);
    assert.ok(delayed.allocations[0].day! >= '2027-01-14');
  }

  const dependent = planCapacity('2027-01-04', [
    { ref: 'design', projectId: 'p1', stage: 'Design', skill: 'design', minutes: 480, dueDate: '2027-01-04' },
    { ref: 'install', projectId: 'p1', stage: 'Install', skill: 'design', minutes: 120, dependencies: ['design'], dueDate: '2027-01-08' }
  ], 'confirmed', {
    rules: weekdayRules('m1', 0), now: '2027-01-04T08:00:00.000Z',
    calendarFreshness: { checkedAt: '2027-01-04T08:00:00.000Z' }
  });
  assert.equal(dependent.ok, true);
  if (dependent.ok) {
    const design = dependent.allocations.filter((item) => item.effortRef === 'design');
    const install = dependent.allocations.filter((item) => item.effortRef === 'install');
    assert.ok(design.length && install.length);
    assert.ok(install[0].day! > design[design.length - 1].day!);
  }

  const horizon = planCapacity('2027-01-04', [
    { ref: 'huge', projectId: 'p1', stage: 'Install', skill: 'design', minutes: 100000 }
  ], 'confirmed', {
    rules: weekdayRules('m1', 0), now: '2027-01-04T08:00:00.000Z', requestedMinutes: 999999,
    calendarFreshness: { checkedAt: '2027-01-04T08:00:00.000Z' }
  });
  assert.equal(horizon.ok, true);
  if (horizon.ok) {
    assert.equal(horizon.weeks, 13);
    assert.equal(horizon.unfinished.length, 1);
    assert.equal(horizon.unfinished[0].reason, 'beyond_horizon');
    assert.equal(horizon.feasibleStart, null);
  }

  const summer = planCapacity('2027-04-05', [], 'confirmed', {
    rules: [{ memberId: 'm1', weekday: 1, minutes: 480, startMinute: 540, endMinute: 1020, reserveBps: 0, effectiveFrom: '2027-01-01', effectiveTo: '2027-12-31' }],
    now: '2027-04-05T07:00:00.000Z', calendarFreshness: { checkedAt: '2027-04-05T07:00:00.000Z' }
  });
  assert.equal(summer.ok, true);
  if (summer.ok) {
    assert.equal(summer.slots[0].startsAt, '2027-04-05T08:00:00.000Z');
  }
});

function supplyItem(overrides: Partial<SupplyItem> = {}): SupplyItem {
  return {
    id: 'item-1', projectId: 'p1', termsRevision: 2, title: 'Oak table', room: 'Kitchen',
    stage: 'Installation', status: 'approved', supplierName: 'Acme', supplierEmail: 'sales@acme.test',
    neededOn: '2027-05-20', installationOn: '2027-05-20', leadDays: 10, leadBasis: 'calendar',
    transitDays: 2, bufferDays: 1, pricePence: 5000, quantity: 1, quoteApproved: true,
    quoteResponseDeadline: '2027-04-20', supplierReplyAt: '2027-04-18T10:00:00.000Z',
    ...overrides
  };
}

test('F19 warns once for late delivery and deduplicates repeated worker runs', () => {
  const first = assessSupply('item-1', 2, '2027-05-01', {
    item: supplyItem({ expectedOn: '2027-05-24' }), now: '2027-05-01T09:00:00.000Z'
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.cutoff, '2027-05-07');
  assert.equal(first.risks.filter((risk) => risk.riskKind === 'arrival_late').length, 1);
  assert.ok(first.risks.some((risk) => risk.riskKind === 'order_cutoff'));
  assert.equal(first.chaser.suppressed, false);
  assert.ok(first.chaser.body?.includes('Oak table'));
  assert.ok(first.chaser.body?.includes('expected date'));
  assert.equal(first.chaser.requiresOwnerApproval, true);
  assert.equal(first.costExposurePence, 5000);
  assert.ok(first.affectedWork.rooms.includes('Kitchen'));

  const existing: ProcurementWatchRow[] = first.risks.map((risk) => ({
    id: risk.id, itemId: risk.itemId, termsRevision: risk.termsRevision, riskKind: risk.riskKind,
    triggerOn: risk.triggerOn, evidenceRef: risk.evidenceRef, state: 'open'
  }));
  const second = assessSupply('item-1', 2, '2027-05-01', {
    item: supplyItem({ expectedOn: '2027-05-24' }), existing, now: '2027-05-01T09:05:00.000Z'
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.replayed, true);
  assert.equal(second.newRisks.length, 0);
  assert.equal(second.events.length, 0);
  assert.deepEqual(second.risks.map((risk) => risk.id).sort(), existing.map((risk) => risk.id).sort());
});

test('F19 handles cancellation, partial delivery, substitution, unknown terms and chaser suppression', () => {
  const active = assessSupply('item-1', 2, '2027-05-01', { item: supplyItem({ expectedOn: '2027-05-24' }) });
  assert.equal(active.ok, true);
  if (!active.ok) return;
  const existing: ProcurementWatchRow[] = active.risks.map((risk) => ({
    id: risk.id, itemId: risk.itemId, termsRevision: risk.termsRevision, riskKind: risk.riskKind, state: 'open'
  }));

  const cancelled = assessSupply('item-1', 2, '2027-05-02', {
    item: supplyItem({ status: 'cancelled', cancelledAt: '2027-05-02T08:00:00.000Z' }), existing
  });
  assert.equal(cancelled.ok, true);
  if (cancelled.ok) {
    assert.equal(cancelled.risks.length, 0);
    assert.equal(cancelled.resolved.length, existing.length);
    assert.ok(cancelled.events.every((event) => event.kind === 'supply.resolved'));
    assert.equal(cancelled.costExposurePence, 0);
    assert.equal(cancelled.chaser.suppressed, true);
    assert.equal(cancelled.chaser.reason, 'item_closed');
  }

  const partial = assessSupply('item-1', 2, '2027-05-02', {
    item: supplyItem({ status: 'ordered', orderRef: 'PO-1', orderedOn: '2027-05-01', quantityOrdered: 2, deliveredQuantity: 1, expectedOn: '2027-05-24' })
  });
  assert.equal(partial.ok, true);
  if (partial.ok) {
    assert.equal(partial.remainingQuantity, 1);
    assert.equal(partial.costExposurePence, 5000);
    assert.equal(partial.status, 'partially_delivered');
  }
  const full = assessSupply('item-1', 2, '2027-05-26', {
    item: supplyItem({ status: 'delivered', quantityOrdered: 2, deliveredQuantity: 2, deliveredOn: '2027-05-25' }), existing
  });
  assert.equal(full.ok, true);
  if (full.ok) {
    assert.equal(full.costExposurePence, 0);
    assert.equal(full.risks.length, 0);
    assert.equal(full.resolved.length, existing.length);
  }

  const substituted = assessSupply('item-1', 2, '2027-05-02', {
    item: supplyItem({ expectedOn: '2027-05-24' }), existing,
    substitutions: [{ originalItem: 'item-1', replacementItem: 'item-2', replacementTermsRevision: 1, approved: true }]
  });
  assert.equal(substituted.ok, true);
  if (substituted.ok) {
    assert.equal(substituted.costExposurePence, 0);
    assert.equal(substituted.risks.length, 0);
    assert.equal(substituted.substitution?.newTermsRevision, 3);
    assert.equal(substituted.substitution?.requiresComparison, true);
    assert.equal(substituted.resolved.length, existing.length);
  }

  const unknownLead = assessSupply('item-1', 2, '2027-05-01', { item: supplyItem({ leadDays: null, expectedOn: null }) });
  assert.equal(unknownLead.ok, true);
  if (unknownLead.ok) assert.ok(unknownLead.risks.some((risk) => risk.riskKind === 'unknown_lead'));

  const missingQuote = assessSupply('item-1', 2, '2027-05-01', {
    item: supplyItem({ pricePence: null, quoteApproved: false, supplierReplyAt: null })
  });
  assert.equal(missingQuote.ok, true);
  if (missingQuote.ok) assert.ok(missingQuote.risks.some((risk) => risk.riskKind === 'missing_quote'));

  const dispatch = assessSupply('item-1', 2, '2027-05-12', {
    item: supplyItem({ status: 'ordered', orderRef: 'PO-1', orderedOn: '2027-05-01', neededOn: '2027-06-01', installationOn: '2027-05-20', expectedOn: null, deliveryConfirmed: false })
  });
  assert.equal(dispatch.ok, true);
  if (dispatch.ok) assert.ok(dispatch.risks.some((risk) => risk.riskKind === 'dispatch_unconfirmed'));

  const reply = assessSupply('item-1', 2, '2027-05-01', {
    item: supplyItem({ expectedOn: '2027-05-24' }),
    messages: [
      { kind: 'chaser', sentAt: '2027-04-29T10:00:00.000Z' },
      { kind: 'reply', sentAt: '2027-04-30T10:00:00.000Z' }
    ]
  });
  assert.equal(reply.ok, true);
  if (reply.ok) {
    assert.equal(reply.chaser.suppressed, true);
    assert.equal(reply.chaser.reason, 'newer_reply');
    assert.equal(reply.chaser.body, null);
  }
  const pending = assessSupply('item-1', 2, '2027-05-01', {
    item: supplyItem({ expectedOn: '2027-05-24', pendingChaserAt: '2027-05-01T08:00:00.000Z' })
  });
  assert.equal(pending.ok, true);
  if (pending.ok) assert.equal(pending.chaser.reason, 'pending_message_exists');

  const staleTerms = assessSupply('item-1', 1, '2027-05-01', { item: supplyItem() });
  assert.equal(staleTerms.ok, false);
  assert.equal(staleTerms.code, 'stale_terms_revision');

  const ranked = assessSupply('item-1', 2, '2027-05-01', {
    item: supplyItem({ expectedOn: '2027-05-24' }),
    alternatives: [
      { itemId: 'alt-low', supplier: 'B', specificationMatch: 0.4, arrivalOn: '2027-05-15', pricePence: 4000, verified: true },
      { itemId: 'alt-high', supplier: 'A', specificationMatch: 0.95, arrivalOn: '2027-05-18', pricePence: 5000, verified: true },
      { itemId: 'alt-unverified', supplier: 'C', specificationMatch: 1, arrivalOn: '2027-05-10', pricePence: 100, verified: false }
    ]
  });
  assert.equal(ranked.ok, true);
  if (ranked.ok) {
    assert.deepEqual(ranked.alternatives.map((item) => item.itemId), ['alt-high', 'alt-low']);
  }
});

const project = {
  id: 'p1', title: 'Garden Room', clientId: 'c1', clientName: 'Alex Sample',
  nextStep: 'Review joinery drawings', nextAppointmentOn: '2027-01-20'
};
const audience: UpdateAudienceMember[] = [
  { id: 'u1', projectId: 'p1', name: 'Alex Sample', email: 'alex@example.com', active: true, portalAccess: true },
  { id: 'u2', projectId: 'p1', name: 'Sam Sample', email: 'sam@example.com', active: true, portalAccess: false },
  { id: 'u3', projectId: 'p2', name: 'Other Project', email: 'other@example.com', active: true, portalAccess: true },
  { id: 'u4', projectId: 'p1', name: 'Revoked', email: 'gone@example.com', active: true, revokedAt: '2027-01-10T00:00:00.000Z', portalAccess: true }
];
const safeChanges: UpdateChange[] = [
  { id: 'm1', kind: 'milestone', title: 'Joinery approved', text: 'Client approved oak joinery', occurredOn: '2027-01-09', verified: true },
  { id: 'del', kind: 'delivery', title: 'Delivery confirmed', text: 'Arriving 18 Jan', occurredOn: '2027-01-10', verified: true, confirmed: true },
  { id: 'dec', kind: 'decision', title: 'Sockets moved', text: 'Client chose extra socket', occurredOn: '2027-01-08', verified: true },
  { id: 'bud', kind: 'budget', title: 'Budget change', text: 'Approved extra £400', occurredOn: '2027-01-09', verified: true, approved: true },
  { id: 'appt', kind: 'appointment', title: 'Site visit', text: '20 Jan at 10:00', occurredOn: '2027-01-11', verified: true, confirmed: true },
  { id: 'cw', kind: 'current_work', title: 'Joinery in production', text: 'Benches are being finished', occurredOn: '2027-01-10', verified: true },
  { id: 'pm', kind: 'private_margin', title: 'MARGIN-SECRET', text: 'MARGIN-SECRET', occurredOn: '2027-01-09', verified: true },
  { id: 'sn', kind: 'supplier_negotiation', title: 'SECRET-SUPPLIER', text: 'SECRET-SUPPLIER', occurredOn: '2027-01-09', verified: true },
  { id: 'in', kind: 'internal_note', title: 'INTERNAL-ONLY', text: 'INTERNAL-ONLY', occurredOn: '2027-01-09', verified: true },
  { id: 'dr', kind: 'draft', title: 'DRAFT-TEXT', text: 'DRAFT-TEXT', occurredOn: '2027-01-09', verified: true },
  { id: 'prov', kind: 'provisional_date', title: 'PROVISIONAL', text: 'PROVISIONAL', occurredOn: '2027-01-09', verified: true, provisional: true },
  { id: 'oc', kind: 'milestone', title: 'OTHER-CLIENT', text: 'OTHER-CLIENT', occurredOn: '2027-01-09', verified: true, otherClient: true },
  { id: 'p2', kind: 'milestone', title: 'PROJECT-TWO', text: 'PROJECT-TWO', occurredOn: '2027-01-09', verified: true, projectId: 'p2' },
  { id: 'unv', kind: 'milestone', title: 'UNVERIFIED', text: 'UNVERIFIED', occurredOn: '2027-01-09', verified: false },
  { id: 'unb', kind: 'budget', title: 'UNAPPROVED-BUDGET', text: 'UNAPPROVED-BUDGET', occurredOn: '2027-01-09', verified: true, approved: false },
  { id: 'unappt', kind: 'appointment', title: 'UNCONFIRMED-APPOINTMENT', text: 'UNCONFIRMED-APPOINTMENT', occurredOn: '2027-01-09', verified: true, confirmed: false },
  { id: 'undated', kind: 'milestone', title: 'UNDATED', text: 'UNDATED', verified: true },
  { id: 'old', kind: 'milestone', title: 'OLD-WATERMARK', text: 'OLD-WATERMARK', occurredOn: '2027-01-07', verified: true },
  { id: 'future', kind: 'milestone', title: 'FUTURE-WEEK', text: 'FUTURE-WEEK', occurredOn: '2027-01-15', verified: true }
];

test('F20 builds client-safe previews before narration and excludes private and other-project fields', () => {
  const result = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience, lastSuccessful: { periodEnd: '2027-01-07' },
    now: '2027-01-12T10:00:00.000Z'
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.pack.noMaterialChange, false);
  assert.equal(result.pack.requiresOwnerApproval, true);
  assert.equal(result.pack.autoSent, false);
  const projection = result.projection;
  assert.deepEqual(projection.changes.map((item) => item.title).sort(),
    ['Budget change', 'Delivery confirmed', 'Joinery approved', 'Joinery in production', 'Sockets moved', 'Site visit'].sort());
  assert.deepEqual(projection.changes.find((item) => item.title === 'Joinery approved')?.date, '2027-01-09');
  assert.equal(projection.otherProjectExcluded, 1);
  assert.equal(projection.undatedExcluded, 1);
  assert.equal(projection.futureExcluded, 1);
  for (const kind of ['private_margin', 'supplier_negotiation', 'internal_note', 'draft', 'provisional_date', 'other_client', 'unverified', 'unapproved_budget', 'unconfirmed']) {
    assert.ok(projection.excludedPrivateKinds.includes(kind), kind);
  }
  assert.ok(result.projection.changes.every((item) => !/SECRET|INTERNAL|DRAFT|OTHER-CLIENT|PROJECT-TWO|UNVERIFIED|UNDATED|OLD-WATERMARK|FUTURE-WEEK/.test(`${item.title} ${item.text}`)));
  const email = result.channels.email.preview!;
  const portal = result.channels.portal.preview!;
  for (const forbidden of ['MARGIN-SECRET', 'SECRET-SUPPLIER', 'INTERNAL-ONLY', 'DRAFT-TEXT', 'OTHER-CLIENT', 'PROJECT-TWO', 'UNVERIFIED', 'UNAPPROVED-BUDGET', 'UNDATED', 'OLD-WATERMARK', 'FUTURE-WEEK', 'PROVISIONAL']) {
    assert.equal(email.includes(forbidden), false, `email leaked ${forbidden}`);
    assert.equal(portal.includes(forbidden), false, `portal leaked ${forbidden}`);
  }
  assert.ok(email.includes('Hello Alex,'));
  assert.ok(email.includes('Joinery approved'));
  assert.ok(portal.includes('Joinery approved'));
  assert.equal(result.channels.email.recipients.length, 2);
  assert.equal(result.channels.portal.recipients.length, 1);
  assert.equal(result.channels.email.recipients.some((recipient) => recipient.email === 'other@example.com'), false);
  assert.equal(result.channels.portal.status, 'ready');
  assert.equal(result.channels.email.status, 'ready');
  assert.notEqual(result.channels.email.audienceHash, result.channels.portal.audienceHash);
  assert.equal(result.deliveryChecks.recheckRequiredAtDelivery, true);
  assert.equal(result.channels.email.queuedIsNotDelivered, true);
});

test('F20 keeps channels independent, suppresses duplicate success and retries only the failed or pending channel', () => {
  const first = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience, lastSuccessful: { periodEnd: '2027-01-07' },
    now: '2027-01-12T10:00:00.000Z'
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const prevBase = {
    evidenceHash: first.pack.evidenceHash,
    email: { status: 'delivered', receiptRef: 'mail-1', audienceHash: first.channels.email.audienceHash },
    portal: { status: 'failed', failureReason: 'portal timeout', audienceHash: first.channels.portal.audienceHash }
  };
  const retryPortal = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience, lastSuccessful: { periodEnd: '2027-01-07' },
    previouslyDelivered: prevBase, now: '2027-01-12T10:05:00.000Z'
  });
  assert.equal(retryPortal.ok, true);
  if (!retryPortal.ok) return;
  assert.equal(retryPortal.channels.email.status, 'already_delivered');
  assert.equal(retryPortal.channels.portal.status, 'ready');
  assert.deepEqual(retryPortal.channelsToSend, ['portal']);
  assert.deepEqual(retryPortal.retryOnlyFailedChannels, ['portal']);
  assert.equal(retryPortal.channels.email.receiptRef, 'mail-1');

  const failedEmail = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience, lastSuccessful: { periodEnd: '2027-01-07' },
    channelErrors: { email: 'provider timeout' }, now: '2027-01-12T10:10:00.000Z'
  });
  assert.equal(failedEmail.ok, true);
  if (!failedEmail.ok) return;
  assert.equal(failedEmail.channels.email.status, 'failed');
  assert.equal(failedEmail.channels.email.error, 'provider timeout');
  assert.equal(failedEmail.channels.portal.status, 'ready');
  assert.deepEqual(failedEmail.channelsToSend, ['portal']);
  assert.deepEqual(failedEmail.failedChannels, ['email']);

  const queued = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience, lastSuccessful: { periodEnd: '2027-01-07' },
    previouslyDelivered: {
      evidenceHash: first.pack.evidenceHash,
      email: { status: 'queued', audienceHash: first.channels.email.audienceHash },
      portal: { status: 'delivered', receiptRef: 'portal-1', audienceHash: first.channels.portal.audienceHash }
    },
    now: '2027-01-12T10:15:00.000Z'
  });
  assert.equal(queued.ok, true);
  if (!queued.ok) return;
  assert.equal(queued.channels.email.status, 'queued');
  assert.equal(queued.channels.email.queuedIsNotDelivered, true);
  assert.equal(queued.channels.portal.status, 'already_delivered');
  assert.deepEqual(queued.channelsToSend, []);
  assert.equal(queued.queuedIsNotDelivered, true);

  const revokedAudience: UpdateAudienceMember[] = audience.map((member) => member.id === 'u1'
    ? { ...member, portalAccess: false } : member);
  const revoked = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience: revokedAudience, lastSuccessful: { periodEnd: '2027-01-07' },
    previouslyDelivered: {
      evidenceHash: first.pack.evidenceHash,
      email: { status: 'delivered', receiptRef: 'mail-1', audienceHash: first.channels.email.audienceHash },
      portal: { status: 'delivered', receiptRef: 'portal-1', audienceHash: first.channels.portal.audienceHash }
    },
    now: '2027-01-12T10:20:00.000Z'
  });
  assert.equal(revoked.ok, true);
  if (!revoked.ok) return;
  assert.equal(revoked.channels.portal.status, 'skipped_no_access');
  assert.equal(revoked.channels.portal.preview, null);
  assert.equal(revoked.channels.email.status, 'already_delivered');
  assert.deepEqual(revoked.channelsToSend, []);
  assert.equal(revoked.duplicateSuppressed, true);

  const changedAfterDraft = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience, lastSuccessful: { periodEnd: '2027-01-07' },
    draftedEvidenceHash: 'draft-old-hash',
    previousDraft: { periodEnd: '2026-12-31', evidenceHash: 'draft-old-hash', state: 'draft' },
    now: '2027-01-12T10:25:00.000Z'
  });
  assert.equal(changedAfterDraft.ok, true);
  if (!changedAfterDraft.ok) return;
  assert.equal(changedAfterDraft.approvalReset, true);
  assert.equal(changedAfterDraft.requiresFreshApproval, true);
  assert.equal(changedAfterDraft.staleUnsentDraft, true);
  assert.equal(changedAfterDraft.deliveryChecks.changedSinceDraft, true);
  assert.deepEqual(changedAfterDraft.channelsToSend.sort(), ['email', 'portal']);
});

test('F20 flags no material change as an optional check-in and urgent changes for immediate review', () => {
  const quiet = prepareUpdate('p1', '2027-01-11', 'all', {
    project,
    changes: [
      { id: 'pm', kind: 'private_margin', title: 'MARGIN-SECRET', occurredOn: '2027-01-09', verified: true },
      { id: 'in', kind: 'internal_note', title: 'INTERNAL', occurredOn: '2027-01-09', verified: true }
    ],
    audience, now: '2027-01-12T10:00:00.000Z'
  });
  assert.equal(quiet.ok, true);
  if (!quiet.ok) return;
  assert.equal(quiet.pack.noMaterialChange, true);
  assert.equal(quiet.pack.state, 'optional_check_in');
  assert.equal(quiet.channels.email.status, 'ready');
  assert.ok(quiet.channels.email.preview?.includes('no material changes'));

  const urgent = prepareUpdate('p1', '2027-01-11', 'all', {
    project,
    changes: [
      { id: 'u', kind: 'delivery', title: 'Delivery delayed', text: 'Now arriving 25 Jan', occurredOn: '2027-01-09', verified: true, confirmed: true, urgent: true }
    ],
    audience, now: '2027-01-12T10:00:00.000Z'
  });
  assert.equal(urgent.ok, true);
  if (!urgent.ok) return;
  assert.equal(urgent.pack.urgent, true);
  assert.equal(urgent.pack.immediateDecision, true);
  assert.equal(urgent.pack.state, 'urgent_review');

  const noAudience = prepareUpdate('p1', '2027-01-11', 'all', {
    project, changes: safeChanges, audience: audience.filter((member) => member.projectId !== 'p1'),
    now: '2027-01-12T10:00:00.000Z'
  });
  assert.equal(noAudience.ok, true);
  if (noAudience.ok) {
    assert.equal(noAudience.channels.email.status, 'skipped_no_audience');
    assert.equal(noAudience.channels.portal.status, 'skipped_no_access');
  }

  const invalid = prepareUpdate('p1', 'not-a-date', '', { project, changes: [], audience });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'invalid_input');
});
