import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taskDraftCriteria } from '../lib/task-draft-criteria.ts';

test('ordinary tasks supply their requested goal and done criteria without needing a project', () => {
  const ordinaryTask = { work_goal: '  Prepare three options  ', done_when: 'List lead time and price' };
  assert.deepEqual(taskDraftCriteria(ordinaryTask), {
    requestedCriteria: { goal: 'Prepare three options', doneWhen: 'List lead time and price' },
    reviewOnly: false
  });
  assert.equal(taskDraftCriteria({ work_goal: ' ' }).requestedCriteria, null);
});

test('a criteria re-draft or answered-question redo is review only', () => {
  assert.equal(taskDraftCriteria({ context_criteria_needs_redraft: true }).reviewOnly, true);
  assert.equal(taskDraftCriteria({ resume_question_id: 'prior-answer' }).reviewOnly, true);
  assert.equal(taskDraftCriteria({ work_goal: 'New undrafted task' }).reviewOnly, false);
});
