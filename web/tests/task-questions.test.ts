import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  latestTaskQuestions,
  parseTaskAnswer,
  parseTaskQuestion,
  taskQuestionLabel,
  taskQuestionRoute,
  taskQuestionState,
  type TaskQuestion
} from '../lib/task-questions.ts';

function question(values: Partial<TaskQuestion> = {}): TaskQuestion {
  return {
    id: 'question-1', task_id: 'task-1', asked_by: 'pam',
    question: 'What is the finished ceiling height?',
    status: 'waiting', answer: null,
    asked_at: '2026-12-14T10:00:00Z', answered_at: null,
    ...values
  };
}

test('a desk question needs a specific fact and Michael’s answer is kept', () => {
  assert.equal(parseTaskQuestion('  What is the ceiling height?  '), 'What is the ceiling height?');
  assert.equal(parseTaskQuestion('short'), null);
  assert.equal(parseTaskQuestion('x'.repeat(2_001)), null);
  assert.equal(parseTaskQuestion('What is it?\u0000'), null);
  assert.equal(parseTaskQuestion('Two facts:\nheight and wall length'), 'Two facts:\nheight and wall length');
  assert.equal(parseTaskAnswer('  Use 2.4 metres.  '), 'Use 2.4 metres.');
  assert.equal(parseTaskAnswer('   '), null);
  assert.equal(parseTaskAnswer('x'.repeat(4_001)), null);
});

test('the queue and map say when the task is with Michael and when it is back', () => {
  const waiting = question();
  const answered = question({ status: 'answered', answer: 'Use 2.4 metres.', answered_at: '2026-12-14T11:00:00Z' });
  assert.deepEqual(taskQuestionState(waiting), { label: 'With Michael for information', tone: 'waiting' });
  assert.deepEqual(taskQuestionState(answered), { label: 'Michael answered', tone: 'answered' });
  assert.equal(taskQuestionLabel(waiting), 'With Michael for information');
  assert.equal(taskQuestionLabel(answered), 'Back with Pam');
  assert.equal(taskQuestionRoute(waiting), 'Pam → Michael');
  assert.equal(taskQuestionRoute(answered), 'Pam → Michael → Pam');
});

test('the newest question is the one shown for each task', () => {
  const old = question({ id: 'old', asked_at: '2026-12-14T10:00:00Z' });
  const newest = question({ id: 'new', asked_at: '2026-12-14T12:00:00Z' });
  const other = question({ id: 'other', task_id: 'task-2' });
  const latest = latestTaskQuestions([newest, old, other]);
  assert.equal(latest['task-1'].id, 'new');
  assert.equal(latest['task-2'].id, 'other');
  assert.equal(Object.keys(latest).length, 2);
});
