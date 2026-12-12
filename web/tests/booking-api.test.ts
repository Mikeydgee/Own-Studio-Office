import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOOKING_SERVICES, bookingSlots, bookingSlotsBetween, bookingService } from '../lib/booking.ts';
import {
  API_ROUTE_SCOPES, API_SCOPES, API_TOKEN_PATTERN, bearerToken, hasScope, tokenHint
} from '../lib/api-tokens.ts';
import {
  IDEMPOTENCY_KEY_HEADER, idempotencyPayloadHash, rateLimitHeaders, readIdempotencyKey,
  withIdempotentReplay, type IdempotencyDraft, type IdempotencyRow, type IdempotencyStore
} from '../lib/api-idempotency.ts';
import {
  bookingApiError, bookingApiRescheduleView, bookingApiService, bookingApiSlot, bookingApiView,
  bookingRescheduleError, parseAvailabilityQuery, parseBookingApiInput, parseRescheduleApiInput,
  type BookingApiSource
} from '../lib/booking-api-contract.ts';

const token = `studio_${'a'.repeat(64)}`;
const source: BookingApiSource = {
  id: '10000000-0000-4000-8000-000000000010',
  status: 'confirmed',
  kind: 'consultation',
  starts_at: '2026-12-18T14:00:00.000Z',
  created_at: '2026-12-12T09:00:00.000Z',
  calendar_event_id: 'evt_123',
  cancelled_via: null,
  calendar_sync_at: '2026-12-12T09:05:00.000Z',
  calendar_move_at: null
};

test('API tokens have one documented format and route scopes stay separate', () => {
  assert.equal(API_TOKEN_PATTERN.test(token), true);
  assert.equal(API_TOKEN_PATTERN.test('studio_' + 'A'.repeat(64)), false);
  assert.equal(API_TOKEN_PATTERN.test('studio_' + 'a'.repeat(63)), false);
  assert.deepEqual(API_ROUTE_SCOPES, {
    list: 'bookings:read', read: 'bookings:read',
    create: 'bookings:create', cancel: 'bookings:cancel', reschedule: 'bookings:reschedule',
    services: 'services:read', availability: 'availability:read'
  });
  assert.deepEqual(Object.keys(API_SCOPES), [
    'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
    'services:read', 'availability:read'
  ]);
  assert.equal(hasScope(['bookings:reschedule'], 'bookings:reschedule'), true);
  assert.equal(hasScope(['bookings:read', 'services:read'], 'bookings:reschedule'), false);
  assert.equal(hasScope(['bookings:read'], 'bookings:read'), true);
  assert.equal(hasScope(['bookings:read'], 'bookings:create'), false);
  assert.equal(hasScope(['bookings:create'], 'bookings:read'), false);
  assert.equal(hasScope(['bookings:cancel'], 'bookings:cancel'), true);
});

test('idempotency keys are optional, bounded and payload-sensitive', () => {
  const read = (key?: string) => readIdempotencyKey(new Request('https://desk.example/api/v1/bookings', {
    headers: key === undefined ? {} : { [IDEMPOTENCY_KEY_HEADER]: key }
  }));
  assert.deepEqual(read(), { present: false });
  assert.deepEqual(read('retry-123'), { present: true, key: 'retry-123' });
  for (const invalid of ['', 'has space', 'x'.repeat(256)]) {
    const result = read(invalid);
    assert.equal(result.present, true);
    assert.ok('problem' in result);
  }

  const first = idempotencyPayloadHash('{"name":"Ada","email":"ada@example.com"}');
  const reordered = idempotencyPayloadHash('{ "email": "ada@example.com", "name": "Ada" }');
  assert.equal(first, reordered);
  assert.notEqual(first, idempotencyPayloadHash('{"name":"Grace","email":"ada@example.com"}'));
  assert.notEqual(idempotencyPayloadHash('invalid json one'), idempotencyPayloadHash('invalid json two'));
});

