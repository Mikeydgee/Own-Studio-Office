import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  parseTaskAnswer,
  parseTaskQuestion,
  readWaitingTaskQuestions,
  taskQuestionBlocked,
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

test('a desk question needs a specific fact and Robin Banks’s answer is kept', () => {
  assert.equal(parseTaskQuestion('  What is the ceiling height?  '), 'What is the ceiling height?');
  assert.equal(parseTaskQuestion('short'), null);
  assert.equal(parseTaskQuestion('x'.repeat(2_001)), null);
  assert.equal(parseTaskQuestion('What is it?\u0000'), null);
  assert.equal(parseTaskQuestion('Two facts:\nheight and wall length'), 'Two facts:\nheight and wall length');
  assert.equal(parseTaskAnswer('  Use 2.4 metres.  '), 'Use 2.4 metres.');
  assert.equal(parseTaskAnswer('   '), null);
  assert.equal(parseTaskAnswer('x'.repeat(4_001)), null);
});

test('the queue and map say when the task is with Robin Banks and when it is back', () => {
  const waiting = question();
  const answered = question({ status: 'answered', answer: 'Use 2.4 metres.', answered_at: '2026-12-14T11:00:00Z' });
  assert.equal(taskQuestionState(waiting), 'With Robin Banks for information');
  assert.equal(taskQuestionState(answered), 'Robin Banks answered');
  assert.equal(taskQuestionLabel(waiting), 'With Robin Banks for information');
  assert.equal(taskQuestionLabel(answered), 'Back with Ella Vator');
  assert.equal(taskQuestionRoute(waiting), 'Ella Vator → Robin Banks');
  assert.equal(taskQuestionRoute(answered), 'Ella Vator → Robin Banks → Ella Vator');
});

test('one rule decides whether a task is blocked on a question', () => {
  assert.equal(taskQuestionBlocked(question()), true);
  assert.equal(taskQuestionBlocked(question({ status: 'answered', answer: 'Done.' })), false);
  assert.equal(taskQuestionBlocked(), false);
  assert.equal(taskQuestionBlocked(null), false);
});

test('the owner waiting list reads every waiting question with its task', async () => {
  const rows = [{
    ...question(), task_title: 'Bedroom brief', task_agent: 'pam', task_status: 'review'
  }];
  const read = (data: unknown, error: unknown = null) => {
    const db = { rpc: async (name: string) =>
      ({ data: name === 'studio_waiting_task_questions' ? data : null, error }) };
    return db as unknown as Parameters<typeof readWaitingTaskQuestions>[0];
  };
  assert.deepEqual(await readWaitingTaskQuestions(read(rows)), { questions: rows, error: false });
  assert.deepEqual(await readWaitingTaskQuestions(read(null, { message: 'down' })), {
    questions: [], error: true
  });
});

test('the mail, template and documentation paths refuse while a question waits', async () => {
  const [actions, knowledge, templates, approval] = await Promise.all([
    readFile(new URL('../app/studio-actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/knowledge/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/templates/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/task-email-approval.ts', import.meta.url), 'utf8')
  ]);
  for (const source of [approval, knowledge, templates]) {
    assert.match(source, /waitingForFact\(db,/);
    assert.doesNotMatch(source, /eq\('status', 'waiting'\)/);
  }
  // The task page approval delegates to the same guarded mail helper.
  assert.match(actions, /approveTaskEmail\(db, \{/);
  assert.doesNotMatch(actions, /eq\('status', 'waiting'\)/);
});
