import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  WEB_EVENTS, WEB_ROUTE_CLASSES, bucketForVital, deviceClassFromWidth, funnelFigures,
  parseMeasurementSummary, parseWebEventPayload, recordFunnelEvent, recordWebEvent,
  webEventOriginAllowed
} from '../lib/web-measurement.ts';
import { throttleBucket } from '../lib/auth-throttle.ts';
import { handleWebEventRequest } from '../lib/web-events-route.ts';

type RpcCall = { name: string; args: Record<string, unknown> };

function fakeDb(handler: (name: string, args: Record<string, unknown>) => { data: unknown; error?: unknown }) {
  const calls: RpcCall[] = [];
  return {
    calls,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      const result = handler(name, args);
      return Promise.resolve({ data: result.data, error: result.error ?? null });
    }
  };
}

function eventRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://desk.example/api/events', {
    method: 'POST',
    headers: {
      host: 'desk.example', origin: 'https://desk.example', 'content-type': 'application/json', ...headers
    },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

test('event payloads accept only allowlisted fields and values', () => {
  assert.deepEqual(WEB_EVENTS, [
    'page_view', 'booking_form_start', 'booking_request_success',
    'booking_request_error', 'booking_linkage_failed',
    'web_vital_lcp', 'web_vital_cls', 'web_vital_inp'
  ]);
  assert.ok(!(WEB_ROUTE_CLASSES as readonly string[]).includes('client'));
  assert.ok(!(WEB_ROUTE_CLASSES as readonly string[]).includes('accounts'));

  const ok = parseWebEventPayload({
    event: 'web_vital_lcp', route_class: 'book', duration_ms: 2100, value_bucket: 'good',
    device_class: 'phone', path: '/client/secret-token', email: 'alex@example.com', referrer: 'https://x.test/?q=1'
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok && ok.value, {
    event: 'web_vital_lcp', routeClass: 'book', durationMs: 2100, valueBucket: 'good', deviceClass: 'phone'
  });
  assert.doesNotMatch(JSON.stringify(ok), /secret-token|alex@example|referrer|path/);

  const plain = parseWebEventPayload({ event: 'page_view', route_class: 'answers' });
  assert.deepEqual(plain.ok && plain.value, {
    event: 'page_view', routeClass: 'answers', durationMs: null, valueBucket: null, deviceClass: null
  });

  for (const bad of [
    null, [], 'page_view', {},
    { event: 'click', route_class: 'book' },
    { event: 'page_view', route_class: '/client/abc' },
    { event: 'page_view', route_class: 'book', duration_ms: -1 },
    { event: 'page_view', route_class: 'book', duration_ms: 600_001 },
    { event: 'page_view', route_class: 'book', duration_ms: 12.5 },
    { event: 'page_view', route_class: 'book', value_bucket: 'great' },
    { event: 'page_view', route_class: 'book', device_class: 'watch' },
    { event: 'web_vital_lcp', route_class: 'book' }
  ]) {
    assert.equal(parseWebEventPayload(bad).ok, false, JSON.stringify(bad));
  }
  const cls = parseWebEventPayload({ event: 'web_vital_cls', route_class: 'book', value_bucket: 'good', duration_ms: null });
  assert.equal(cls.ok, true);
});

test('vital buckets follow Core Web Vitals thresholds', () => {
  assert.equal(bucketForVital('web_vital_lcp', 2500), 'good');
  assert.equal(bucketForVital('web_vital_lcp', 2501), 'ok');
  assert.equal(bucketForVital('web_vital_lcp', 4000), 'ok');
  assert.equal(bucketForVital('web_vital_lcp', 4001), 'poor');
  assert.equal(bucketForVital('web_vital_inp', 200), 'good');
  assert.equal(bucketForVital('web_vital_inp', 201), 'ok');
  assert.equal(bucketForVital('web_vital_inp', 500), 'ok');
  assert.equal(bucketForVital('web_vital_inp', 501), 'poor');
  assert.equal(bucketForVital('web_vital_cls', 0.1), 'good');
  assert.equal(bucketForVital('web_vital_cls', 0.11), 'ok');
  assert.equal(bucketForVital('web_vital_cls', 0.26), 'poor');
  assert.equal(bucketForVital('web_vital_lcp', Number.NaN), 'poor');
  assert.equal(bucketForVital('web_vital_inp', -1), 'poor');
});

test('device class is coarse and never identifies a device', () => {
  assert.equal(deviceClassFromWidth(390), 'phone');
  assert.equal(deviceClassFromWidth(600), 'phone');
  assert.equal(deviceClassFromWidth(768), 'tablet');
  assert.equal(deviceClassFromWidth(1440), 'desktop');
  assert.equal(deviceClassFromWidth(0), 'unknown');
});

test('beacon origin check rejects third-party and opaque requests', () => {
  assert.equal(webEventOriginAllowed('https://desk.example', 'desk.example'), true);
  assert.equal(webEventOriginAllowed('https://desk.example', 'desk.example, proxy.internal'), true);
  assert.equal(webEventOriginAllowed('http://desk.example', 'desk.example'), true);
  assert.equal(webEventOriginAllowed('https://evil.example', 'desk.example'), false);
  assert.equal(webEventOriginAllowed('null', 'desk.example'), false);
  assert.equal(webEventOriginAllowed('javascript:alert(1)', 'desk.example'), false);
  assert.equal(webEventOriginAllowed(null, 'desk.example', 'same-origin'), true);
  assert.equal(webEventOriginAllowed(null, 'desk.example', 'cross-site'), false);
  assert.equal(webEventOriginAllowed(null, 'desk.example'), false);
  assert.equal(webEventOriginAllowed('https://desk.example', ''), false);
});

test('recording helpers call the service RPC and never throw', async () => {
  const db = fakeDb(() => ({ data: true }));
  assert.equal(await recordWebEvent(db, {
    event: 'web_vital_cls', routeClass: 'book', durationMs: null, valueBucket: 'good', deviceClass: 'desktop'
  }), true);
  assert.deepEqual(db.calls[0], {
    name: 'studio_web_event_record',
    args: { p_event: 'web_vital_cls', p_route_class: 'book', p_duration_ms: null, p_value_bucket: 'good', p_device_class: 'desktop' }
  });
  assert.equal(await recordFunnelEvent(db, 'booking_request_success', 'book'), true);
  assert.deepEqual(db.calls[1].args, {
    p_event: 'booking_request_success', p_route_class: 'book', p_duration_ms: null, p_value_bucket: null, p_device_class: null
  });

  const failing = fakeDb(() => ({ data: null, error: { message: 'down' } }));
  assert.equal(await recordFunnelEvent(failing, 'booking_request_error', 'book'), false);
  const throwing = { rpc: () => { throw new Error('boom'); } };
  assert.equal(await recordFunnelEvent(throwing, 'booking_request_error', 'book'), false);
  const refused = fakeDb(() => ({ data: false }));
  assert.equal(await recordWebEvent(refused, {
    event: 'page_view', routeClass: 'privacy', durationMs: null, valueBucket: null, deviceClass: null
  }), false);
});

test('beacon handler rejects cross-origin, oversized and unknown payloads before writing', async () => {
  const db = fakeDb(() => ({ data: true }));
  const options = { configured: true, db, address: '203.0.113.9' };

  const crossOrigin = await handleWebEventRequest(eventRequest(
    { event: 'page_view', route_class: 'book' }, { origin: 'https://evil.example' }
  ), options);
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.headers.get('cache-control'), 'no-store');

  const noOrigin = await handleWebEventRequest(new Request('https://desk.example/api/events', {
    method: 'POST', headers: { host: 'desk.example' }, body: JSON.stringify({ event: 'page_view', route_class: 'book' })
  }), options);
  assert.equal(noOrigin.status, 403);

  assert.equal((await handleWebEventRequest(eventRequest('{not json'), options)).status, 400);
  assert.equal((await handleWebEventRequest(eventRequest({ event: 'click', route_class: 'book' }), options)).status, 400);
  assert.equal((await handleWebEventRequest(eventRequest({ event: 'page_view', route_class: '/client/token' }), options)).status, 400);

  const big = JSON.stringify({ event: 'page_view', route_class: 'book', pad: 'x'.repeat(3000) });
  assert.equal((await handleWebEventRequest(eventRequest(big), options)).status, 413);
  const declaredBig = await handleWebEventRequest(eventRequest(
    { event: 'page_view', route_class: 'book' }, { 'content-length': '4096' }
  ), options);
  assert.equal(declaredBig.status, 413);

  assert.equal(db.calls.length, 0);
});

