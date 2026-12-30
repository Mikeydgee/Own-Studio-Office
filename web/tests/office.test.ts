import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildOfficeDesks, draftDelayReason, draftTiming, officeItemView, officeOverloadAt, officeOverview,
  reviewOverdue, validateOfficeTask, type OfficeTask, type OfficeWork
} from '../lib/office.ts';

const now = new Date('2026-12-11T10:00:00Z');

const baseTask = (overrides: Partial<OfficeTask> = {}): OfficeTask => ({
  id: 'task-1',
  title: 'Review the brief',
  lane: 'Home',
  status: 'queued',
  due_at: null,
  claimed_at: null,
  ...overrides
});

const workRow = (agent: OfficeWork['agent'], task: OfficeTask, overrides: Partial<OfficeWork> = {}): OfficeWork => ({
  agent,
  open_tasks: 1,
  task,
  typical_draft_seconds: null,
  ...overrides
});

test('office estimates only live draft claims and stops counting down when they overrun', () => {
  const claim = '2026-12-11T09:00:00Z';
  const now = new Date('2026-12-11T09:00:12Z');
  assert.deepEqual(draftTiming(claim, 26, now), { active: true, label: 'About 15 sec left', note: '12 sec elapsed' });
  assert.equal(draftTiming(claim, null, now).label, 'ETA pending');
  assert.equal(draftTiming(claim, 12, now).label, 'Taking longer than usual');
  assert.equal(draftTiming(claim, 26, new Date('2026-12-11T09:04:00Z')).label, 'Draft delayed');
  assert.equal(draftTiming(null, 26, now).active, false);
});

test('office review dates go overdue at London midnight, including during BST', () => {
  const due = '2026-06-07T12:00:00Z';
  assert.equal(reviewOverdue(due, new Date('2026-06-07T22:59:59Z')), false);
  assert.equal(reviewOverdue(due, new Date('2026-06-07T23:00:00Z')), true);
});

test('office tasks explain state, wait and next step in plain words', () => {
  const at = new Date('2026-12-11T10:00:12Z');
  const queued = officeItemView(baseTask(), { typicalSeconds: null, now: at });
  assert.equal(queued.state, 'queued');
  assert.equal(queued.stateLabel, 'Queued');
  assert.equal(queued.wait, 'the draft worker');
  assert.equal(queued.nextStep, 'Wait for the draft worker to pick it up.');
  assert.equal(queued.timing, null);

  const drafting = officeItemView(baseTask({ status: 'running', claimed_at: '2026-12-11T10:00:00Z' }),
    { typicalSeconds: 26, now: at, ownerOnly: true });
  assert.equal(drafting.state, 'drafting');
  assert.equal(drafting.stateLabel, 'Drafting');
  assert.equal(drafting.ownerOnly, true);
  assert.deepEqual(drafting.timing, { active: true, label: 'About 15 sec left', note: '12 sec elapsed' });
  assert.equal(drafting.wait, 'the draft in progress');
  assert.equal(drafting.nextStep, 'Review the draft when it is ready.');
  assert.equal(drafting.timingDetail, 'Estimate from this role’s recent drafts in the last 30 days.');

  const noHistory = officeItemView(baseTask({ status: 'running', claimed_at: '2026-12-11T10:00:00Z' }),
    { typicalSeconds: null, now: at });
  assert.equal(noHistory.timing?.label, 'ETA pending');
  assert.equal(noHistory.timingDetail, 'No estimate yet. A role needs at least three completed drafts in the last 30 days.');

  const slow = officeItemView(baseTask({ status: 'running', claimed_at: '2026-12-11T09:59:50Z' }),
    { typicalSeconds: 5, now: at });
  assert.equal(slow.timing?.label, 'Taking longer than usual');
  assert.equal(slow.timingDetail, 'Still drafting. The usual time for this role has passed.');

  const expired = baseTask({ status: 'running', claimed_at: '2026-12-11T09:50:00Z' });
  assert.deepEqual(draftDelayReason(expired.claimed_at, at), {
    short: 'past the 4-minute claim window',
    full: 'This draft passed the 4-minute claim window, so the worker will retry it.'
  });
  const delayed = officeItemView(expired, { typicalSeconds: 26, now: at });
  assert.equal(delayed.state, 'delayed');
  assert.equal(delayed.stateLabel, 'Delayed');
  assert.equal(delayed.wait, 'the draft worker to retry');
  assert.equal(delayed.nextStep, 'Wait for the draft worker to retry.');
  assert.equal(delayed.delayReason, 'This draft passed the 4-minute claim window, so the worker will retry it.');
  assert.equal(delayed.timingDetail, delayed.delayReason);

  assert.deepEqual(draftDelayReason(null, at), {
    short: 'the worker has not claimed it yet',
    full: 'The draft worker has not picked this draft up yet.'
  });
  assert.equal(draftDelayReason('2026-12-11T09:59:00Z', at), null);
  const unclaimed = officeItemView(baseTask({ status: 'running', claimed_at: null }), { typicalSeconds: 26, now: at });
  assert.equal(unclaimed.state, 'delayed');
  assert.equal(unclaimed.delayReason, 'The draft worker has not picked this draft up yet.');

  const overdue = officeItemView(baseTask({ status: 'review', due_at: '2026-12-09T12:00:00Z' }), { typicalSeconds: null, now: at });
  assert.equal(overdue.state, 'review');
  assert.equal(overdue.overdue, true);
  assert.equal(overdue.overdueReview, true);
  assert.equal(overdue.wait, 'a studio decision');
  assert.equal(overdue.nextStep, 'Review this now. The review date has passed.');

  const waiting = officeItemView(baseTask({ status: 'review', due_at: '2026-12-12T12:00:00Z' }), { typicalSeconds: null, now: at });
  assert.equal(waiting.overdue, false);
  assert.equal(waiting.nextStep, 'Review the draft and mark it complete or change it.');

  const failed = officeItemView(baseTask({ status: 'failed', due_at: '2026-12-09T12:00:00Z' }), { typicalSeconds: null, now: at });
  assert.equal(failed.state, 'attention');
  assert.equal(failed.stateLabel, 'Needs attention');
  assert.equal(failed.wait, 'a person to check the draft');
  assert.equal(failed.nextStep, 'Review this now. The review date has passed.');
});

