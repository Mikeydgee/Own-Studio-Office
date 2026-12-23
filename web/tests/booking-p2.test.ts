import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  BOOKING_SERVICES, bookingProblem, bookingSlots, slotIsAllowed, type BookingInput
} from '../lib/booking.ts';
import { parseBookingApiInput, parseRescheduleApiInput } from '../lib/booking-api-contract.ts';
import {
  formatClosureDay, isClosureDate, loadBookingClosures, normalizeClosureDates
} from '../lib/booking-closures.ts';
import { readBookingAvailability } from '../lib/booking-availability-core.ts';
import {
  BOOKING_THROTTLE, bookingClientIp, bookingThrottleBucket, pendingBookingRoom, takeBookingAttempt
} from '../lib/booking-throttle.ts';
import { bookingTokenHash, newBookingToken, signedBookingToken, verifyBookingToken } from '../lib/booking-token.ts';
import { englandWalesHolidays } from '../lib/uk-bank-holidays.ts';

const holidayClosures = [
  '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28',
  '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02',
  '2027-01-03', '2027-01-04'
];

test('J-14 owner closures remove every closed day from slots, validation and API', () => {
  const now = new Date('2026-12-22T09:00:00Z');
  const slots = bookingSlots(now, 14, holidayClosures);
  const starts = slots.map((slot) => slot.start);
  assert.ok(starts.includes('2026-12-22T14:00:00.000Z'));
  for (const closed of [
    '2026-12-24T10:00:00.000Z', '2026-12-24T14:00:00.000Z',
    '2026-12-25T10:00:00.000Z', '2026-12-28T10:00:00.000Z', '2026-12-29T10:00:00.000Z',
    '2026-12-31T14:00:00.000Z', '2027-01-01T10:00:00.000Z', '2027-01-04T10:00:00.000Z'
  ]) {
    assert.ok(!starts.includes(closed), `${closed} must not be offered`);
    assert.equal(slotIsAllowed(closed, now, holidayClosures), false, `${closed} must be refused`);
  }
  const input: BookingInput = {
    name: 'Alex Sample', email: 'alex@example.com', phone: '', kind: 'consultation',
    slot: '2026-12-24T10:00:00.000Z', notes: ''
  };
  assert.match(bookingProblem(input, now, holidayClosures) ?? '', /available/i);

  const api = parseBookingApiInput({
    name: 'Alex Sample', email: 'alex@example.com', kind: 'consultation', starts_at: '2026-12-24T10:00:00.000Z'
  }, now, holidayClosures);
  assert.equal(api.ok, false);
  if (!api.ok) assert.equal(api.problem.field, 'starts_at');
  const reschedule = parseRescheduleApiInput({ starts_at: '2026-12-24T10:00:00.000Z' }, now, holidayClosures);
  assert.equal(reschedule.ok, false);

  // On 23 December the window reaches 5 January, the first open day again.
  const nextDay = new Date('2026-12-23T09:00:00Z');
  const later = bookingSlots(nextDay, 14, holidayClosures).map((slot) => slot.start);
  assert.ok(later.includes('2026-12-23T14:00:00.000Z'));
  assert.ok(later.includes('2027-01-05T10:00:00.000Z'));
  assert.ok(later.includes('2027-01-05T14:00:00.000Z'));
  assert.ok(later.every((start) => start >= '2026-12-23T14:00:00.000Z'));
  assert.equal(slotIsAllowed('2027-01-05T10:00:00.000Z', nextDay, holidayClosures), true);

  // Without closures the bank holiday rule alone still works.
  assert.ok(bookingSlots(now).some((slot) => slot.start === '2026-12-24T10:00:00.000Z'));
});

