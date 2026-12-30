import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertEventKey, errorClass, failureBucket, SECURITY_ALERT_THRESHOLD, SECURITY_ALERT_WINDOW_SECONDS } from '../lib/security-alerts.ts';

test('security failure buckets are hashes and never contain raw values', () => {
  const bucket = failureBucket('passkey', 'sign_in_options');
  assert.equal(bucket, failureBucket('passkey', 'sign_in_options'));
  assert.notEqual(bucket, failureBucket('session', 'sign_in_options'));
  assert.equal(bucket.includes('passkey'), false);
  assert.match(bucket, /^[0-9a-f]{48}$/);
  assert.equal(SECURITY_ALERT_THRESHOLD, 5);
  assert.equal(SECURITY_ALERT_WINDOW_SECONDS, 600);
});

test('error classes are short codes, never raw messages', () => {
  assert.equal(errorClass(new TypeError('secret detail')), 'TypeError');
  assert.equal(errorClass({ code: 'rpc_failed!' }), 'rpc_failed');
  assert.equal(errorClass('plain text'), 'string');
});

test('alert event key is stable within the alert window and unique per window', () => {
  const now = 1_700_000_000_000;
  assert.equal(alertEventKey('bucket', now), alertEventKey('bucket', now + 1000));
  assert.notEqual(alertEventKey('bucket', now), alertEventKey('bucket', now + SECURITY_ALERT_WINDOW_SECONDS * 1000));
});