test('office desks order open work by priority and hide finance work from staff', () => {
  const list: OfficeTask[] = [
    baseTask({ id: 'oscar-1', agent: 'oscar', title: 'Check invoices', lane: 'Studio', status: 'review' }),
    baseTask({ id: 'm-fresh', agent: 'meredith', title: 'Current design', status: 'running', claimed_at: '2026-12-11T09:59:50Z' }),
    baseTask({ id: 'm-stale', agent: 'meredith', title: 'Stalled draft', status: 'running', claimed_at: '2026-12-11T09:50:00Z' }),
    baseTask({ id: 'm-review', agent: 'meredith', title: 'Decide design', status: 'review', due_at: '2026-12-12T12:00:00Z' }),
    baseTask({ id: 'm-failed', agent: 'meredith', title: 'Retry draft', status: 'failed' }),
    baseTask({ id: 'm-queued', agent: 'meredith', title: 'Queued design', status: 'queued' }),
    baseTask({ id: 'p-review', agent: 'pam', title: 'Client response', status: 'review', due_at: '2026-12-09T12:00:00Z' })
  ];
  const work: OfficeWork[] = [workRow('meredith', baseTask({
    id: 'm-fresh', title: 'Current design', status: 'running', claimed_at: '2026-12-11T09:59:50Z'
  }), { open_tasks: 5, typical_draft_seconds: 30 })];

  const ownerDesks = buildOfficeDesks({ work, openTasks: list, owner: true, now });
  assert.deepEqual(ownerDesks.map((desk) => desk.agent),
    ['michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela']);

  const meredith = ownerDesks.find((desk) => desk.agent === 'meredith');
  assert.ok(meredith);
  assert.deepEqual(meredith.items.map((item) => item.task.id), ['m-fresh', 'm-stale', 'm-review', 'm-failed', 'm-queued']);
  assert.equal(meredith.openTasks, 5);
  assert.equal(meredith.state, 'drafting');
  assert.equal(meredith.stateLabel, 'Drafting');
  assert.equal(meredith.statusLine, 'About 20 sec left');
  assert.equal(meredith.nextStep, 'Review the draft when it is ready.');
  assert.equal(meredith.overloaded, true);
  assert.equal(meredith.delayedCount, 1);
  assert.equal(meredith.idle, false);
  assert.deepEqual(meredith.needsOwnerReasons, ['Draft delayed — check the draft worker']);
  assert.equal(meredith.items[1].state, 'delayed');
  assert.equal(meredith.items[3].state, 'attention');

  const pam = ownerDesks.find((desk) => desk.agent === 'pam');
  assert.ok(pam);
  assert.equal(pam.state, 'review');
  assert.equal(pam.statusLine, 'Was due 9 Dec 2026');
  assert.equal(pam.nextStep, 'Review this now. The review date has passed.');
  assert.equal(pam.overdueCount, 1);
  assert.deepEqual(pam.needsOwnerReasons, []);

  const oscar = ownerDesks.find((desk) => desk.agent === 'oscar');
  assert.ok(oscar);
  assert.equal(oscar.ownerOnly, true);
  assert.equal(oscar.stateLabel, 'Ready for review');
  assert.equal(oscar.statusLine, 'No review date set');
  assert.deepEqual(oscar.needsOwnerReasons, ['Finance work is owner-only and needs a decision']);

  const michael = ownerDesks.find((desk) => desk.agent === 'michael');
  assert.ok(michael);
  assert.equal(michael.state, 'idle');
  assert.equal(michael.stateLabel, 'Idle');
  assert.equal(michael.statusLine, 'No open work');
  assert.equal(michael.nextStep, 'Add a task for Robin Banks if this role should pick something up.');
  assert.deepEqual(michael.items, []);

  const staffDesks = buildOfficeDesks({ work, openTasks: list, owner: false, now });
  assert.deepEqual(staffDesks.map((desk) => desk.agent), ['michael', 'pam', 'meredith', 'nick', 'iris', 'angela']);
  assert.equal(staffDesks.some((desk) => desk.agent === 'oscar'), false);
  const staffMeredith = staffDesks.find((desk) => desk.agent === 'meredith');
  assert.ok(staffMeredith);
  assert.deepEqual(staffMeredith.needsOwnerReasons, ['Draft delayed — tell the owner']);
  assert.equal(staffMeredith.items.some((item) => item.task.id === 'oscar-1'), false);

  const ownerOverview = officeOverview(ownerDesks);
  assert.equal(ownerOverview.openTasks, 7);
  assert.deepEqual(ownerOverview.needsOwner.map((item) => [item.agent, item.reason]), [
    ['meredith', 'Draft delayed — check the draft worker'],
    ['oscar', 'Finance work is owner-only and needs a decision']
  ]);
  assert.deepEqual(ownerOverview.overdueReviews, [{ agent: 'pam', name: 'Ella Vator', count: 1 }]);
  assert.deepEqual(ownerOverview.delayedDrafts, [{ agent: 'meredith', name: 'Holly Daze', count: 1 }]);
  assert.deepEqual(ownerOverview.overloaded, [{ agent: 'meredith', name: 'Holly Daze', count: 5 }]);
  assert.deepEqual(ownerOverview.idle.map((item) => item.agent), ['michael', 'nick', 'iris', 'angela']);

  const staffOverview = officeOverview(staffDesks);
  assert.equal(staffOverview.openTasks, 6);
  assert.deepEqual(staffOverview.needsOwner.map((item) => [item.agent, item.reason]), [
    ['meredith', 'Draft delayed — tell the owner']
  ]);
  assert.equal(staffOverview.needsOwner.some((item) => item.agent === 'oscar'), false);
});

