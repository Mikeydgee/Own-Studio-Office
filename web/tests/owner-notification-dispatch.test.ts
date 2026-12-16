import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { claimOwnerNotification, recordOwnerNotification, runOwnerDigest } from '../lib/owner-notification-dispatch.ts';

const digest = { id: 'notice-digest', claim_token: 'digest-lease', kind: 'daily_summary', payload: { decisions: 2, due: 1 } };
const older = { id: 'notice-older', claim_token: 'older-lease', kind: 'new_enquiry', payload: {} };
const destination = 'synthetic-owner@example.test';
const clock = { date: '2027-07-04', hour: 8 };
const fixture = (fetcher: typeof fetch) => createClient('https://loopback.invalid', 'synthetic-only-key', { global: { fetch: fetcher } });

test('the daily digest claims and acknowledges the daily summary, not an older unrelated notice', async () => {
  const claims: Array<Record<string, string>> = [];
  const acknowledged: string[] = [];
  const db = fixture(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/rpc/studio_claim_notification')) {
      const body = JSON.parse(String(init?.body));
      claims.push(body);
      return Response.json([body.only_kind === 'daily_summary' ? digest : older]);
    }
    assert.equal(init?.method, 'PATCH');
    assert.equal(url.searchParams.get('id'), 'eq.' + digest.id);
    assert.equal(url.searchParams.get('claim_token'), 'eq.' + digest.claim_token);
    assert.equal(url.searchParams.get('status'), 'eq.sending');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      status: 'sent', claim_token: null, sent_at: '2027-07-04T07:00:00.000Z'
    });
    acknowledged.push(digest.id);
    return Response.json([ { id: digest.id } ]);
  });
  const result = await runOwnerDigest(clock, { email: true, push: true }, {
    queue: async (date) => { assert.equal(date, clock.date); return true; },
    send: async (kind) => {
      const row = await claimOwnerNotification(db, destination, kind);
      assert.ok(row);
      await recordOwnerNotification(db, row, true, new Date('2027-07-04T07:00:00Z'));
      return true;
    }
  });
  assert.deepEqual(claims, [{ destination, only_kind: 'daily_summary' }]);
  assert.deepEqual(acknowledged, [digest.id]);
  assert.deepEqual(result, { status: 200, body: { queued: true, sent: true } });
});

test('a lost notification lease or unknown provider outcome is not a successful digest send', async () => {
  const db = fixture(async () => Response.json([]));
  for (const send of [
    async () => { await recordOwnerNotification(db, digest, true); return true; },
    async () => { throw new Error('provider outcome unknown'); }
  ]) {
    const result = await runOwnerDigest(clock, { email: true, push: false }, {
      queue: async () => true,
      send
    });
    assert.deepEqual(result, { status: 503, body: { ok: false, queued: true, sent: null } });
  }
});

test('a permanent refusal can be recorded only on the same sending lease', async () => {
  const db = fixture(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('id'), 'eq.' + digest.id);
    assert.equal(url.searchParams.get('claim_token'), 'eq.' + digest.claim_token);
    assert.deepEqual(JSON.parse(String(init?.body)), { status: 'expired', claim_token: null });
    return Response.json([{ id: digest.id }]);
  });
  await recordOwnerNotification(db, digest, false);
  const wrong = fixture(async () => Response.json([{ id: older.id }]));
  await assert.rejects(recordOwnerNotification(wrong, digest, false), /could not be saved/);
});

test('wrong kind or missing claim proof is refused rather than dispatched', async () => {
  for (const row of [older, { ...digest, claim_token: null }, { ...digest, claim_token: 1 }]) {
    const db = fixture(async () => Response.json([row]));
    await assert.rejects(claimOwnerNotification(db, destination, 'daily_summary'), /invalid claim/);
  }
  assert.equal(await claimOwnerNotification(fixture(async () => Response.json([])), destination, 'daily_summary'), null);
});

test('push-only queues without an email claim; wrong hour and no channels do neither', async () => {
  const events: string[] = [];
  const dependencies = {
    queue: async (day: string) => { events.push(day); return true; },
    send: async () => { events.push('send'); return true; }
  };
  assert.deepEqual(await runOwnerDigest(clock, { email: false, push: true }, dependencies),
    { status: 200, body: { queued: true, sent: false } });
  assert.deepEqual(await runOwnerDigest({ ...clock, hour: 9 }, { email: true, push: true }, dependencies),
    { status: 200, body: { queued: false } });
  assert.deepEqual(await runOwnerDigest(clock, { email: false, push: false }, dependencies),
    { status: 200, body: { queued: false } });
  assert.deepEqual(events, [clock.date]);
});

test('duplicate/no eligible work is not a failure, but a queue error cannot trigger a send', async () => {
  let sent = 0;
  const send = async () => { sent++; return false; };
  assert.deepEqual(await runOwnerDigest(clock, { email: true, push: false }, { queue: async () => false, send }),
    { status: 200, body: { queued: false, sent: false } });
  assert.deepEqual(await runOwnerDigest(clock, { email: true, push: false }, {
    queue: async () => { throw new Error('unavailable'); }, send
  }), { status: 503, body: { ok: false, queued: null, sent: false } });
  assert.equal(sent, 1);
});
