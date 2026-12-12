import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookingSlots } from '../lib/booking.ts';
import {
  API_ROUTE_SCOPES, API_SCOPES, API_TOKEN_PATTERN, bearerToken, hasScope, tokenHint
} from '../lib/api-tokens.ts';
import {
  bookingApiError, bookingApiView, parseBookingApiInput, type BookingApiSource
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
    create: 'bookings:create', cancel: 'bookings:cancel'
  });
  assert.deepEqual(Object.keys(API_SCOPES), ['bookings:read', 'bookings:create', 'bookings:cancel']);
  assert.equal(hasScope(['bookings:read'], 'bookings:read'), true);
  assert.equal(hasScope(['bookings:read'], 'bookings:create'), false);
  assert.equal(hasScope(['bookings:create'], 'bookings:read'), false);
  assert.equal(hasScope(['bookings:cancel'], 'bookings:cancel'), true);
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
});
