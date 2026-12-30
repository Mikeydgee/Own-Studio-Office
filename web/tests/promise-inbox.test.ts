import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { dueFollowups, heldClientMail } from '../lib/promise-inbox.ts';
import { followupBuckets } from '../lib/followups.ts';

test('due follow-ups use their own date/status query, independent of hundreds of closed items', async () => {
  const rows = [
    ...Array.from({ length: 302 }, (_, id) => ({ id, status: 'closed', due_on: '2026-01-01' })),
    { id: 1000, status: 'open', due_on: '2026-12-16' }
  ];
  const db = createClient('https://fixture.example.test', 'synthetic', {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/rest/v1/studio_followups');
      assert.equal(url.searchParams.get('status'), 'eq.open');
      assert.equal(url.searchParams.get('due_on'), 'lte.2026-12-16');
      assert.equal(url.searchParams.get('limit'), '25');
      const selected = rows.filter(row => row.status === 'open' && row.due_on <= '2026-12-16');
      return Response.json(selected, { headers: { 'content-range': `*/${selected.length}` } });
    } }
  });
  const result = await dueFollowups(db, '2026-12-16', 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.data?.map(row => row.id), [1000]);
});

test('a held-mail read failure is unknown, not zero', async () => {
  const db = createClient('https://fixture.example.test', 'synthetic', {
    auth: { persistSession: false }, global: { fetch: async () => Response.json({}, { status: 400 }) }
  });
  assert.equal(await heldClientMail(db), null);
});

test('a queued or held follow-up is not confirmed contact', () => {
  const rows = [
    { id: 'queued', status: 'contacted', message_status: 'queued' },
    { id: 'held', status: 'contacted', message_status: 'attention' },
    { id: 'manual', status: 'contacted', message_status: 'none' }
  ] as Parameters<typeof followupBuckets>[0];
  assert.deepEqual(followupBuckets(rows, '2026-12-16').contacted.map(row => row.id), ['manual']);
});

test('promise exceptions include a missed worker window and stale send leases', async () => {
  const db = createClient('https://fixture.example.test', 'synthetic', {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const filter = new URL(String(input)).searchParams.get('or') ?? '';
      assert.equal(init?.method, 'HEAD');
      assert.match(filter, /status.eq.queued,approved_at.lt.2026-12-16T08:36:00.000Z/);
      assert.match(filter, /status.eq.sending,or\(claimed_at.is.null,claimed_at.lt.2026-12-16T08:56:00.000Z\)/);
      return new Response(null, { headers: { 'content-range': '*/2' } });
    } }
  });
  assert.equal(await heldClientMail(db, new Date('2026-12-16T09:00:00Z')), 2);
});
