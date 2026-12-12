import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  INBOUND_PAYLOAD_MAX_CHARS, decodeInboundEventCursor, encodeInboundEventCursor,
  inboundEventDetailView, inboundRedeliverProblem, inboundRedeliveryView,
  parseInboundEvent, parseInboundEventQuery, type InboundEventInput, type InboundEventReadRow
} from '../lib/inbound-events.ts';

test('inbound events need a lowercase type and an object payload', () => {
  const ok = parseInboundEvent({ type: 'order.created', payload: { order_id: 'A-1', total: 249 } });
  assert.equal(ok.ok, true);
  assert.deepEqual((ok as { ok: true; input: InboundEventInput }).input, {
    type: 'order.created', payload: { order_id: 'A-1', total: 249 }
  });
  assert.deepEqual(parseInboundEvent({ type: ' order.shipped ', payload: {} }), {
    ok: true, input: { type: 'order.shipped', payload: {} }
  });

  for (const type of ['', 'Order.Created', 'order created', '1order', 'order/created', 'a'.repeat(81)]) {
    const bad = parseInboundEvent({ type, payload: {} });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.problem.field, 'type');
  }
  for (const payload of [null, undefined, [], 'text', 4, true]) {
    const bad = parseInboundEvent({ type: 'order.created', payload });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.problem.field, 'payload');
  }
  const tooLarge = parseInboundEvent({
    type: 'order.created', payload: { note: 'x'.repeat(INBOUND_PAYLOAD_MAX_CHARS) }
  });
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) {
    assert.equal(tooLarge.problem.field, 'payload');
    assert.match(tooLarge.problem.message, /14,000/);
  }
  for (const value of [null, [], 'order', 3]) {
    const bad = parseInboundEvent(value);
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.problem.field, 'body');
  }
});

test('event read queries are bounded, filterable and cursor-stable', () => {
  const parse = (query: string) => parseInboundEventQuery(new URLSearchParams(query));

  assert.deepEqual(parse(''), {
    ok: true, query: { limit: 20, type: null, since: null, until: null, cursor: null }
  });
  assert.deepEqual(parse('limit=50&type=order.created&since=2026-12-12T00:00:00.000Z&until=2026-12-13T00:00:00Z'), {
    ok: true,
    query: {
      limit: 50, type: 'order.created',
      since: '2026-12-12T00:00:00.000Z', until: '2026-12-13T00:00:00Z', cursor: null
    }
  });
  assert.equal(parse('limit=1').ok, true);

  const cases: [string, string][] = [
    ['limit=0', 'limit'], ['limit=51', 'limit'], ['limit=abc', 'limit'], ['limit=', 'limit'],
    ['cursor=nope', 'cursor'], ['cursor=', 'cursor'],
    ['since=yesterday', 'since'], ['since=2026-12-12', 'since'], ['until=2026-13-01T00:00:00Z', 'until'],
    ['type=Order Created', 'type'], ['type=', 'type'], ['typo=1', 'typo'],
    ['since=2026-12-13T00:00:00Z&until=2026-12-12T00:00:00Z', 'since']
  ];
  for (const [query, field] of cases) {
    const bad = parse(query);
    assert.equal(bad.ok, false, query);
    if (!bad.ok) assert.equal(bad.problem.field, field, query);
  }

  const cursor = { at: '2026-12-12T10:05:00.123456+00:00', id: '40000000-0000-4000-8000-000000000001' };
  const encoded = encodeInboundEventCursor(cursor);
  assert.deepEqual(decodeInboundEventCursor(encoded), cursor);
  const withCursor = parse(`cursor=${encoded}&type=order.created&limit=5`);
  assert.equal(withCursor.ok, true);
  if (withCursor.ok) {
    assert.equal(withCursor.query.limit, 5);
    assert.equal(withCursor.query.type, 'order.created');
    assert.deepEqual(withCursor.query.cursor, cursor);
  }
  assert.equal(decodeInboundEventCursor('not-a-cursor'), null);
  assert.equal(decodeInboundEventCursor(Buffer.from(JSON.stringify({ v: 2, a: cursor.at, i: cursor.id })).toString('base64url')), null);
  assert.equal(decodeInboundEventCursor(Buffer.from(JSON.stringify({ v: 1, a: cursor.at, i: 'nope' })).toString('base64url')), null);
  assert.equal(decodeInboundEventCursor(Buffer.from(JSON.stringify({ v: 1, a: 'now', i: cursor.id })).toString('base64url')), null);
});

test('event detail exposes attempts and redelivery errors stay safe', () => {
  const row: InboundEventReadRow = {
    event_id: '40000000-0000-4000-8000-000000000010',
    event_type: 'order.created',
    payload: { order_id: 'A-1' },
    source_name: 'Events tool',
    received_at: '2026-12-12T10:00:00.123456+00:00',
    deliveries: 1, delivered: 1, failed: 0,
    outcomes: [{
      delivery_id: '40000000-0000-4000-8000-000000000020',
      endpoint_id: '40000000-0000-4000-8000-000000000030',
      endpoint_label: 'Receiver', status: 'delivered', attempts: 2,
      last_status: 200, last_error: null,
      created_at: '2026-12-12T10:00:01+00:00', updated_at: '2026-12-12T10:01:00+00:00',
      delivered_at: '2026-12-12T10:01:00+00:00',
      attempt_history: [
        {
          attempt: 1, status: 'failed', http_status: 500, error: 'HTTP 500',
          started_at: '2026-12-12T10:00:02+00:00', finished_at: '2026-12-12T10:00:03+00:00'
        },
        {
          attempt: 2, status: 'delivered', http_status: 200, error: null,
          started_at: '2026-12-12T10:00:59+00:00', finished_at: '2026-12-12T10:01:00+00:00'
        }
      ]
    }]
  };
  const view = inboundEventDetailView(row);
  assert.equal(view.source.name, 'Events tool');
  assert.equal(JSON.stringify(view).includes('studio_'), false);
  assert.equal(view.deliveries[0].attempt_history.length, 2);
  assert.equal(view.deliveries[0].attempt_history[0].http_status, 500);
  assert.equal(view.deliveries[0].attempt_history[1].status, 'delivered');
  assert.equal(view.deliveries[0].attempt_history[1].error, null);
  assert.equal(view.deliveries[0].attempts, 2);
  assert.equal(view.deliveries[0].last_status, 200);

  assert.equal(inboundRedeliverProblem('ok'), null);
  assert.deepEqual(inboundRedeliverProblem('mismatch'), {
    status: 400, code: 'invalid_input',
    message: 'The delivery does not belong to this event.', field: 'delivery'
  });
  assert.equal(inboundRedeliverProblem('missing_event')?.status, 404);
  assert.equal(inboundRedeliverProblem('missing_delivery')?.status, 404);
  assert.equal(inboundRedeliverProblem('limit')?.status, 409);
  assert.equal(inboundRedeliverProblem('busy')?.status, 409);
  assert.equal(inboundRedeliverProblem('inactive')?.status, 409);
  assert.equal(inboundRedeliverProblem('unexpected')?.status, 500);
  assert.deepEqual(inboundRedeliveryView({
    outcome: 'ok',
    delivery_id: '40000000-0000-4000-8000-000000000020',
    event_id: row.event_id, status: 'queued', attempts: 1, attempt_limit: 4,
    next_attempt_at: '2026-12-12T10:00:00+00:00'
  }), {
    id: '40000000-0000-4000-8000-000000000020',
    event_id: row.event_id, status: 'queued', attempts: 1, attempt_limit: 4,
    next_attempt_at: '2026-12-12T10:00:00.000Z'
  });
});