test('beacon handler stores only allowlisted fields, rate-limits hashed IP and reports failures', async () => {
  let limit = true;
  const db = fakeDb((name) => ({ data: name === 'studio_auth_throttle_take' ? limit : true }));
  const options = { configured: true, db, address: '203.0.113.9' };
  const accepted = await handleWebEventRequest(eventRequest({
    event: 'page_view', route_class: 'book', device_class: 'phone',
    path: '/client/secret', email: 'alex@example.com', ip: '203.0.113.9'
  }), options);
  assert.equal(accepted.status, 204);
  assert.equal(db.calls.length, 2);
  assert.equal(db.calls[0].name, 'studio_auth_throttle_take');
  assert.equal(db.calls[1].name, 'studio_web_event_record');
  assert.equal(db.calls[0].args.p_bucket, throttleBucket('203.0.113.9', 'webEvent'));
  assert.match(String(db.calls[0].args.p_bucket), /^[a-f0-9]{40}$/);
  assert.deepEqual(db.calls[1].args, {
    p_event: 'page_view', p_route_class: 'book', p_duration_ms: null, p_value_bucket: null, p_device_class: 'phone'
  });
  assert.ok(!JSON.stringify(db.calls).includes('203.0.113.9'));
  assert.ok(!JSON.stringify(db.calls).includes('alex@example.com'));
  assert.ok(!JSON.stringify(db.calls).includes('secret'));

  // Throttle refusal: no record RPC.
  limit = false;
  const limited = await handleWebEventRequest(eventRequest({ event: 'page_view', route_class: 'book' }), options);
  assert.equal(limited.status, 429);
  assert.equal(db.calls.filter((call) => call.name === 'studio_web_event_record').length, 1);

  // Unconfigured server accepts and drops without touching a database.
  const offDb = fakeDb(() => ({ data: true }));
  const off = await handleWebEventRequest(eventRequest({ event: 'page_view', route_class: 'privacy' }), {
    configured: false, db: offDb, address: '203.0.113.9'
  });
  assert.equal(off.status, 204);
  assert.equal(offDb.calls.length, 0);

  // Storage refusal is reported honestly.
  const storeFail = fakeDb((name) => ({ data: name === 'studio_auth_throttle_take' ? true : false }));
  assert.equal((await handleWebEventRequest(eventRequest({ event: 'page_view', route_class: 'book' }), {
    configured: true, db: storeFail, address: '203.0.113.9'
  })).status, 503);
});

