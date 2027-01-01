import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { noticeLabel, noticePath, noticeUrl } from '../lib/notice-target.ts';

const root = new URL('../', import.meta.url);
const task = '10000000-0000-4000-8000-0000000000aa';
const enquiry = '20000000-0000-4000-8000-0000000000bb';
const project = '30000000-0000-4000-8000-0000000000cc';

test('each notice kind opens the screen or anchor it names', () => {
  assert.equal(noticePath('new_enquiry'), '/enquiries');
  assert.equal(noticePath('weekly_brief'), '/brief');
  assert.equal(noticePath('site_preview'), '/own.site');
  assert.equal(noticePath('security_alert'), '/security');
  assert.equal(noticePath('worker_failed'), '/integrations#sync-health');
  assert.equal(noticePath('usage_near_cap'), '/integrations#usage');
  assert.equal(noticePath('usage_cap'), '/integrations#usage');
  assert.equal(noticePath('mail_attention'), '/integrations#email-delivery');
  assert.equal(noticePath('daily_summary'), '/');
  assert.equal(noticePath('response_alert'), '/enquiries');
  assert.equal(noticePath('client_decision'), '/projects');
});

test('task notices open the exact task from the payload or the event key', () => {
  assert.equal(noticePath('task_review', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('task_failed', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('outcome_failed', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('task_review', {}, `review:${task}`), `/?task=${task}#review`);
  assert.equal(noticePath('task_failed', {}, `failed:${task}`), `/?task=${task}#review`);
  assert.equal(noticePath('outcome_failed', {}, `chat-outcome:${task}`), `/?task=${task}#review`);
  assert.equal(noticePath('task_review'), '/?filter=review#work-queue');
  for (const bad of ['', 'not-a-uuid', `${task}#review`, `${task}/../evil`, '../task', 42, null]) {
    assert.equal(noticePath('task_review', { task_id: bad }), '/?filter=review#work-queue', String(bad));
    assert.equal(noticePath('task_failed', { task_id: bad }), '/?filter=review#work-queue', String(bad));
  }
});

test('a new enquiry opens that enquiry from the payload or the event key', () => {
  assert.equal(noticePath('new_enquiry', { enquiry_id: enquiry }), `/enquiries?enquiry=${enquiry}#enquiry-detail`);
  assert.equal(noticePath('new_enquiry', {}, `enquiry:${enquiry}`), `/enquiries?enquiry=${enquiry}#enquiry-detail`);
  assert.equal(noticePath('new_enquiry', {}, 'enquiry:bad'), '/enquiries');
});

test('a response alert and a client decision open their exact record', () => {
  assert.equal(noticePath('response_alert', { enquiry_id: enquiry }), `/enquiries?enquiry=${enquiry}#response-panel`);
  assert.equal(noticePath('response_alert', { enquiry_id: 'not-an-id' }), '/enquiries');
  assert.equal(noticePath('client_decision', { project_id: project }), `/projects/${project}#client-portal`);
  assert.equal(noticePath('client_decision', { project_id: 'not-an-id' }), '/projects');
});

test('a notice without its own screen opens the home page', () => {
  assert.equal(noticePath('daily_summary'), '/');
  assert.equal(noticePath(''), '/');
  assert.equal(noticePath('not_a_kind'), '/');
});

test('notice labels say where the link opens', () => {
  assert.equal(noticeLabel('task_review'), 'Open the task');
  assert.equal(noticeLabel('new_enquiry'), 'Open the enquiry');
  assert.equal(noticeLabel('weekly_brief'), 'Open the brief');
  assert.equal(noticeLabel('daily_summary'), 'Open Studio Desk');
  assert.equal(noticeLabel('security_alert'), 'Open Security');
  assert.equal(noticeLabel('client_decision'), 'Open the project');
});

test('the notice URL keeps the Desk base path, query and hash', () => {
  assert.equal(noticeUrl('https://desk.example', 'task_review', { task_id: task }), `https://desk.example/?task=${task}#review`);
  assert.equal(noticeUrl('https://desk.example/studio/', 'weekly_brief'), 'https://desk.example/studio/brief');
  assert.equal(noticeUrl('https://desk.example/studio', 'worker_failed'), 'https://desk.example/studio/integrations#sync-health');
  assert.equal(noticeUrl('https://desk.example/studio/', 'daily_summary'), 'https://desk.example/studio/');
  assert.equal(noticeUrl('https://desk.example.com/desk', 'daily_summary'), 'https://desk.example.com/desk');
  assert.equal(noticeUrl('http://desk.example', 'weekly_brief'), null);
  assert.equal(noticeUrl('http://desk.example.com', 'task_review', { task_id: task }), null);
  assert.equal(noticeUrl('not a url', 'weekly_brief'), null);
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

test('email, push and the service worker use the same exact destinations', async () => {
  const email = readFileSync(new URL('lib/owner-notifications.ts', root), 'utf8');
  const push = readFileSync(new URL('lib/owner-push.ts', root), 'utf8');
  const worker = readFileSync(new URL('public/studio-sw.js', root), 'utf8');

  assert.match(email, /noticeUrl\(process\.env\.STUDIO_DESK_URL \?\? '', kind, payload, eventKey\)/);
  assert.match(email, /studioLink\(notice\.kind, notice\.payload, notice\.event_key\)/);
  assert.match(push, /noticePath\(delivery\.kind, delivery\.payload, eventKey\)/);
  for (const path of ['/own.site', '/brief', '/enquiries', '/security', '/?filter=review#work-queue', '/projects',
    '/integrations#sync-health', '/integrations#usage', '/integrations#email-delivery']) {
    assert.ok(worker.includes(`'${path}'`), `the service worker must accept ${path}`);
  }

  for (const path of ['/own.site', '/growth', '/brief', '/?filter=review#work-queue', `/?task=${task}#review`,
    `/enquiries?enquiry=${enquiry}#enquiry-detail`, `/enquiries?enquiry=${enquiry}#response-panel`,
    `/projects/${project}#client-portal`, '/projects']) {
    assert.equal(await openFromWorker(path), path);
  }
  for (const path of ['/', `/?task=${task}`, `/?task=${task}#work-queue`, '/?task=not-a-uuid#review',
    `/?task=${task}#review&x=1`, `//evil.example/?task=${task}#review`, '/enquiries?enquiry=bad#enquiry-detail',
    '/projects/not-a-uuid#client-portal', undefined]) {
    assert.equal(await openFromWorker(path), '/', String(path));
  }
  assert.match(worker, /#review\$/);
  assert.match(worker, /#enquiry-detail\$/);
  assert.match(worker, /#response-panel\$/);
  assert.match(worker, /#client-portal\$/);
});
