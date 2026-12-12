import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mailRetryNoticeOk, mailRetryNotices } from '../lib/mail-retry.ts';

test('a duplicate retry says plainly that the email is already sent', () => {
  assert.equal(mailRetryNotices['retry-already-sent'], 'This email is already sent. No second copy was sent.');
  assert.equal(mailRetryNoticeOk('retry-already-sent'), true);
  assert.equal(mailRetryNoticeOk('retry-sent'), true);
  assert.equal(mailRetryNoticeOk('retry-unavailable'), false);
});