test('office desks fall back to the current task, report idle, overload and unavailable states honestly', () => {
  const previewDesks = buildOfficeDesks({
    work: [workRow('pam', baseTask({ id: 'p1', title: 'Review brief', status: 'review' }), { open_tasks: 2 })],
    owner: true, now
  });
  const previewPam = previewDesks.find((desk) => desk.agent === 'pam');
  assert.ok(previewPam);
  assert.equal(previewPam.openTasks, 2);
  assert.equal(previewPam.items.length, 1);
  assert.equal(previewPam.items[0].task.id, 'p1');
  assert.equal(previewPam.state, 'review');

  const mergedDesks = buildOfficeDesks({
    work: [workRow('nick', baseTask({ id: 'n1', title: 'Portal notes', status: 'review' }))],
    openTasks: [], owner: true, now
  });
  const nick = mergedDesks.find((desk) => desk.agent === 'nick');
  assert.ok(nick);
  assert.equal(nick.items[0].task.id, 'n1');
  assert.equal(nick.openTasks, 1);

  assert.equal(officeOverloadAt, 4);
  const three = [baseTask({ id: 'a1', agent: 'angela', status: 'queued' }), baseTask({ id: 'a2', agent: 'angela', status: 'queued' }),
    baseTask({ id: 'a3', agent: 'angela', status: 'queued' })];
  const four = [...three, baseTask({ id: 'a4', agent: 'angela', status: 'queued' })];
  const angelaThree = buildOfficeDesks({ work: [], openTasks: three, owner: true, now }).find((desk) => desk.agent === 'angela');
  assert.equal(angelaThree?.overloaded, false);
  assert.equal(angelaThree?.openTasks, 3);
  const angelaFour = buildOfficeDesks({ work: [], openTasks: four, owner: true, now }).find((desk) => desk.agent === 'angela');
  assert.equal(angelaFour?.overloaded, true);
  assert.equal(angelaFour?.openTasks, 4);

  const emptyDesks = buildOfficeDesks({ work: [], openTasks: [], owner: true, now });
  assert.ok(emptyDesks.every((desk) => desk.state === 'idle'));
  assert.equal(officeOverview(emptyDesks).idle.length, 7);
  assert.deepEqual(officeOverview(emptyDesks).overloaded, []);

  const unavailableDesks = buildOfficeDesks({ work: [], openTasks: [], owner: true, now, unavailable: true });
  assert.equal(unavailableDesks.length, 7);
  for (const desk of unavailableDesks) {
    assert.equal(desk.state, 'unavailable');
    assert.equal(desk.stateLabel, 'Unavailable');
    assert.equal(desk.statusLine, 'Work could not be loaded');
    assert.equal(desk.nextStep, 'Refresh the page to try again.');
    assert.equal(desk.idle, false);
    assert.deepEqual(desk.items, []);
  }
  const unavailableOverview = officeOverview(unavailableDesks);
  assert.deepEqual(unavailableOverview.idle, []);
  assert.deepEqual(unavailableOverview.needsOwner, []);
  assert.equal(unavailableOverview.openTasks, 0);
});

