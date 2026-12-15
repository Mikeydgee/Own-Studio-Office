import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeSecurityEvent, listSecurityEvents, recordSecurityEvent, sanitizeSecurityDetail } from '../lib/security-events.ts';

test('security event detail drops tokens and raw agents and keeps only bounded keys', () => {
  const clean = sanitizeSecurityDetail({
    session: '40000000-0000-4000-8000-000000000001',
    token: 'secret-token',
    user_agent: 'Mozilla/5.0',
    count: 2,
    reason: 'line\nbreak',
    name_length: Number.NaN
  });
  assert.deepEqual(clean, { session: '40000000-0000-4000-8000-000000000001', count: 2, reason: 'linebreak' });
});

test('security event descriptions are plain and count-aware', () => {
  assert.equal(describeSecurityEvent({ event: 'passkey_added', detail: {} }), 'A passkey was added');
  assert.equal(describeSecurityEvent({ event: 'session_revoked', detail: { count: 3 } }), '3 sessions were signed out');
  assert.equal(describeSecurityEvent({ event: 'session_revoked', detail: { session: 'x' } }), 'A session was signed out');
});

test('recording and listing failures never throw to the action', async () => {
  const failing = { rpc: async () => { throw new Error('offline'); } };
  assert.equal(await recordSecurityEvent(failing, 'passkey_removed', { passkey_id: 'abc' }), false);
  assert.deepEqual(await listSecurityEvents(failing), { events: [], error: true });
  const working = { rpc: async () => ({ data: [{ id: '1', event: 'passkey_added', detail: {}, created_at: '2026-12-15T10:00:00Z' }], error: null }) };
  const listed = await listSecurityEvents(working);
  assert.equal(listed.error, false);
  assert.equal(listed.events.length, 1);
});