test('a same-key retry replays once and a changed payload conflicts', async () => {
  type Saved = { draft: IdempotencyDraft; status: number | null; body: string | null; location: string | null };
  const rows = new Map<string, Saved>();
  const store: IdempotencyStore = {
    begin: async (draft) => {
      const id = `${draft.token}:${draft.key}`;
      const saved = rows.get(id);
      if (!saved) {
        rows.set(id, { draft, status: null, body: null, location: null });
        return { outcome: 'new', response_status: null, response_body: null, response_location: null } as IdempotencyRow;
      }
      if (saved.draft.hash !== draft.hash || saved.draft.route !== draft.route) {
        return { outcome: 'conflict', response_status: null, response_body: null, response_location: null } as IdempotencyRow;
      }
      return saved.status === null
        ? { outcome: 'pending', response_status: null, response_body: null, response_location: null }
        : { outcome: 'replay', response_status: saved.status, response_body: saved.body, response_location: saved.location };
    },
    finish: async (draft, status, body, location) => {
      const saved = rows.get(`${draft.token}:${draft.key}`);
      if (!saved) return false;
      saved.status = status;
      saved.body = body;
      saved.location = location;
      return true;
    },
    clear: async (draft) => rows.delete(`${draft.token}:${draft.key}`)
  };
  let bookings = 0;
  let events = 0;
  const run = async () => {
    bookings += 1;
    events += 1;
    return Response.json({ version: 'v1', data: { id: 'booking-one' } }, {
      status: 201, headers: { location: '/api/v1/bookings/booking-one' }
    });
  };
  const request = (body: string, key = 'retry-1', token = 'token-a') => new Request(
    'https://desk.example/api/v1/bookings', {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', [IDEMPOTENCY_KEY_HEADER]: key }
    }
  );
  const body = '{"name":"Ada","email":"ada@example.com"}';
  const first = await withIdempotentReplay(request(body), 'token-a', store, run);
  const replay = await withIdempotentReplay(request(body), 'token-a', store, run);
  assert.equal(first.status, 201);
  assert.equal(replay.status, 201);
  assert.equal(await replay.text(), await first.text());
  assert.equal(replay.headers.get('idempotency-replayed'), 'true');
  assert.equal(replay.headers.get('location'), '/api/v1/bookings/booking-one');
  assert.equal(bookings, 1);
  assert.equal(events, 1);

  const reordered = await withIdempotentReplay(
    request('{ "email": "ada@example.com", "name": "Ada" }'), 'token-a', store, run
  );
  assert.equal(reordered.status, 201);
  assert.equal(bookings, 1);
  const conflict = await withIdempotentReplay(
    request('{"name":"Grace","email":"ada@example.com"}'), 'token-a', store, run
  );
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, 'idempotency_conflict');
  assert.equal(bookings, 1);
  assert.equal(events, 1);

  const otherToken = await withIdempotentReplay(request(body, 'retry-1', 'token-b'), 'token-b', store, run);
  assert.equal(otherToken.status, 201);
  assert.equal(bookings, 2);
  const noKey = await withIdempotentReplay(
    new Request('https://desk.example/api/v1/bookings', { method: 'POST', body }), 'token-a', store, run
  );
  assert.equal(noKey.status, 201);
  assert.equal(bookings, 3);
});

test('rate-limit headers report the same window as the limiter', () => {
  const now = Date.parse('2026-12-12T10:00:00.000Z');
  assert.deepEqual(rateLimitHeaders(30, {
    allowed: true, remaining: 7, reset_at: '2026-12-12T10:00:23.000Z'
  }, now), {
    'x-ratelimit-limit': '30', 'x-ratelimit-remaining': '7', 'x-ratelimit-reset': '23'
  });
  assert.deepEqual(rateLimitHeaders(120, {
    allowed: false, remaining: 0, reset_at: '2026-12-12T09:59:59.000Z'
  }, now), {
    'x-ratelimit-limit': '120', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '0'
  });
});

