import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { describeDeskNeeds, readDeskWorkChecks } from '../lib/robin-desk-needs.ts';
import { emptyWaiting, readWaitingCounts } from '../lib/waiting.ts';

const failedId = 'f29e7748-9901-4553-a558-e3fe9c59e631';
const blockedId = 'f29e7748-9901-4553-a558-e3fe9c59e632';
const noWork = { failed: { count: 0, taskId: null }, blocked: { count: 0, taskId: null }, delivery: 0 };
const selection = (count: number, taskId: string | null) => ({ count, taskId });

test('a failed task is not an approval or an all-clear, and the single task opens directly', () => {
  const view = describeDeskNeeds(emptyWaiting, { ...noWork, failed: selection(1, failedId) });
  assert.equal(view.summary, 'Needs attention');
  assert.deepEqual(view.decisions.filter(({ count }) => count !== 0), []);
  assert.deepEqual(view.work.filter(({ count }) => count !== 0), [
    { label: 'Failed tasks', count: 1, href: `/?task=${failedId}#review` },
  ]);
});

test('tasks waiting for information are separate from customer questions and follow-ups', () => {
  const view = describeDeskNeeds({ ...emptyWaiting, questions: 2, followups: 3 }, {
    ...noWork, blocked: selection(1, blockedId)
  });
  assert.equal(view.summary, 'Needs attention');
  assert.deepEqual(view.work.filter(({ count }) => count !== 0), [
    { label: 'Tasks waiting for information', count: 1, href: `/?task=${blockedId}#task-question` },
    { label: 'Customer questions', count: 2, href: '/questions#waiting' },
    { label: 'Follow-ups due', count: 3, href: '/follow-ups#due' },
  ]);
  assert.equal(describeDeskNeeds(emptyWaiting, { ...noWork, blocked: selection(2, blockedId) })
    .work.find(({ label }) => label === 'Tasks waiting for information')?.href, '/handoffs#handoff-map-title');
});

test('delivery exceptions are visible even with no approvals, without claiming they failed', () => {
  const view = describeDeskNeeds(emptyWaiting, { ...noWork, delivery: 2 });
  assert.equal(view.summary, 'Needs attention');
  assert.deepEqual(view.work.filter(({ count }) => count !== 0), [
    { label: 'Delivery checks', count: 2, href: '/follow-ups#exceptions' },
  ]);
});

test('unknown reads stay unknown while verified problems and zeroes stay distinct', () => {
  const view = describeDeskNeeds(null, { ...noWork, failed: selection(1, failedId), delivery: null });
  assert.equal(view.summary, 'Needs attention');
  assert.ok(view.decisions.every(({ count }) => count === null));
  assert.deepEqual(view.work.filter(({ count }) => count !== null && count > 0).map(({ href }) => href), [`/?task=${failedId}#review`]);
  assert.equal(view.work.find(({ label }) => label === 'Delivery checks')?.count, null);
  assert.equal(describeDeskNeeds(emptyWaiting, { ...noWork, blocked: null }).summary, 'Unavailable');
  assert.equal(describeDeskNeeds(emptyWaiting, noWork).summary, 'Clear');
});

test('an incomplete approvals snapshot cannot stand in for verified zeroes', async () => {
  const read = (data: unknown) =>
    ({ rpc: async () => ({ data, error: null }) }) as unknown as Parameters<typeof readWaitingCounts>[0];
  assert.equal((await readWaitingCounts(read({}), { requireComplete: true })).error, true);
  assert.equal((await readWaitingCounts(read({ review_tasks: 0, documents: -1, templates: 0, questions: 0, followups: 0 }),
    { requireComplete: true })).error, true);
  assert.equal((await readWaitingCounts(read({ review_tasks: 0, documents: 0, templates: 0, questions: 0, followups: 0 }),
    { requireComplete: true })).error, false);
});

test('the sample does not imply that live checks were run or link into live records', () => {
  const view = describeDeskNeeds({ ...emptyWaiting, reviewTasks: 2, questions: 1 }, undefined, true);
  assert.equal(view.summary, 'Needs attention');
  assert.equal(view.incomplete, false);
  assert.ok([...view.decisions, ...view.work].every(({ href }) => href.startsWith('/preview')));
});

const mockRest = (errorPath: string | null = null) => {
  const calls: Array<{ table: string; status: string | null; header: string | null }> = [];
  const tasks = Array.from({ length: 130 }, (_, index) => ({ id: `new-task-${index}`, status: 'queued' }))
    .concat({ id: failedId, status: 'failed' });
  const questions = Array.from({ length: 130 }, (_, index) => ({ task_id: `new-task-${index}`, status: 'answered' }))
    .concat({ task_id: blockedId, status: 'waiting' });
  const db = createClient('http://127.0.0.1:7421', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.split('/').at(-1)!;
      const status = url.searchParams.get('status');
      calls.push({ table, status, header: new Headers(init?.headers).get('prefer') });
      if (table === errorPath) return new Response('{"message":"source offline"}', { status: 400 });
      const rows = table === 'studio_tasks'
        ? tasks.filter((row) => !status || status === `eq.${row.status}`).map(({ id }) => ({ id }))
        : table === 'studio_task_questions'
          ? questions.filter((row) => !status || status === `eq.${row.status}`).map(({ task_id }) => ({ task_id }))
          : table === 'studio_outbox' && url.searchParams.get('or')?.includes('delivery_status.in.(bounced,complained,delayed)')
            ? [{ id: 'mail' }] : [];
      const page = rows.slice(0, Number(url.searchParams.get('limit') ?? 100));
      return new Response(init?.method === 'HEAD' ? null : JSON.stringify(page), {
        headers: { 'Content-Range': page.length ? `0-${page.length - 1}/${rows.length}` : '*/0', 'Content-Type': 'application/json' },
      });
    } },
  });
  return { db, calls };
};

test('Desk reads exact exceptions by source before any bounded detail read', async () => {
  const { db, calls } = mockRest();
  assert.deepEqual(await readDeskWorkChecks(db), {
    failed: selection(1, failedId), blocked: selection(1, blockedId), delivery: 1,
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(({ header }) => header?.includes('count=exact')));
});

test('a returned source error does not make independently checked failures disappear', async () => {
  const { db } = mockRest('studio_task_questions');
  assert.deepEqual(await readDeskWorkChecks(db), {
    failed: selection(1, failedId), blocked: null, delivery: 1,
  });
});
