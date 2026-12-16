import assert from 'node:assert/strict';
import test from 'node:test';
import { projectStatusContext, decisionHistoryEntry, projectCostLinks, recordedStageMarker, type ProjectBlocker } from '../app/projects/project-context-data.ts';

const project = '20000000-0000-4000-8000-000000000001';
const decision = '20000000-0000-4000-8000-000000000002';
const user = '20000000-0000-4000-8000-000000000003';

test('status uses recorded stage and target but does not imply a completed milestone without a date', () => {
  const record = { current_stage: 2, progress: 40, status: 'active', target_date: '2026-12-30' } as const;
  assert.deepEqual(projectStatusContext(record, []), {
    stage: 'Design Development', milestone: { label: 'Target completion', date: '2026-12-30' },
    blocker: { state: 'none' }
  });
  assert.deepEqual(projectStatusContext({ ...record, status: 'completed', completed_on: null }, null), {
    stage: 'Design Development', milestone: null, blocker: { state: 'unavailable' }
  });
  assert.deepEqual(projectStatusContext({ ...record, status: 'completed', completed_on: '2026-12-18' }, [])?.milestone,
    { label: 'Completed on', date: '2026-12-18' });
  assert.deepEqual([0, 1, 2, 3].map((index) => recordedStageMarker(record.current_stage, index)),
    ['unrecorded', 'unrecorded', 'current', 'unrecorded'], 'previous stages are not fake completions');
});

test('only an open decision explicitly marked as blocking is surfaced', () => {
  const open = { id: decision, title: 'Agree the revised survey', detail: 'Supplier needs a confirmed finish.',
    status: 'open', blocks_work: true, needed_by: '2026-12-18' } satisfies ProjectBlocker;
  const record = { current_stage: 3, status: 'paused', target_date: null } as const;
  assert.deepEqual(projectStatusContext(record, [{ ...open, status: 'approved' }, { ...open, blocks_work: false }]).blocker,
    { state: 'none' });
  assert.deepEqual(projectStatusContext(record, [open]).blocker, { state: 'recorded', decision: open });
});

test('decision history links the exact record and separates date, attribution and evidence', () => {
  const entry = { id: decision, title: 'Choose finishes', status: 'approved', kind: 'design',
    outcome_on: '2026-12-14', resolved_at: '2026-12-16T13:14:00Z',
    resolved_by: user, outcome_evidence: 'Owner-reviewed quote v3.' } as const;
  const own = decisionHistoryEntry(project, entry, user);
  assert.equal(own.href, `/projects/${project}?focusDecision=${decision}#decision-${decision}`);
  assert.equal(own.actor, 'You (studio account)');
  assert.equal(own.recordedAt, '2026-12-16T13:14:00Z');
  assert.equal(own.outcomeOn, '2026-12-14');
  assert.equal(own.evidence, 'Owner-reviewed quote v3.');
  const legacy = decisionHistoryEntry(project, { ...entry, resolved_by: null,
    outcome_evidence: 'Client approved via project link — Unverified name' }, user);
  assert.equal(legacy.actor, 'Studio account not recorded');
});

test('the same scoped finance path exposes a truthful expenses-only label to staff', () => {
  assert.deepEqual(projectCostLinks(project, false), {
    expenseTitle: 'My project expenses', financeLabel: 'Open my project expenses',
    financeHref: `/finance?project=${project}`, orderHref: `/sourcing?project=${project}`
  });
  assert.equal(projectCostLinks(project, true).financeLabel, 'Open project finance');
});
