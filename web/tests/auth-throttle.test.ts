import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_LIMITS, clientAddress, takeAuthAttempt, throttleBucket, THROTTLE_MESSAGE, turnstileConfigured } from '../lib/auth-throttle.ts';

test('throttle buckets hash the address and action without storing the raw value', () => {
  const one = throttleBucket('203.0.113.5', 'emailRequest');
  const same = throttleBucket(' 203.0.113.5 ', 'emailRequest');
  const otherAction = throttleBucket('203.0.113.5', 'passkeyVerify');
  const otherIp = throttleBucket('198.51.100.9', 'emailRequest');
  assert.equal(one, same);
  assert.notEqual(one, otherAction);
  assert.notEqual(one, otherIp);
  assert.equal(one.includes('203.0.113.5'), false);
  assert.match(one, /^[0-9a-f]{40}$/);
  assert.match(THROTTLE_MESSAGE, /Too many attempts/);
  assert.ok(AUTH_LIMITS.emailRequest.limit <= 10);
  assert.ok(AUTH_LIMITS.mfaVerify.limit <= 10);
  assert.ok(AUTH_LIMITS.mfaEnroll.limit <= 10);
  const mfaOne = throttleBucket('203.0.113.5', 'mfaVerify');
  assert.notEqual(mfaOne, throttleBucket('203.0.113.5', 'emailVerify'));
  assert.equal(mfaOne.includes('203.0.113.5'), false);
});

test('client address reads the first forwarded address then the real address', () => {
  const headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.5, 10.0.0.1', 'x-real-ip': '10.0.0.9' };
  assert.equal(clientAddress((name) => headers[name]), '203.0.113.5');
  assert.equal(clientAddress((name) => name === 'x-real-ip' ? '10.0.0.9' : null), '10.0.0.9');
  assert.equal(clientAddress(() => undefined), 'unknown');
});

test('takeAuthAttempt limits only when the RPC says false and fails open on error', async () => {
  const limited = { rpc: async () => ({ data: false, error: null }) };
  const allowed = { rpc: async () => ({ data: true, error: null }) };
  const broken = { rpc: async () => ({ data: null, error: new Error('down') }) };
  const thrown = { rpc: async () => { throw new Error('offline'); } };
  assert.equal(await takeAuthAttempt(limited, 'emailRequest', '203.0.113.5'), 'limited');
  assert.equal(await takeAuthAttempt(allowed, 'emailRequest', '203.0.113.5'), 'allowed');
  assert.equal(await takeAuthAttempt(broken, 'passkeyVerify', '203.0.113.5'), 'unavailable');
  assert.equal(await takeAuthAttempt(thrown, 'passkeyVerify', '203.0.113.5'), 'unavailable');
  assert.equal(turnstileConfigured(''), false);
  assert.equal(turnstileConfigured('secret'), true);
});