test('bearer parsing and hints never expose a full token', () => {
  const request = new Request('https://desk.example/api/v1/bookings', {
    headers: { authorization: `Bearer ${token}` }
  });
  assert.equal(bearerToken(request), token);
  assert.equal(bearerToken(new Request('https://desk.example')), null);
  assert.equal(bearerToken(new Request('https://desk.example', { headers: { authorization: 'Basic abc' } })), null);
  assert.equal(tokenHint(token), token.slice(0, 15));
  assert.equal(tokenHint('not-a-token'), null);
});

test('the API projection exposes calendar-safe fields and no client contact data', () => {
  const view = bookingApiView(source);
  assert.deepEqual(Object.keys(view).sort(), [
    'calendar_event_id', 'cancelled_via', 'ends_at', 'id', 'join_details', 'location',
    'service', 'staff_name', 'starts_at', 'status', 'timezone', 'updated_at'
  ]);
  assert.equal(view.service, 'Consultation');
  assert.equal(view.ends_at, '2026-12-18T15:00:00.000Z');
  assert.equal(view.updated_at, '2026-12-12T09:05:00.000Z');
  assert.equal(view.timezone, 'Europe/London');
  const json = JSON.stringify(view);
  for (const privateValue of ['Alex Sample', 'alex@example.com', '07700 900000', 'private note', 'payment']) {
    assert.equal(json.includes(privateValue), false);
  }
});

test('API input needs a name, email, known service and offered London slot', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const slot = bookingSlots(now)[0];
  const valid = {
    name: '  Alex Sample  ', email: ' ALEX@Example.com ', kind: 'consultation',
    starts_at: slot.start, phone: ' 07700 900000 ', notes: '  First floor.  '
  };
  const parsed = parseBookingApiInput(valid, now);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.input.name, 'Alex Sample');
    assert.equal(parsed.input.email, 'alex@example.com');
    assert.equal(parsed.input.phone, '07700 900000');
    assert.equal(parsed.input.starts_at, new Date(slot.start).toISOString());
    assert.equal(parsed.input.notes, 'First floor.');
  }

  for (const [body, field] of [
    [{ ...valid, name: '' }, 'name'],
    [{ ...valid, name: 'x'.repeat(121) }, 'name'],
    [{ ...valid, email: 'not-an-email' }, 'email'],
    [{ ...valid, kind: 'other' }, 'kind'],
    [{ ...valid, starts_at: '2026-12-12T10:00:00.000Z' }, 'starts_at'],
    [{ ...valid, notes: 'x'.repeat(2001) }, 'notes'],
    [{ ...valid, phone: '1'.repeat(41) }, 'phone'],
    [[], 'body']
  ] as const) {
    const result = parseBookingApiInput(body, now);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.problem.field, field);
  }
});

test('service discovery returns only public booking facts', () => {
  assert.equal(BOOKING_SERVICES.length, 2);
  assert.deepEqual(BOOKING_SERVICES.map((service) => service.kind), ['consultation', 'site_visit']);
  for (const service of BOOKING_SERVICES) {
    assert.deepEqual(Object.keys(service).sort(), [
      'duration_minutes', 'kind', 'location', 'name', 'timezone'
    ]);
    assert.equal(service.duration_minutes, 60);
    assert.equal(service.timezone, 'Europe/London');
    assert.equal(service.location, 'Own. Interior Design');
  }
  assert.equal(bookingService('consultation')?.name, 'Consultation');
  assert.equal(bookingService('other'), null);
  const view = bookingApiService('site_visit');
  assert.deepEqual(Object.keys(view).sort(), ['duration_minutes', 'kind', 'location', 'name', 'timezone']);
  assert.equal(JSON.stringify(view).includes('@'), false);
});

