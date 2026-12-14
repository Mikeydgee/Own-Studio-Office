import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyWaiting, parseWaitingCounts, waitingTotal } from '../lib/waiting.ts';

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
