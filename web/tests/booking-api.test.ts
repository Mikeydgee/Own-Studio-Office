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
import {
  BOOKING_RECONCILE_DEFAULT_LIMIT, BOOKING_RECONCILE_MAX_LIMIT, bookingReconcilePage,
  decodeBookingCursor, encodeBookingCursor, parseBookingReconcileQuery
} from '../lib/booking-reconcile.ts';
import {
  WEBHOOK_DELIVERY_DEFAULT_LIMIT, WEBHOOK_DELIVERY_MAX_LIMIT,
  parseWebhookDeliveryQuery, webhookDeliveryView, type WebhookDeliverySource
} from '../lib/webhook-delivery-api.ts';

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
  calendar_move_at: null,
  updated_at: '2026-12-12T09:10:00.000Z'
};

test('API tokens have one documented format and route scopes stay separate', () => {
  assert.equal(API_TOKEN_PATTERN.test(token), true);
  assert.equal(API_TOKEN_PATTERN.test('studio_' + 'A'.repeat(64)), false);
  assert.equal(API_TOKEN_PATTERN.test('studio_' + 'a'.repeat(63)), false);
  assert.deepEqual(API_ROUTE_SCOPES, {
    list: 'bookings:read', read: 'bookings:read',
    reconcileList: 'bookings:reconcile', reconcileRead: 'bookings:reconcile',
    webhookDeliveryList: 'webhooks:read', webhookDeliveryRead: 'webhooks:read',
    create: 'bookings:create', cancel: 'bookings:cancel', reschedule: 'bookings:reschedule',
    services: 'services:read', availability: 'availability:read', events: 'events:write',
    eventsRead: 'events:read', deliveryRedeliver: 'deliveries:redeliver'
  });
  assert.deepEqual(Object.keys(API_SCOPES), [
    'bookings:read', 'bookings:reconcile', 'webhooks:read', 'bookings:create', 'bookings:cancel',
    'bookings:reschedule', 'services:read', 'availability:read', 'events:write', 'events:read',
    'deliveries:redeliver'
  ]);
  assert.equal(hasScope(['bookings:reconcile'], 'bookings:reconcile'), true);
  assert.equal(hasScope(['bookings:read'], 'bookings:reconcile'), false);
  assert.equal(hasScope(['bookings:reconcile'], 'bookings:read'), false);
  assert.equal(hasScope(['bookings:reschedule'], 'bookings:reschedule'), true);
  assert.equal(hasScope(['bookings:read', 'services:read'], 'bookings:reschedule'), false);
  assert.equal(hasScope(['bookings:read'], 'bookings:read'), true);
  assert.equal(hasScope(['bookings:read'], 'bookings:create'), false);
  assert.equal(hasScope(['bookings:create'], 'bookings:read'), false);
  assert.equal(hasScope(['bookings:cancel'], 'bookings:cancel'), true);
  assert.equal(hasScope(['webhooks:read'], 'webhooks:read'), true);
  assert.equal(hasScope(['bookings:read'], 'webhooks:read'), false);
  assert.equal(hasScope(['webhooks:read'], 'bookings:read'), false);
  assert.equal(hasScope(['events:write'], 'events:write'), true);
  assert.equal(hasScope(['bookings:read'], 'events:write'), false);
  assert.equal(hasScope(['events:read'], 'events:read'), true);
  assert.equal(hasScope(['events:write'], 'events:read'), false);
  assert.equal(hasScope(['deliveries:redeliver'], 'deliveries:redeliver'), true);
  assert.equal(hasScope(['events:read'], 'deliveries:redeliver'), false);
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
  const conflictError = (await conflict.json()).error;
  assert.equal(conflictError.code, 'idempotency_conflict');
  assert.equal(conflictError.field, 'idempotency-key');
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

test('reconciliation filters are bounded and cursor metadata round trips', () => {
  const parse = (query: string) => parseBookingReconcileQuery(new URLSearchParams(query));
  const empty = parse('');
  assert.equal(empty.ok, true);
  if (empty.ok) {
    assert.equal(empty.query.limit, BOOKING_RECONCILE_DEFAULT_LIMIT);
    assert.equal(empty.query.status, null);
    assert.equal(empty.query.cursor, null);
  }
  for (const limit of ['0', '51', '-1', 'two', '1.5']) {
    const result = parse(`limit=${limit}`);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.problem.field, 'limit');
  }
  assert.equal(parse(`limit=${BOOKING_RECONCILE_MAX_LIMIT}`).ok, true);

  const filters = parse('status=confirmed,cancelled&status=pending&from=2026-12-01T00%3A00%3A00.000Z&to=2026-12-31T00%3A00%3A00.000Z&updated_since=2026-12-12T10%3A00%3A00.000Z');
  assert.equal(filters.ok, true);
  if (filters.ok) {
    assert.deepEqual(filters.query.status, ['confirmed', 'cancelled', 'pending']);
    assert.equal(filters.query.from, '2026-12-01T00:00:00.000Z');
    assert.equal(filters.query.to, '2026-12-31T00:00:00.000Z');
    assert.equal(filters.query.updatedSince, '2026-12-12T10:00:00.000Z');
  }
  for (const [query, field] of [
    ['from=yesterday', 'from'], ['to=2026-12-01', 'to'], ['status=waiting', 'status'],
    ['updated_since=10:00', 'updated_since'], ['cursor=not-a-cursor', 'cursor'],
    ['from=2026-12-12T00%3A00%3A00.000Z&to=2026-12-11T00%3A00%3A00.000Z', 'to']
  ] as const) {
    const result = parse(query);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.problem.field, field);
  }

  const cursor = {
    updatedAt: '2026-12-12T10:00:00.000Z',
    id: '10000000-0000-4000-8000-000000000010',
    snapshot: '2026-12-12T11:00:00.000Z'
  };
  const encoded = encodeBookingCursor(cursor);
  assert.deepEqual(decodeBookingCursor(encoded), cursor);
  const offset = encodeBookingCursor({
    updatedAt: '2026-12-12T10:00:00.574487+00:00',
    id: cursor.id,
    snapshot: '2026-12-12T11:00:00.123456+00:00'
  });
  assert.deepEqual(decodeBookingCursor(offset), {
    updatedAt: '2026-12-12T10:00:00.574487+00:00',
    id: cursor.id,
    snapshot: '2026-12-12T11:00:00.123456+00:00'
  });
  const decoded = parse(`cursor=${encoded}`);
  assert.equal(decoded.ok, true);
  if (decoded.ok) assert.deepEqual(decoded.query.cursor, cursor);
  const changed = Buffer.from(JSON.stringify({ ...cursor, v: 2 })).toString('base64url');
  assert.equal(decodeBookingCursor(changed), null);
  assert.equal(decodeBookingCursor(Buffer.from('not json').toString('base64url')), null);
  assert.equal(decodeBookingCursor('%%%'), null);
});

