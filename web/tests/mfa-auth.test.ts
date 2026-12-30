import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  claimFailureSlot, FAILURE_DEDUPE_MS, failureHash, passkeyFailureSubject, recordAccessFailure, releaseFailureSlot,
  resetAccessFailureThrottle
} from '../lib/access-failures.ts';
import { AUTH_LIMITS, throttleBucket } from '../lib/auth-throttle.ts';
import { MFA_LIMIT_MESSAGE, withMfaThrottle } from '../lib/mfa-attempt.ts';
import { normalizeSigninEmail, SIGNIN_EMAIL_MAX_AGE, signinEmailCookieOptions } from '../lib/signin-email.ts';

test('SP-02: MFA verify and enroll have limits and are throttled before the provider call', async () => {
  assert.ok(AUTH_LIMITS.mfaVerify.limit > 0 && AUTH_LIMITS.mfaVerify.limit <= 10);
  assert.ok(AUTH_LIMITS.mfaEnroll.limit > 0 && AUTH_LIMITS.mfaEnroll.limit <= 10);
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const uid = '10000000-0000-4000-8000-000000000001';
  const ip = '203.0.113.44';

  const limitedDb = { rpc: async (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return { data: false, error: null }; } };
  let providerCalls = 0;
  const limited = await withMfaThrottle(limitedDb, 'mfaVerify', uid, ip, async () => { providerCalls += 1; return 'ok'; });
  assert.deepEqual(limited, { ran: false, outcome: 'limited' });
  assert.equal(providerCalls, 0, 'the provider is not called once the bucket is over limit');
  assert.equal(calls[0].name, 'studio_auth_throttle_take');
  assert.equal(calls[0].args.p_limit, AUTH_LIMITS.mfaVerify.limit);
  const bucket = String(calls[0].args.p_bucket);
  assert.match(bucket, /^[0-9a-f]{40}$/);
  assert.equal(bucket.includes(uid), false, 'bucket stores no raw user id');
  assert.equal(bucket.includes(ip), false, 'bucket stores no raw IP');
  assert.equal(bucket, throttleBucket(`${uid}:${ip}`, 'mfaVerify'));

  const allowedDb = { rpc: async () => ({ data: true, error: null }) };
  const allowed = await withMfaThrottle(allowedDb, 'mfaVerify', uid, ip, async () => { providerCalls += 1; return 'ok'; });
  assert.deepEqual(allowed, { ran: true, value: 'ok' });
  assert.equal(providerCalls, 1, 'a valid attempt under the limit reaches the provider');

  // A failing throttle store fails closed for MFA rather than letting codes through.
  const brokenDb = { rpc: async () => ({ data: null, error: new Error('down') }) };
  const broken = await withMfaThrottle(brokenDb, 'mfaEnroll', uid, ip, async () => { providerCalls += 1; return 'ok'; });
  assert.deepEqual(broken, { ran: false, outcome: 'unavailable' });
  assert.equal(providerCalls, 1);
  assert.match(MFA_LIMIT_MESSAGE, /Too many attempts/);
});

test('SP-05: repeated identical failure writes are deduplicated and release on error', async () => {
  resetAccessFailureThrottle();
  const sent: unknown[] = [];
  const sender = async (args: unknown) => { sent.push(args); return { error: null }; };
  const input = { email: 'Person@Example.test', kind: 'email_code' as const, ip: '203.0.113.5' };
  assert.equal(await recordAccessFailure(input, sender), true);
  assert.equal(await recordAccessFailure(input, sender), false, 'a burst in the window writes one row');
  assert.equal(await recordAccessFailure({ ...input, kind: 'email_request' }, sender), true, 'different kinds are separate buckets');
  assert.equal(sent.length, 2);
  assert.equal(JSON.stringify(sent).includes('Person@Example.test'), false, 'only hashes are sent');
  assert.equal(JSON.stringify(sent).includes('203.0.113.5'), false);

  resetAccessFailureThrottle();
  assert.equal(await recordAccessFailure(input, async () => ({ error: new Error('down') })), false);
  const retry = await recordAccessFailure(input, sender);
  assert.equal(retry, true, 'a failed write releases the slot so a later attempt can record');
  resetAccessFailureThrottle();

  const now = 1_000_000;
  resetAccessFailureThrottle();
  const key = claimFailureSlot(input, now);
  assert.ok(key);
  assert.equal(claimFailureSlot(input, now + FAILURE_DEDUPE_MS - 1), null);
  assert.ok(claimFailureSlot(input, now + FAILURE_DEDUPE_MS));
  releaseFailureSlot(key);
  assert.ok(claimFailureSlot(input, now + 5));
  resetAccessFailureThrottle();
});

test('UI-15: the remembered sign-in email is normalized and cookie flags are short-lived', () => {
  assert.equal(normalizeSigninEmail('  Person@Example.TEST '), 'person@example.test');
  assert.equal(normalizeSigninEmail('not-an-email'), null);
  assert.equal(normalizeSigninEmail('a@b.c\nX-Injected: 1'), null);
  assert.equal(normalizeSigninEmail(''), null);
  assert.equal(normalizeSigninEmail(null), null);
  assert.equal(SIGNIN_EMAIL_MAX_AGE, 900);
  const options = signinEmailCookieOptions(true);
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, 'lax');
  assert.equal(options.secure, true);
  assert.equal(options.maxAge, 900);
  assert.equal(options.path, '/');
  assert.equal(signinEmailCookieOptions(false).secure, false);
});

test('SP-10: failed passkey verification records one deduped failure row and the action wires it', async () => {
  resetAccessFailureThrottle();
  const credential = { id: 'cred-1', rawId: 'raw-1', type: 'public-key' };
  const subject = passkeyFailureSubject(credential, 'challenge-1');
  assert.match(subject, /^passkey:cred-1$/);
  assert.match(passkeyFailureSubject({}, 'challenge-1'), /^passkey:challenge-1$/);
  const sent: Array<Record<string, unknown>> = [];
  const send = async (args: Record<string, unknown>) => { sent.push(args); return { error: null }; };
  const first = await recordAccessFailure({ subject, kind: 'passkey', ip: '203.0.113.7' }, send);
  const second = await recordAccessFailure({ subject, kind: 'passkey', ip: '203.0.113.7' }, send);
  assert.equal(first, true);
  assert.equal(second, false, 'the same failure inside the dedupe window records once');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].p_kind, 'passkey');
  assert.match(String(sent[0].p_email_hash), /^[a-f0-9]{40}$/);
  assert.equal(sent[0].p_email_hash, failureHash({ subject }));
  assert.equal(String(sent[0].p_email_hash).includes('cred-1'), false);
  resetAccessFailureThrottle();

  const source = await readFile(new URL('../app/passkey-actions.ts', import.meta.url), 'utf8');
  assert.match(source, /recordAccessFailure\(/);
  assert.match(source, /kind: 'passkey'/);
  assert.match(source, /passkeyFailureSubject\(/);
  assert.match(source, /passkeyAttemptCancelled\(/);
});
