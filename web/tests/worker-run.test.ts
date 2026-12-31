import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budgetRetryAt, draftRetryPatch, draftStep, drainWorker, trackWork, WorkerServiceUnavailable, workerFailures } from '../lib/worker-run.ts';
import { WorkerTimeoutError } from '../lib/worker-health.ts';

test('budget-deferral cools down and does not inflate the completed-review count', async () => {
  const now = Date.parse('2026-12-16T14:25:00Z');
  assert.equal(budgetRetryAt(now), '2026-12-16T14:55:00.000Z');
  assert.deepEqual(draftRetryPatch('monthly_budget', 3, now), {
    status: 'queued', claim_token: null, claimed_at: null, attempts: 2,
    not_before: '2026-12-16T14:55:00.000Z', defer_reason: 'monthly_budget'
  });
  assert.equal(draftRetryPatch('provider', 3, now).not_before, '2026-12-16T15:25:00.000Z');
  assert.equal(draftRetryPatch('draft', 3, now).status, 'failed');
  const tasks = [
    { claimed: 'first', handoff: null, deferred: 'monthly_budget' as const },
    { claimed: 'second', handoff: null },
    { claimed: null, handoff: null }
  ];
  let attempts = 0;
  const result = await drainWorker(async () => draftStep(tasks[attempts++]), 'reviews');
  assert.deepEqual(result, { count: 1, deferred: 1 });
  assert.equal(attempts, 3);
});

test('cron keeps bounded slots and records failures without counting them as work', async () => {
  let attempts = 0;
  assert.deepEqual(await drainWorker(async () => {
    attempts += 1;
    throw new Error('service offline');
  }, 'client_mail'), { count: 0, deferred: 0, failure: 'client_mail' });
  assert.equal(attempts, 3);
  const outcomes = await Promise.all([
    trackWork(async () => 0, 'session_retention'),
    trackWork(async () => { throw new Error('no data'); }, 'enquiry_leads'),
    trackWork(async () => false, 'weekly_brief'),
    trackWork(async () => { throw new Error('service offline'); }, 'access_digest'),
    trackWork(async () => Number.NaN, 'session_retention')
  ]);
  assert.deepEqual(workerFailures(outcomes.concat(outcomes)), ['enquiry_leads', 'access_digest', 'session_retention']);
});

test('a worker run past its elapsed budget records a timeout and stops taking work', async () => {
  let clock = 1_000;
  let attempts = 0;
  const slow = await drainWorker(async () => {
    attempts += 1;
    clock += 30_000;
    return 'done' as const;
  }, 'reviews', { deadline: 70_000, now: () => clock });
  assert.equal(attempts, 3);
  assert.equal(slow.count, 3);
  assert.equal(slow.failure, 'timeout');
  const stopped = await drainWorker(async () => {
    attempts += 1;
    return 'done' as const;
  }, 'client_mail', { deadline: 1_000, now: () => clock });
  assert.equal(stopped.failure, 'timeout');
  assert.equal(attempts, 3);
  assert.deepEqual(await trackWork(async () => { throw new WorkerTimeoutError('budget'); }, 'rollout'), {
    count: 0, failure: 'timeout'
  });
  assert.deepEqual(await trackWork(async () => { throw new Error('rollout failed'); }, 'rollout'), {
    count: 0, failure: 'rollout'
  });
});

test('provider outage stops the current draft drain without blocking other work types', async () => {
  let attempts = 0;
  const drafts = await drainWorker(async () => {
    attempts += 1;
    throw new WorkerServiceUnavailable('synthetic outage');
  }, 'reviews');
  assert.deepEqual(drafts, { count: 0, deferred: 0, failure: 'reviews' });
  assert.equal(attempts, 1);
  assert.deepEqual(await trackWork(async () => 2, 'followups'), { count: 2 });
});
