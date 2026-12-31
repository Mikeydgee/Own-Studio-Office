import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { noticePath, noticeUrl } from '../lib/notice-target.ts';

const root = new URL('../', import.meta.url);
const task = '123e4567-e89b-42d3-a456-426614174000';

test('a new enquiry opens growth, a weekly brief opens the brief and review notices fall back to the review queue', () => {
  assert.equal(noticePath('new_enquiry'), '/growth');
  assert.equal(noticePath('weekly_brief'), '/brief');
  assert.equal(noticePath('site_preview'), '/own.site');
  assert.equal(noticePath('task_review'), '/?filter=review#work-queue');
  assert.equal(noticePath('task_failed'), '/?filter=review#work-queue');
});

test('task review and failure notices open the exact task from the payload', () => {
  assert.equal(noticePath('task_review', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('task_failed', { task_id: task }), `/?task=${task}#review`);
  for (const bad of ['', 'not-a-uuid', `${task}#review`, `${task}/../evil`, '../task', 42, null]) {
    assert.equal(noticePath('task_review', { task_id: bad }), '/?filter=review#work-queue', String(bad));
    assert.equal(noticePath('task_failed', { task_id: bad }), '/?filter=review#work-queue', String(bad));
  }
});

test('a notice without its own screen opens the home page', () => {
  assert.equal(noticePath('daily_summary'), '/');
  assert.equal(noticePath('mail_attention'), '/');
  assert.equal(noticePath(''), '/');
  assert.equal(noticePath('not_a_kind'), '/');
});

test('notice links keep the query and hash on the configured Desk origin', () => {
  assert.equal(noticeUrl('https://desk.example.com', 'task_review', { task_id: task }), `https://desk.example.com/?task=${task}#review`);
  assert.equal(noticeUrl('https://desk.example.com', 'task_failed', { task_id: task }), `https://desk.example.com/?task=${task}#review`);
  assert.equal(noticeUrl('https://desk.example.com', 'task_review'), 'https://desk.example.com/?filter=review#work-queue');
  assert.equal(noticeUrl('https://desk.example.com', 'weekly_brief'), 'https://desk.example.com/brief');
  assert.equal(noticeUrl('https://desk.example.com/desk', 'daily_summary'), 'https://desk.example.com/desk');
  assert.equal(noticeUrl('http://desk.example.com', 'task_review', { task_id: task }), null);
});

async function openFromWorker(input: unknown) {
  const source = readFileSync(new URL('public/studio-sw.js', root), 'utf8');
  let onClick: ((event: { notification: { close(): void; data: { path?: unknown } }; waitUntil(promise: Promise<void>): void }) => void) | undefined;
  const opened: unknown[] = [];
  const self = {
    addEventListener(type: string, handler: typeof onClick) { if (type === 'notificationclick') onClick = handler; },
    clients: { openWindow: async (path: unknown) => { opened.push(path); } },
    registration: { showNotification: async () => undefined }
  };
  runInNewContext(source, { self });
  let pending: Promise<void> | undefined;
  onClick!({ notification: { close() {}, data: { path: input } }, waitUntil(promise) { pending = promise; } });
  await pending;
  return opened[0];
}

test('email, push and the service worker use the same destinations', async () => {
  const email = readFileSync(new URL('lib/owner-notifications.ts', root), 'utf8');
  const push = readFileSync(new URL('lib/owner-push.ts', root), 'utf8');

  assert.match(email, /studioLink\(notice\.kind, notice\.payload\)/);
  assert.match(email, /noticeUrl\([^)]*kind, payload/);
  assert.match(push, /path: noticePath\(delivery\.kind, delivery\.payload\)/);

  for (const path of ['/own.site', '/growth', '/brief', '/?filter=review#work-queue', `/?task=${task}#review`]) {
    assert.equal(await openFromWorker(path), path);
  }
  for (const path of ['/', `/?task=${task}`, `/?task=${task}#work-queue`, '/?task=not-a-uuid#review',
    `/?task=${task}#review&x=1`, `//evil.example/?task=${task}#review`, undefined]) {
    assert.equal(await openFromWorker(path), '/', String(path));
  }
});
