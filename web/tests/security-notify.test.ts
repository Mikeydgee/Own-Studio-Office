import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noticeBucket, securityNoticeCopy } from '../lib/security-notify.ts';

test('security notice copy names the event, London time and device without secrets', () => {
  const [subject, text] = securityNoticeCopy(
    'passkey_added',
    { device: 'Chrome on macOS' },
    new Date('2026-12-15T10:00:00Z')
  );
  assert.match(subject, /passkey was added/i);
  assert.match(text, /15 Dec 2026/);
  assert.match(text, /Chrome on macOS/);
  assert.match(text, /If this was not you/);
  assert.doesNotMatch(text, /token|cookie|secret/i);
});

test('security notice copy handles bulk session counts and every event', () => {
  const [, bulk] = securityNoticeCopy('sessions_revoked', { count: 3 }, new Date('2026-12-15T10:00:00Z'));
  assert.match(bulk, /3 sessions ended/);
  for (const event of ['session_revoked', 'passkey_renamed', 'passkey_removed'] as const) {
    const [subject, text] = securityNoticeCopy(event);
    assert.ok(subject.length > 5);
    assert.ok(text.length > 20);
  }
});

test('notice dedupe bucket stays constant inside five minutes and changes after', () => {
  const start = Math.floor(1_700_000_000_000 / 300_000) * 300_000;
  assert.equal(noticeBucket(start), noticeBucket(start + 4 * 60_000 + 59_000));
  assert.notEqual(noticeBucket(start), noticeBucket(start + 5 * 60_000));
});
