import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { noticeLabel, noticePath, noticeUrl } from '../lib/notice-target.ts';

const root = new URL('../', import.meta.url);
const task = '10000000-0000-4000-8000-0000000000aa';
const enquiry = '20000000-0000-4000-8000-0000000000bb';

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
});

test('task notices open the exact task from the payload or the event key', () => {
  assert.equal(noticePath('task_review', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('task_failed', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('outcome_failed', { task_id: task }), `/?task=${task}#review`);
  assert.equal(noticePath('task_review', {}, `review:${task}`), `/?task=${task}#review`);
  assert.equal(noticePath('task_failed', {}, `failed:${task}`), `/?task=${task}#review`);
  assert.equal(noticePath('outcome_failed', {}, `chat-outcome:${task}`), `/?task=${task}#review`);
  assert.equal(noticePath('task_review'), '/?filter=review#work-queue');
  assert.equal(noticePath('task_review', { task_id: 'not-a-task' }), '/?filter=review#work-queue');
});

test('a new enquiry opens that enquiry from the payload or the event key', () => {
  assert.equal(noticePath('new_enquiry', { enquiry_id: enquiry }), `/enquiries?enquiry=${enquiry}#enquiry-detail`);
  assert.equal(noticePath('new_enquiry', {}, `enquiry:${enquiry}`), `/enquiries?enquiry=${enquiry}#enquiry-detail`);
  assert.equal(noticePath('new_enquiry', {}, 'enquiry:bad'), '/enquiries');
});

test('a notice without its own screen opens the home page', () => {
  assert.equal(noticePath(''), '/');
  assert.equal(noticePath('not_a_kind'), '/');
  assert.equal(noticeLabel('task_review'), 'Open the task');
  assert.equal(noticeLabel('new_enquiry'), 'Open the enquiry');
  assert.equal(noticeLabel('weekly_brief'), 'Open the brief');
  assert.equal(noticeLabel('daily_summary'), 'Open Studio Desk');
});

test('the notice URL keeps the Desk base path, query and hash', () => {
  assert.equal(noticeUrl('https://desk.example', 'task_review', { task_id: task }), `https://desk.example/?task=${task}#review`);
  assert.equal(noticeUrl('https://desk.example/studio/', 'weekly_brief'), 'https://desk.example/studio/brief');
  assert.equal(noticeUrl('https://desk.example/studio', 'worker_failed'), 'https://desk.example/studio/integrations#sync-health');
  assert.equal(noticeUrl('https://desk.example/studio/', 'daily_summary'), 'https://desk.example/studio/');
  assert.equal(noticeUrl('http://desk.example', 'weekly_brief'), null);
  assert.equal(noticeUrl('not a url', 'weekly_brief'), null);
});

test('email, push and the service worker use the same exact destinations', () => {
  const email = readFileSync(new URL('lib/owner-notifications.ts', root), 'utf8');
  const push = readFileSync(new URL('lib/owner-push.ts', root), 'utf8');
  const worker = readFileSync(new URL('public/studio-sw.js', root), 'utf8');

  assert.match(email, /noticeUrl\(process\.env\.STUDIO_DESK_URL \?\? '', kind, payload, eventKey\)/);
  assert.match(email, /studioLink\(notice\.kind, notice\.payload, notice\.event_key\)/);
  assert.match(push, /noticePath\(delivery\.kind, delivery\.payload, eventKey\)/);
  for (const path of ['/own.site', '/brief', '/enquiries', '/security', '/?filter=review#work-queue',
    '/integrations#sync-health', '/integrations#usage', '/integrations#email-delivery']) {
    assert.ok(worker.includes(`'${path}'`), `the service worker must accept ${path}`);
  }
  assert.match(worker, /#review\$/);
  assert.match(worker, /#enquiry-detail\$/);
});