test('owner closure dates are validated, formatted and read with a failure state', async () => {
  assert.equal(isClosureDate('2026-12-24'), true);
  assert.equal(isClosureDate('2026-02-31'), false);
  assert.equal(isClosureDate('24/12/2026'), false);
  assert.deepEqual(normalizeClosureDates([2026, '2026-12-24', 'bad', '2026-12-24']), ['2026-12-24']);
  assert.equal(formatClosureDay('2026-12-24'), 'Thu, 24 Dec 2026');

  const rows = [{ closed_on: '2026-12-24', note: 'Closed' }, { closed_on: 'not-a-date', note: null }];
  const ok = await loadBookingClosures({ from: () => thenable({ data: rows, error: null }) });
  assert.equal(ok.unavailable, false);
  assert.deepEqual(ok.dates, ['2026-12-24']);
  assert.equal(ok.closures[0].note, 'Closed');

  const failed = await loadBookingClosures({ from: () => thenable({ data: null, error: { message: 'down' } }) });
  assert.equal(failed.unavailable, true);
  assert.deepEqual(failed.dates, []);

  const thrown = await loadBookingClosures({ from: () => { throw new Error('offline'); } });
  assert.equal(thrown.unavailable, true);
});

test('SEC-03 booking attempts use hashed buckets and fail closed', async () => {
  const bucket = bookingThrottleBucket('ip', '203.0.113.9');
  assert.match(bucket, /^booking-ip-[a-f0-9]{64}$/);
  assert.equal(bucket.includes('203.0.113.9'), false);
  assert.equal(bucket, bookingThrottleBucket('ip', ' 203.0.113.9 '));
  assert.ok(bucket.length <= 128);
  const emailBucket = bookingThrottleBucket('email', 'Alex@Example.com');
  assert.match(emailBucket, /^booking-email-[a-f0-9]{64}$/);
  assert.equal(emailBucket.includes('alex@example.com'), false);

  assert.equal(bookingClientIp((name) => name === 'x-forwarded-for' ? '198.51.100.4, 10.0.0.1' : null), '198.51.100.4');
  assert.equal(bookingClientIp((name) => name === 'x-real-ip' ? '198.51.100.5' : null), '198.51.100.5');
  assert.equal(bookingClientIp(() => null), 'unknown');

  const calls: { name: string; args?: Record<string, unknown> }[] = [];
  const allow = { rpc: (name: string, args?: Record<string, unknown>) => { calls.push({ name, args }); return Promise.resolve({ data: true, error: null }); } };
  assert.equal(await takeBookingAttempt(allow, { ip: '198.51.100.4', email: 'alex@example.com' }), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].name, 'studio_auth_throttle_take');
  assert.equal(JSON.stringify(calls).includes('198.51.100.4'), false);
  assert.equal(JSON.stringify(calls).includes('alex@example.com'), false);
  assert.equal(calls[0].args?.p_limit, BOOKING_THROTTLE.ipLimit);
  assert.equal(calls[1].args?.p_limit, BOOKING_THROTTLE.emailLimit);

  const limited = { rpc: () => Promise.resolve({ data: false, error: null }) };
  assert.equal(await takeBookingAttempt(limited, { ip: '198.51.100.4', email: 'alex@example.com' }), false);
  const broken = { rpc: () => Promise.resolve({ data: null, error: { message: 'rpc missing' } }) };
  assert.equal(await takeBookingAttempt(broken, { ip: '198.51.100.4', email: 'alex@example.com' }), false);
  const throws = { rpc: () => { throw new Error('offline'); } };
  assert.equal(await takeBookingAttempt(throws, { ip: '198.51.100.4', email: 'alex@example.com' }), false);
});

test('SEC-03 pending requests are capped per email window', async () => {
  const filters: [string, unknown][] = [];
  const db = (count: number | null, error: unknown = null) => {
    const builder: any = {
      select: () => builder,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return builder; },
      gte: (column: string, value: unknown) => { filters.push([column, value]); return builder; },
      then: (resolve: any, reject: any) => Promise.resolve({ count, error }).then(resolve, reject)
    };
    return { from: () => builder };
  };
  const now = new Date('2026-12-23T09:00:00Z');
  assert.equal(await pendingBookingRoom(db(2), 'Alex@Example.com', now), 'ok');
  assert.equal(await pendingBookingRoom(db(BOOKING_THROTTLE.pendingLimit), 'alex@example.com', now), 'limit');
  assert.equal(await pendingBookingRoom(db(null, { message: 'down' }), 'alex@example.com', now), 'unavailable');
  assert.equal(await pendingBookingRoom(db(null, null), 'alex@example.com', now), 'unavailable');
  assert.ok(filters.some(([column, value]) => column === 'email' && value === 'alex@example.com'));
  assert.ok(filters.some(([column, value]) => column === 'status' && value === 'pending'));
  assert.ok(filters.some(([column, value]) => column === 'created_at' && value === '2026-12-22T09:00:00.000Z'));
});