test('reschedule input needs a future offered slot and maps every refusal', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const slot = bookingSlots(now)[1];
  const parsed = parseRescheduleApiInput({ starts_at: ` ${slot.start} ` }, now);
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.starts_at, new Date(slot.start).toISOString());

  for (const [body, field] of [
    [{}, 'starts_at'],
    [{ starts_at: 'not-a-date' }, 'starts_at'],
    [{ starts_at: '2026-12-12T10:00:00.000Z' }, 'starts_at'],
    [[], 'body']
  ] as const) {
    const result = parseRescheduleApiInput(body, now);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.problem.field, field);
  }

  const view = bookingApiRescheduleView(slot.start);
  assert.deepEqual(Object.keys(view).sort(), ['requested_starts_at', 'status']);
  assert.equal(view.status, 'requested');
  assert.equal(view.requested_starts_at, new Date(slot.start).toISOString());
  assert.equal(JSON.stringify(view).includes('@'), false);

  assert.equal(bookingRescheduleError('ok'), null);
  const expected = {
    cancelled: [409, 'cancelled'],
    already_requested: [409, 'reschedule_exists'],
    same_slot: [409, 'same_slot'],
    invalid_slot: [400, 'invalid_slot'],
    missing: [404, 'not_found'],
    failed: [500, 'booking_failed']
  } as const;
  for (const [outcome, [status, code]] of Object.entries(expected)) {
    const problem = bookingRescheduleError(outcome);
    assert.ok(problem);
    assert.equal(problem.status, status);
    assert.equal(problem.code, code);
  }
  assert.equal(bookingRescheduleError('invalid_slot')?.field, 'starts_at');
});

test('availability needs a known service and a bounded London date range', () => {
  const query = (value: string) => parseAvailabilityQuery(new URLSearchParams(value));
  const valid = query('service=consultation&from=2026-12-14&to=2026-12-18');
  assert.equal(valid.ok, true);
  if (valid.ok) assert.deepEqual(valid.query, {
    service: 'consultation', from: '2026-12-14', to: '2026-12-18'
  });

  for (const [value, field] of [
    ['from=2026-12-14&to=2026-12-18', 'service'],
    ['service=other&from=2026-12-14&to=2026-12-18', 'service'],
    ['service=consultation&to=2026-12-18', 'from'],
    ['service=consultation&from=2026-02-31&to=2026-12-18', 'from'],
    ['service=consultation&from=2026-12-14', 'to'],
    ['service=consultation&from=2026-12-18&to=2026-12-14', 'to'],
    ['service=consultation&from=2026-01-01&to=2026-02-01', 'to']
  ] as const) {
    const result = query(value);
    assert.equal(result.ok, false, value);
    if (!result.ok) assert.equal(result.problem.field, field, value);
  }
});

test('availability slots use the London date, one hour and no client data', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const slots = bookingSlots(now, 14);
  const selected = bookingSlotsBetween(slots, '2026-12-14', '2026-12-15');
  assert.ok(selected.length > 0);
  assert.ok(selected.every((slot) => {
    const day = new Date(slot.start).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
    return day >= '2026-12-14' && day <= '2026-12-15';
  }));
  const view = bookingApiSlot(selected[0], 'consultation');
  assert.deepEqual(Object.keys(view).sort(), ['ends_at', 'label', 'service', 'starts_at']);
  assert.equal(view.service, 'Consultation');
  assert.equal(new Date(view.ends_at).getTime() - new Date(view.starts_at).getTime(), 3_600_000);
  assert.equal(JSON.stringify(view).includes('@'), false);
});

test('API errors carry version, code, optional field, no-store and the right status', async () => {
  const response = bookingApiError(400, 'invalid_input', 'Enter a valid email address.', 'email');
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-studio-api-version'), 'v1');
  assert.deepEqual(await response.json(), {
    version: 'v1',
    error: { code: 'invalid_input', message: 'Enter a valid email address.', field: 'email' }
  });

  const auth = bookingApiError(401, 'invalid_token', 'No token.', undefined, { 'www-authenticate': 'Bearer' });
  assert.equal(auth.headers.get('www-authenticate'), 'Bearer');
  assert.equal((await auth.json()).error.field, undefined);

  const conflict = bookingApiError(409, 'idempotency_conflict', 'The key was used for another request.');
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, 'idempotency_conflict');
  const invalidKey = bookingApiError(400, 'invalid_idempotency_key', 'Use a shorter key.');
  assert.equal((await invalidKey.json()).error.code, 'invalid_idempotency_key');
});
