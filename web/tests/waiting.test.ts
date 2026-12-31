import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  emptyWaiting, parseWaitingCounts, readWaitingCounts, waitingTotal
} from '../lib/waiting.ts';

test('the waiting counts read the one function in snake case', () => {
  assert.deepEqual(parseWaitingCounts({
    review_tasks: 3, documents: 2, templates: 1, questions: 4, followups: 5
  }), { reviewTasks: 3, documents: 2, templates: 1, questions: 4, followups: 5 });
});

test('a missing or bad waiting count reads as zero', () => {
  assert.deepEqual(parseWaitingCounts(null), emptyWaiting);
  assert.deepEqual(parseWaitingCounts([]), emptyWaiting);
  assert.deepEqual(parseWaitingCounts({ review_tasks: -1, documents: '2', templates: 1.8 }), {
    reviewTasks: 0, documents: 0, templates: 1, questions: 0, followups: 0
  });
  assert.equal(waitingTotal(emptyWaiting), 0);
  assert.equal(waitingTotal({ reviewTasks: 1, documents: 1, templates: 1, questions: 1, followups: 1 }), 5);
});

test('zero and many waiting categories keep their exact numbers', () => {
  assert.deepEqual(parseWaitingCounts({
    review_tasks: 0, documents: 0, templates: 0, questions: 0, followups: 0
  }), emptyWaiting);
  const many = { review_tasks: 7, documents: 2, templates: 9, questions: 4, followups: 6 };
  assert.deepEqual(parseWaitingCounts(many), {
    reviewTasks: 7, documents: 2, templates: 9, questions: 4, followups: 6
  });
  assert.equal(waitingTotal(parseWaitingCounts(many)), 28);
});

test('the one reader returns the source counts and zero on failure', async () => {
  const read = (data: unknown, error: unknown = null) =>
    ({ rpc: async () => ({ data, error }) }) as unknown as Parameters<typeof readWaitingCounts>[0];
  assert.deepEqual(await readWaitingCounts(read({
    review_tasks: 3, documents: 2, templates: 1, questions: 4, followups: 5
  })), {
    counts: { reviewTasks: 3, documents: 2, templates: 1, questions: 4, followups: 5 },
    error: false
  });
  assert.deepEqual(await readWaitingCounts(read(null, { message: 'down' })), {
    counts: emptyWaiting,
    error: true
  });
});

test('the Today page and the brief use the one reader and do not recount', async () => {
  const [page, brief] = await Promise.all([
    readFile(new URL('../app/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/brief.ts', import.meta.url), 'utf8')
  ]);
  for (const source of [page, brief]) {
    assert.match(source, /readWaitingCounts\(db\)/);
    assert.doesNotMatch(source, /\.rpc\(['"]studio_waiting_counts['"]\)/);
  }
  assert.match(page, /reviewTasks:\s*waiting\.counts\.reviewTasks/);
  assert.match(page, /pendingDocuments:\s*waiting\.counts\.documents/);
  assert.match(page, /pendingTemplates:\s*waiting\.counts\.templates/);
  assert.match(page, /waitingQuestions:\s*waiting\.counts\.questions/);
  assert.match(page, /dueFollowups:\s*waiting\.counts\.followups/);
  assert.match(brief, /const waiting = waitingCounts\.counts/);
});
