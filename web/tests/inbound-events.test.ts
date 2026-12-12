import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  INBOUND_PAYLOAD_MAX_CHARS, decodeInboundEventCursor, encodeInboundEventCursor,
  parseInboundEvent, parseInboundEventQuery, type InboundEventInput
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
