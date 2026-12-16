import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { bookingDiaryHref, bookingDiaryPageSize, readBookingDiary } from '../lib/booking-diary.ts';
import { bookingCalendarSync } from '../lib/booking.ts';

const now = new Date('2027-01-02T12:00:00Z');
const date = (index: number) => new Date(now.getTime() + index * 60 * 60_000).toISOString();
const row = (id: number, index: number, status: 'pending' | 'confirmed' | 'cancelled' = 'confirmed') => ({
  id: String(id),
  starts_at: date(index),
  status,
  calendar_event_id: status === 'confirmed' ? `event-${id}` : null,
  calendar_move_status: null as string | null,
  calendar_cleanup_status: null,
  calendar_sync_reason: null,
  calendar_sync_at: null,
  calendar_move_at: null,
  calendar_sync_attempt_at: null,
  reschedule_status: null as string | null
});

const isRequest = (r: ReturnType<typeof row>) => r.status === 'pending'
  || (r.status === 'confirmed' && r.reschedule_status === 'requested');
const requestsFilter = '(status.eq.pending,and(status.eq.confirmed,reschedule_status.eq.requested))';
const repairsFilter = '(and(status.eq.confirmed,or(calendar_event_id.is.null,calendar_move_status.in.(failed,not_configured,pending))),and(status.eq.cancelled,calendar_event_id.not.is.null))';
const historyFilter = `(status.eq.cancelled,and(status.eq.confirmed,starts_at.lt.${now.toISOString()}))`;

function database(bookings: ReturnType<typeof row>[], failRepairCount = false, failList = false) {
  return createClient('https://db.example.test', 'fake-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/rest/v1/studio_bookings');
      assert.match(new Headers(init?.headers).get('Prefer') ?? '', /count=exact/);
      const filter = url.searchParams.get('or');
      const isHead = init?.method === 'HEAD';
      let matches;
      if (filter === requestsFilter) matches = bookings.filter(isRequest);
      else if (filter === repairsFilter) {
        if (failRepairCount && isHead) return new Response(null, { status: 400 });
        matches = bookings.filter((r) => bookingCalendarSync(r, now.getTime()).needsRepair);
      } else if (filter === historyFilter) {
        matches = bookings.filter((r) => r.status === 'cancelled' || (r.status === 'confirmed' && Date.parse(r.starts_at) < now.getTime()));
      } else {
        assert.equal(filter, null);
        assert.equal(url.searchParams.get('status'), 'eq.confirmed');
        assert.equal(url.searchParams.get('starts_at'), `gte.${now.toISOString()}`);
        matches = bookings.filter((r) => r.status === 'confirmed' && Date.parse(r.starts_at) >= now.getTime());
      }

      if (isHead) {
        assert.equal(url.searchParams.get('select'), 'id');
        assert.equal(url.searchParams.get('limit'), null);
        return new Response(null, { headers: { 'content-range': `*/${matches.length}` } });
      }
      if (failList) return Response.json({ message: 'Unavailable' }, { status: 400 });
      const order = url.searchParams.get('order');
      const ascending = filter !== historyFilter;
      assert.equal(order, ascending ? 'starts_at.asc,id.asc' : 'starts_at.desc,id.desc');
      matches.sort((a, b) => ((Date.parse(a.starts_at) - Date.parse(b.starts_at))
        || a.id.localeCompare(b.id)) * (ascending ? 1 : -1));
      const from = Number(url.searchParams.get('offset'));
      const size = Number(url.searchParams.get('limit'));
      assert.equal(size, bookingDiaryPageSize);
      const page = matches.slice(from, from + size);
      return Response.json(page, { headers: { 'content-range': `*/${matches.length}` } });
    } }
  });
}

test('old history cannot hide new requests, upcoming appointments or global calendar repairs', async () => {
  const history = Array.from({ length: 130 }, (_, i) => row(i + 1, -(i + 1)));
  const newRequest = row(200, 1, 'pending');
  const upcoming = row(201, 2);
  const reschedule = { ...row(202, 3), reschedule_status: 'requested' };
  const missedSync = { ...row(203, -300, 'cancelled'), calendar_event_id: 'orphan-event' };
  const db = database([...history, newRequest, upcoming, reschedule, missedSync]);

  const initial = await readBookingDiary(db, {}, now);
  assert.equal(initial.view, 'requests');
  assert.equal(initial.requestCount, 2);
  assert.equal(initial.repairCount, 1);
  assert.deepEqual(initial.rows.map(r => r.id), ['200', '202']);

  const future = await readBookingDiary(db, { view: 'upcoming' }, now);
  assert.deepEqual(future.rows.map(r => r.id), ['201', '202']);
  assert.equal(future.repairCount, 1);
  const repairs = await readBookingDiary(db, { view: 'sync' }, now);
  assert.deepEqual(repairs.rows.map(r => r.id), ['203']);

  const [first, second] = await Promise.all([
    readBookingDiary(db, { view: 'history' }, now),
    readBookingDiary(db, { view: 'history', page: '2' }, now)
  ]);
  assert.equal(first.total, 131);
  assert.equal(first.hasNext, true);
  assert.deepEqual(first.rows.map(r => r.id), Array.from({ length: 25 }, (_, i) => String(i + 1)));
  assert.deepEqual(second.rows.map(r => r.id), Array.from({ length: 25 }, (_, i) => String(i + 26)));
  assert.equal(bookingDiaryHref('history', 2), '/bookings?view=history&page=2#booking-diary');
});

test('a failed calendar count is unknown and does not erase the visible diary', async () => {
  const db = database([row(200, 1, 'pending')], true);
  const diary = await readBookingDiary(db, { view: '__proto__', page: '-1' }, now);
  assert.equal(diary.repairCount, null);
  assert.equal(diary.error, null);
  assert.equal(diary.view, 'requests');
  assert.equal(diary.page, 1);
  assert.equal(diary.rows[0].id, '200');
  const failed = await readBookingDiary(database([], false, true), {}, now);
  assert.ok(failed.error);
  assert.equal(failed.total, null);
});