test('a reconciliation walk returns each stable row once and stops on the last page', () => {
  const rows = [1, 2, 3, 4].map((value) => ({
    id: `10000000-0000-4000-8000-00000000000${value}`,
    updated_at: `2026-12-12T10:0${value}:00.000Z`,
    snapshot: '2026-12-12T11:00:00.000Z'
  }));
  const first = bookingReconcilePage(rows.slice(0, 3), 2, rows[0].snapshot);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  assert.equal(first.snapshot, rows[0].snapshot);
  const cursor = decodeBookingCursor(first.nextCursor ?? '');
  assert.deepEqual(cursor, {
    updatedAt: rows[1].updated_at,
    id: rows[1].id,
    snapshot: rows[0].snapshot
  });
  const second = bookingReconcilePage(rows.slice(2), 2, rows[0].snapshot);
  assert.equal(second.hasMore, false);
  assert.equal(second.nextCursor, null);
  assert.equal(second.snapshot, rows[0].snapshot);
  const walked = [rows[0], rows[1], rows[2], rows[3]].map((row) => row.id);
  assert.equal(new Set(walked).size, rows.length);
  assert.deepEqual(walked, rows.map((row) => row.id));
});

test('webhook delivery reads are bounded and expose no secrets', () => {
  const parse = (query: string) => parseWebhookDeliveryQuery(new URLSearchParams(query));
  const empty = parse('');
  assert.equal(empty.ok, true);
  if (empty.ok) {
    assert.equal(empty.query.limit, WEBHOOK_DELIVERY_DEFAULT_LIMIT);
    assert.equal(empty.query.endpoint, null);
    assert.equal(empty.query.status, null);
  }
  const max = parse(`limit=${WEBHOOK_DELIVERY_MAX_LIMIT}&status=failed&endpoint=10000000-0000-4000-8000-000000000010`);
  assert.equal(max.ok, true);
  if (max.ok) {
    assert.equal(max.query.limit, WEBHOOK_DELIVERY_MAX_LIMIT);
    assert.equal(max.query.status, 'failed');
    assert.equal(max.query.endpoint, '10000000-0000-4000-8000-000000000010');
  }
  for (const [query, field] of [
    ['limit=0', 'limit'], ['limit=51', 'limit'], ['limit=two', 'limit'], ['limit=1.5', 'limit'],
    ['endpoint=not-a-uuid', 'endpoint'], ['status=parked', 'status']
  ] as const) {
    const result = parse(query);
    assert.equal(result.ok, false, query);
    if (!result.ok) assert.equal(result.problem.field, field);
  }

  const source: WebhookDeliverySource = {
    delivery_id: '10000000-0000-4000-8000-000000000010',
    endpoint_id: '10000000-0000-4000-8000-000000000011',
    endpoint_label: 'Scheduling receiver',
    event_id: '10000000-0000-4000-8000-000000000012',
    event_name: 'booking.confirmed',
    status: 'failed',
    attempts: 4,
    last_response_code: 503,
    last_error: 'The receiver returned HTTP 503.',
    created_at: '2026-12-12T10:00:00.574487+00:00',
    updated_at: '2026-12-12T10:02:10.000Z',
    delivered_at: null,
    replay_of: null,
    replayed_at: null,
    replay_id: null
  };
  const view = webhookDeliveryView(source);
  assert.deepEqual(Object.keys(view).sort(), [
    'attempts', 'created_at', 'delivered_at', 'endpoint_id', 'endpoint_label', 'event',
    'event_id', 'id', 'last_error', 'last_response_code', 'replay_id', 'replay_of',
    'replayed_at', 'status', 'updated_at'
  ]);
  assert.equal(view.created_at, '2026-12-12T10:00:00.574Z');
  assert.equal(view.event_id, source.event_id);
  assert.equal(view.id, source.delivery_id);
  const json = JSON.stringify(view);
  for (const privateValue of [
    'receiver.example', 'secret', 'request_body', 'created_by', 'client@example.com', '07700 900000'
  ]) assert.equal(json.includes(privateValue), false);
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
  assert.equal(view.updated_at, '2026-12-12T09:10:00.000Z');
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
    assert.equal(service.duration_minutes, service.kind === 'consultation' ? 30 : 60);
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