test('GR-10 SQL booking bank-holiday helper lists the same dates as the shared TS list', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261223010200_booking_token_hash.sql', import.meta.url), 'utf8');
  const start = sql.indexOf('is_booking_closed_day');
  const end = sql.indexOf('revoke all on function studio_private.is_booking_closed_day');
  assert.ok(start > 0 && end > start);
  const sqlDates = [...sql.slice(start, end).matchAll(/date '(\d{4}-\d{2}-\d{2})'/g)].map((match) => match[1]).sort();
  assert.deepEqual(sqlDates, [...englandWalesHolidays].sort());
});

test('SEC-04 booking tokens are stored and compared as a hash', () => {
  const raw = newBookingToken();
  assert.match(raw, /^[a-f0-9]{64}$/);
  assert.match(bookingTokenHash(raw), /^[a-f0-9]{64}$/);
  assert.notEqual(bookingTokenHash(raw), raw);
  const secret = 'booking-link-test-secret';
  const signed = signedBookingToken(raw, secret);
  assert.equal(verifyBookingToken(signed, secret), raw);
  assert.equal(verifyBookingToken(signed.replace(raw.slice(0, 8), '00000000'), secret), null);
});

test('GR-10 booking services carry the visit durations shown on /book', () => {
  assert.deepEqual(BOOKING_SERVICES.map((service) => [service.kind, service.duration_minutes]), [
    ['consultation', 30], ['site_visit', 60]
  ]);
});

test('PERF-11 the diary and calendar read at the same time and a slow calendar still returns slots', async () => {
  const now = new Date('2027-02-01T09:00:00Z');
  const slots = bookingSlots(now, 14);
  assert.ok(slots.length > 0);
  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const started = performance.now();
  const parallel = await readBookingAvailability(slots, {
    calendarConfig: { connector: 'test', calendar: 'test', owner: 'owner' },
    readDiary: async () => { await delay(60); return { data: [], error: null }; },
    busy: async () => { await delay(60); return []; },
    calendarTimeoutMs: 500
  });
  const elapsed = performance.now() - started;
  assert.equal(parallel.diary, 'ok');
  assert.equal(parallel.calendar, 'checked');
  assert.equal(parallel.available.length, slots.length);
  assert.ok(elapsed < 115, `diary and calendar should overlap, took ${Math.round(elapsed)} ms`);

  const hanging = await readBookingAvailability(slots, {
    calendarConfig: { connector: 'test' },
    readDiary: async () => ({ data: [{ starts_at: slots[0].start }], error: null }),
    busy: () => new Promise(() => {}),
    calendarTimeoutMs: 30
  });
  assert.equal(hanging.diary, 'ok');
  assert.equal(hanging.calendar, 'unavailable');
  assert.equal(hanging.available.length, slots.length - 1);

  const failed = await readBookingAvailability(slots, {
    calendarConfig: { connector: 'test' },
    readDiary: async () => ({ data: [], error: null }),
    busy: async () => { throw new Error('calendar down'); },
    calendarTimeoutMs: 100
  });
  assert.equal(failed.calendar, 'unavailable');
  assert.equal(failed.available.length, slots.length);

  const diaryDown = await readBookingAvailability(slots, {
    calendarConfig: null,
    readDiary: async () => ({ data: null, error: { message: 'down' } })
  });
  assert.equal(diaryDown.diary, 'unavailable');
  assert.deepEqual(diaryDown.available, []);

  const diaryThrew = await readBookingAvailability(slots, {
    calendarConfig: null,
    readDiary: async () => { throw new Error('offline'); }
  });
  assert.equal(diaryThrew.diary, 'unavailable');
  assert.deepEqual(diaryThrew.available, []);

  const noCalendar = await readBookingAvailability(slots, {
    calendarConfig: null,
    readDiary: async () => ({ data: [], error: null })
  });
  assert.equal(noCalendar.calendar, 'not_configured');
  assert.equal(noCalendar.available.length, slots.length);
});

