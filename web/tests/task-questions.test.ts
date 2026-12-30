import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  ownerAnswers,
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

test('a continued task receives every earlier answer, oldest first', () => {
  const rows = [
    question({ id: 'q2', status: 'answered', question: '  More details are needed.  ',
      answer: '  Survey: 2.6 m ceiling.  ', answered_at: '2026-12-26T18:51:00Z' }),
    question({ id: 'q1', status: 'answered', question: 'Confirm the client and address',
      answer: "Client's full name and contact details: Test Client\nListed status: Not listed",
      answered_at: '2026-12-26T18:29:00Z' }),
    question({ id: 'q3', question: 'Waiting question' }),
    question({ id: 'q4', status: 'answered', answer: '   ', answered_at: '2026-12-26T19:00:00Z' })
  ];
  const history = ownerAnswers(rows, 'q2');
  assert.deepEqual(history.answeredQuestions, [
    { question: 'Confirm the client and address',
      answer: "Client's full name and contact details: Test Client\nListed status: Not listed",
      answered_at: '2026-12-26T18:29:00Z' },
    { question: 'More details are needed.', answer: 'Survey: 2.6 m ceiling.', answered_at: '2026-12-26T18:51:00Z' }
  ]);
  assert.equal(history.resumedAnswer?.id, 'q2');
  assert.equal(ownerAnswers(rows, 'q3').resumedAnswer, null);
  assert.equal(ownerAnswers(rows, null).resumedAnswer, null);
});

test('the worker sends every earlier answer and asks only for facts that block the work', async () => {
  const [worker, draft, studio] = await Promise.all([
    readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/draft.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/studio.ts', import.meta.url), 'utf8')
  ]);
  assert.match(worker, /from\('studio_task_questions'\)[\s\S]{0,220}eq\('task_id', task\.id\)\.eq\('status', 'answered'\)/);
  assert.match(worker, /ownerAnswers\(data \?\? \[\], task\.resume_question_id\)/);
  assert.match(worker, /const \{ answeredQuestions, resumedAnswer \} = answers;/);
  assert.match(worker, /answeredQuestions\.length \? \{ answeredQuestions \} : \{\}/);
  assert.match(worker, /answeredQuestions lists John's earlier answers to this task's questions, oldest first, and resumedAnswer is the latest/);
  assert.match(worker, /never put a fact, value or choice that an answer, the task detail, the incoming handoff or a file already gives in missing/);
  assert.match(worker, /Use missing only for facts or decisions that really block the requested work or the next step you would take/);
  assert.match(worker, /Do not ask for budget, dates, approvals, optional documents, preferences or extra detail/);
  assert.match(worker, /For a task that sets up a project record, missing holds only the facts needed to create the record/);
  assert.match(worker, /answered: answers\.answeredQuestions/);
  assert.match(draft, /export function withoutAnsweredFacts/);
  assert.match(draft, /withoutAnsweredFacts\(rawMissing, answered\)\.slice\(0, 8\)/);
  assert.match(studio, /ask John only for facts that block the next step/);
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
