import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  INBOUND_PAYLOAD_MAX_CHARS, parseInboundEvent, type InboundEventInput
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