test('PERF-11 busy calendar spans still remove clashing slots', async () => {
  const now = new Date('2027-02-01T09:00:00Z');
  const slots = bookingSlots(now, 14);
  const busy = [{ start: slots[0].start, end: new Date(Date.parse(slots[0].start) + 3_600_000).toISOString() }];
  const result = await readBookingAvailability(slots, {
    calendarConfig: { connector: 'test' },
    readDiary: async () => ({ data: [], error: null }),
    busy: async () => busy,
    calendarTimeoutMs: 100
  });
  assert.equal(result.calendar, 'checked');
  assert.equal(result.available.length, slots.length - 1);
  assert.ok(!result.available.some((slot) => slot.start === slots[0].start));
});

test('J-14/SEC-03/SEC-04 SQL: closures, throttle grant and the by-id reschedule helper', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table auth.users (id uuid primary key);
      create table auth.sessions (
        id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
      );
      create function auth.jwt() returns jsonb language sql stable as $$
        select current_setting('request.jwt.claims', true)::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable as $$
        select (auth.jwt()->>'sub')::uuid
      $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant select on auth.sessions to service_role;
    `);
    const directory = new URL('../supabase/migrations/', import.meta.url);
    const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
    for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));

    const closures = (await db.query<{ closed_on: string }>(
      "select closed_on::text as closed_on from studio_booking_closures where closed_on between '2026-12-24' and '2027-01-04'"
    )).rows;
    assert.equal(closures.length, 12, 'the owner closure period covers 24 Dec to 4 Jan inclusive');

    // SEC-03: the booking action throttles with the service-role client.
    await db.exec('set role service_role');
    const throttle = await db.query<{ allowed: boolean }>(
      "select studio_auth_throttle_take('booking-ip-test-bucket-0001', 10, 600) as allowed"
    );
    assert.equal(throttle.rows[0].allowed, true);

    // Pick the next open weekday at 10:00 London for a reschedule request.
    const closedDays = (await db.query<{ closed_on: string }>(
      'select closed_on::text as closed_on from studio_booking_closures'
    )).rows.map((row) => row.closed_on);
    let day = '';
    for (let offset = 3; offset < 20 && !day; offset += 1) {
      const candidate = new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
      const weekday = new Date(`${candidate}T12:00:00Z`).getUTCDay();
      if (weekday === 0 || weekday === 6 || closedDays.includes(candidate)) continue;
      day = candidate;
    }
    assert.ok(day, 'an open future day exists');
    const slot = new Date((await db.query<{ slot: string | Date }>(
      "select (($1::date + time '10:00') at time zone 'Europe/London') as slot", [day]
    )).rows[0].slot).toISOString();
    const hash = bookingTokenHash('a'.repeat(64));
    const inserted = await db.query<{ id: string }>(
      `insert into studio_bookings (name,email,kind,starts_at,status,manage_token_hash,manage_token_expires_at)
       values ('Reschedule Test','reschedule@example.com','consultation',$1,'confirmed',$2,now()+interval '30 days') returning id`,
      [new Date(Date.now() + 86_400_000).toISOString(), hash]
    );
    const booking = inserted.rows[0].id;
    const outcome = await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule_by_id($1,$2) as outcome', [booking, slot]
    );
    assert.equal(outcome.rows[0].outcome, 'requested');
    assert.equal((await db.query<{ manage_token_hash: string }>(
      'select manage_token_hash from studio_bookings where id=$1', [booking]
    )).rows[0].manage_token_hash, hash, 'the client manage token is not rotated');
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_tasks where source_event=$1', [`booking-reschedule:${booking}`]
    )).rows[0].count, 1);

    // An anonymous caller cannot use the service-role helper.
    await db.exec('reset role');
    await db.exec('set role anon');
    await assert.rejects(
      db.query('select studio_booking_request_reschedule_by_id($1,$2)', [booking, slot]),
      /permission denied/
    );
  } finally {
    await db.close();
  }
});

function thenable<T>(value: T) {
  const builder: any = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    then: (resolve: any, reject: any) => Promise.resolve(value).then(resolve, reject)
  };
  return builder;
}