test('measurement summary parsing and funnel figures handle real, empty and broken data', () => {
  assert.equal(parseMeasurementSummary(null), null);
  assert.equal(parseMeasurementSummary('nope'), null);
  assert.equal(parseMeasurementSummary({ error: 'owner_required' }), null);
  assert.equal(parseMeasurementSummary({ days: 28 }), null);

  const summary = parseMeasurementSummary({
    days: 28, total: 14, latestAt: '2026-12-30T10:00:00+00:00',
    events: { page_view: 10, booking_form_start: 5, booking_request_success: 2, junk: 99 },
    routeClasses: { book: 12, answers: 2, '/client/secret': 4 },
    vitals: [
      { event: 'web_vital_lcp', samples: 4, p75Ms: 2100.4, good: 3, ok: 1, poor: 0 },
      { event: 'web_vital_cls', samples: 4, p75Ms: null, good: 4, ok: 0, poor: 0 },
      { event: 'not_a_vital', samples: 9 }
    ]
  });
  assert.ok(summary);
  assert.equal(summary!.total, 14);
  assert.equal(summary!.events.junk, undefined);
  assert.equal(summary!.routeClasses['/client/secret'], undefined);
  assert.deepEqual(summary!.vitals.map((vital) => vital.event), ['web_vital_lcp', 'web_vital_cls']);
  assert.equal(summary!.vitals[0].p75Ms, 2100);
  const figures = funnelFigures(summary!);
  assert.equal(figures.pageViews, 10);
  assert.equal(figures.formStarts, 5);
  assert.equal(figures.successes, 2);
  assert.equal(figures.conversionPercent, 20);
  assert.equal(figures.startRatePercent, 50);

  const empty = parseMeasurementSummary({ days: 7, total: 0, events: {}, routeClasses: {}, vitals: [] });
  assert.ok(empty);
  const zero = funnelFigures(empty!);
  assert.equal(zero.conversionPercent, null);
  assert.equal(zero.startRatePercent, null);
});
