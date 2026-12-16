import assert from 'node:assert/strict';
import test from 'node:test';
import type { Handoff } from '../lib/handoffs.ts';
import {
  handoffsForTaskHistory, projectForTaskHistory, taskAuditActor, taskAuditLabel,
  taskAuditPage, taskAuditPageHref, taskHandoffPresentation, taskHandoffTimes, taskHistoryRelatedHref
} from '../lib/task-decision-history.ts';

const id = '41685475-b8da-415c-9047-0a82312bd4e5';
const related = '41685475-b8da-415c-9047-0a82312bd4e6';
const elsewhere = '41685475-b8da-415c-9047-0a82312bd4e7';
const handoff: Handoff = {
  id: related, chain_id: related, parent_id: null, source_task_id: id, task_id: related,
  hop: 1, from_agent: 'pam', to_agent: 'michael', subject: 'Confirm the measurement', message: 'Check the recorded plan.',
  payload: { task_id: elsewhere }, exception_reason: 'This step was sent directly for specialist verification.',
  sensitive: false, status: 'completed', created_by: id, created_at: '2026-12-16T17:00:00Z',
  accepted_at: '2026-12-16T17:01:00Z', completed_at: '2026-12-16T17:04:00Z'
};

test('task decision history includes only actual linked hops and staff-visible endpoints', () => {
  const controlled = { ...handoff, id: 'restricted', sensitive: true };
  const wrongTask = { ...handoff, source_task_id: elsewhere };
  const ownerRows = handoffsForTaskHistory([handoff, controlled, wrongTask], id, new Set([id, related]), true);
  assert.deepEqual(ownerRows.map((row) => row.id), [related, 'restricted']);
  assert.deepEqual(handoffsForTaskHistory([handoff, controlled, wrongTask], id, new Set([id, related]), false), [handoff]);
  assert.deepEqual(handoffsForTaskHistory([handoff], id, new Set([id]), false), []);
  assert.deepEqual(handoffsForTaskHistory([{ ...handoff, from_agent: 'oscar' }], id, new Set([id, related]), false), []);
  const legacy = { ...handoff, task_id: null, payload: { task_id: elsewhere } };
  assert.deepEqual(handoffsForTaskHistory([legacy], id, new Set([id]), false), [legacy]);
});

test('who and when are recorded without turning missing names into system or external claims', () => {
  assert.equal(taskAuditActor(id, id), 'You');
  assert.equal(taskAuditActor(related, id), 'Studio member');
  assert.equal(taskAuditActor(null, id), 'Actor not recorded');
  assert.equal(taskAuditLabel('Email sent'), 'Email marked sent');
  assert.equal(taskAuditLabel('Email needs attention'), 'Email needs attention');
  assert.deepEqual(taskHandoffTimes(handoff).map((entry) => entry.label), ['Routed', 'Picked up', 'Completed']);
  assert.deepEqual(taskHandoffTimes({ ...handoff, accepted_at: handoff.completed_at }).map((entry) => entry.label), ['Routed', 'Completed']);
  assert.deepEqual(taskHandoffTimes({ ...handoff, accepted_at: null, completed_at: null }).map((entry) => entry.label), ['Routed']);
});

test('task history paging preserves the exact selected task and the original work filters', () => {
  const scope = `/?view=queue&filter=review&agent=pam&page=2&task=${id}#review`;
  assert.equal(taskAuditPage('2'), 2);
  assert.equal(taskAuditPage(['2']), 1);
  assert.equal(taskAuditPage('-2'), 1);
  assert.equal(taskAuditPageHref(scope, 3), `/?view=queue&filter=review&agent=pam&page=2&task=${id}&history=3#decision-history`);
  assert.equal(taskAuditPageHref(`/?task=${id}&history=3#decision-history`, 1), `/?task=${id}&history=1#decision-history`);
  assert.equal(taskHistoryRelatedHref(scope, related), `/?view=queue&filter=review&agent=pam&page=2&task=${related}#review`);
});

test('a project context link requires a real nonconflicting linked identifier', () => {
  assert.equal(projectForTaskHistory({ context_project_id: id }), id);
  assert.equal(projectForTaskHistory({ project_id: id, context_project_id: id }), id);
  assert.equal(projectForTaskHistory({ project_id: id, context_project_id: related }), null);
  assert.equal(projectForTaskHistory({ project_id: '//elsewhere.example' }), null);
});

test('unrecognised historical handoff actors and status are not guessed or eligible for the live map', () => {
  assert.deepEqual(taskHandoffPresentation(handoff), {
    from: 'Ella Vator', to: 'Robin Banks', status: 'Complete', live: true
  });
  const legacy = { ...handoff, from_agent: 'retired-desk', status: 'legacy-phase' } as unknown as Handoff;
  assert.deepEqual(taskHandoffPresentation(legacy), {
    from: 'Unknown agent', to: 'Robin Banks', status: 'Status unavailable', live: false
  });
  assert.deepEqual(handoffsForTaskHistory([legacy], id, new Set([id, related]), true), [legacy]);
  assert.deepEqual(handoffsForTaskHistory([legacy], id, new Set([id, related]), false), []);
  assert.equal(taskHandoffPresentation({ ...handoff, created_at: 'unknown' }).live, false);
});
