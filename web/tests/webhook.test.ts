import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  WEBHOOK_DELIVERY_HEADER, WEBHOOK_EVENT_HEADER, WEBHOOK_EVENT_NAMES, WEBHOOK_EVENTS,
  WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER, WEBHOOK_VERSION_HEADER,
  webhookEndpointProblem, webhookHeaders, webhookSignatureBase
} from '../lib/webhook-events.ts';
import { webhookSignature, webhookSignatureValid } from '../lib/webhook-signature.ts';

test('webhook signature covers the documented timestamp and raw body', () => {
  const secret = 'a'.repeat(64);
  const timestamp = '1765543200';
  const body = '{"event":"booking.confirmed","version":"2026-12-12"}';
  const expected = 'fa34633649b1fd1b79ce7ab61bc9f875ce520014d9c39bec532dd4721f80babb';
  assert.equal(webhookSignatureBase(timestamp, body), `${timestamp}.${body}`);
  assert.equal(webhookSignature(secret, timestamp, body), expected);
  assert.equal(webhookSignatureValid(secret, timestamp, body, `sha256=${expected}`), true);
  assert.equal(webhookSignatureValid(secret, timestamp, body, expected), true);
  assert.equal(webhookSignatureValid(secret, timestamp, `${body} `, `sha256=${expected}`), false);
  assert.equal(webhookSignatureValid(secret, '1765543201', body, `sha256=${expected}`), false);
  assert.equal(webhookSignatureValid(secret, timestamp, body, 'sha256=not-a-signature'), false);
});

test('webhook headers carry the event, delivery, timestamp and signature', () => {
  const headers = webhookHeaders({
    timestamp: '1765543200', signature: 'a'.repeat(64), event: 'booking.confirmed', delivery: 'delivery-1'
  });
  assert.equal(headers['content-type'], 'application/json');
  assert.equal(headers[WEBHOOK_EVENT_HEADER], 'booking.confirmed');
  assert.equal(headers[WEBHOOK_DELIVERY_HEADER], 'delivery-1');
  assert.equal(headers[WEBHOOK_TIMESTAMP_HEADER], '1765543200');
  assert.equal(headers[WEBHOOK_SIGNATURE_HEADER], `sha256=${'a'.repeat(64)}`);
  assert.equal(headers[WEBHOOK_VERSION_HEADER], '2026-12-12');
  assert.equal(WEBHOOK_EVENT_NAMES.length, 5);
  assert.ok(Object.keys(WEBHOOK_EVENTS).includes('booking.reschedule_requested'));
});

test('webhook URLs require HTTPS except for a local development receiver', () => {
  assert.equal(webhookEndpointProblem('https://example.com/hooks/studio', false), null);
  assert.match(webhookEndpointProblem('http://example.com/hooks/studio', false) ?? '', /HTTPS/);
  assert.match(webhookEndpointProblem('https://127.0.0.1/hooks', false) ?? '', /public/);
  assert.equal(webhookEndpointProblem('http://127.0.0.1:3100/hooks', true), null);
  assert.equal(webhookEndpointProblem('http://localhost:3100/hooks', true), null);
  assert.match(webhookEndpointProblem('http://example.com/hooks', true) ?? '', /localhost/);
  assert.match(webhookEndpointProblem('ftp://example.com/hooks', true) ?? '', /http/);
  assert.match(webhookEndpointProblem('https://user:pass@example.com/hooks', true) ?? '', /username/);
  assert.match(webhookEndpointProblem('https://example.com/hooks#part', true) ?? '', /fragment/);
});
