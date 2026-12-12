import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { noticePath } from '../lib/notice-target.ts';

const root = new URL('../', import.meta.url);

test('a new enquiry opens growth and a weekly brief opens the brief', () => {
  assert.equal(noticePath('new_enquiry'), '/growth');
  assert.equal(noticePath('weekly_brief'), '/brief');
  assert.equal(noticePath('site_preview'), '/own.site');
});

test('a notice without its own screen opens the home page', () => {
  assert.equal(noticePath('daily_summary'), '/');
  assert.equal(noticePath('task_review'), '/');
  assert.equal(noticePath(''), '/');
  assert.equal(noticePath('not_a_kind'), '/');
});

test('email, push and the service worker use the same destinations', () => {
  const email = readFileSync(new URL('lib/owner-notifications.ts', root), 'utf8');
  const push = readFileSync(new URL('lib/owner-push.ts', root), 'utf8');
  const worker = readFileSync(new URL('public/studio-sw.js', root), 'utf8');

  assert.match(email, /noticePath\(kind\)/);
  assert.match(push, /path: noticePath\(delivery\.kind\)/);
  for (const path of ['/own.site', '/growth', '/brief']) {
    assert.ok(worker.includes(`'${path}'`), `the service worker must accept ${path}`);
  }
});