test('office new-task validation keeps input, blocks staff finance work and checks every field', () => {
  const good = validateOfficeTask('pam', {
    title: '  Call the client  ', detail: '  Confirm the fabric choice.  ', lane: 'Home', due: '2026-12-20'
  }, false);
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.deepEqual(good.value, {
      title: 'Call the client', detail: 'Confirm the fabric choice.', lane: 'Home', agent: 'pam',
      due_at: '2026-12-20T12:00:00.000Z'
    });
  }
  const noDue = validateOfficeTask('iris', { title: 'Draft policy', detail: 'Write the returns policy.', lane: 'Studio', due: '' }, false);
  assert.equal(noDue.ok, true);
  if (noDue.ok) assert.equal(noDue.value.due_at, null);

  const staffFinanceInput = { title: 'Post invoices', detail: 'Check the weekly ledger.', lane: 'Studio', due: '' };
  assert.deepEqual(validateOfficeTask('oscar', staffFinanceInput, false), {
    ok: false, error: 'Only the owner can add finance work.', values: staffFinanceInput
  });
  const ownerFinance = validateOfficeTask('oscar', staffFinanceInput, true);
  assert.equal(ownerFinance.ok, true);
  if (ownerFinance.ok) assert.equal(ownerFinance.value.agent, 'oscar');

  assert.equal(validateOfficeTask('nobody', staffFinanceInput, true).ok, false);
  assert.equal(validateOfficeTask('pam', { ...staffFinanceInput, title: '   ' }, false).ok, false);
  assert.equal(validateOfficeTask('pam', { ...staffFinanceInput, title: 'x'.repeat(161) }, false).ok, false);
  assert.equal(validateOfficeTask('pam', { ...staffFinanceInput, detail: '' }, false).ok, false);
  assert.equal(validateOfficeTask('pam', { ...staffFinanceInput, detail: 'x'.repeat(8001) }, false).ok, false);
  assert.equal(validateOfficeTask('pam', { ...staffFinanceInput, lane: 'Kitchen' }, false).ok, false);
  const badDate = validateOfficeTask('pam', { ...staffFinanceInput, due: '2026-02-31' }, false);
  assert.deepEqual(badDate, {
    ok: false, error: 'Use a valid review date.',
    values: { ...staffFinanceInput, due: '2026-02-31' }
  });
});
