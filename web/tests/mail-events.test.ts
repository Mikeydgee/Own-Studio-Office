import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryStatus, eventAddresses, eventAt, suppressionDetail } from '../lib/mail-events.ts';

test('delivery event types become the four queue states', () => {
  assert.equal(deliveryStatus('email.delivered'), 'delivered');
  assert.equal(deliveryStatus('email.delivery_delayed'), 'delayed');
  assert.equal(deliveryStatus('email.bounced'), 'bounced');
  assert.equal(deliveryStatus('email.complained'), 'complained');
  assert.equal(deliveryStatus('email.sent'), null);
  assert.equal(deliveryStatus('email.opened'), null);
});

test('a delivery event uses the provider time and falls back safely', () => {
  assert.equal(eventAt('2026-12-12T09:10:00Z'), '2026-12-12T09:10:00.000Z');
  assert.equal(eventAt('not a date', new Date('2026-12-12T10:00:00Z')), '2026-12-12T10:00:00.000Z');
  assert.equal(eventAt(null, new Date('2026-12-12T10:00:00Z')), '2026-12-12T10:00:00.000Z');
});

test('recipient addresses are normalised, de-duplicated and limited to real emails', () => {
  assert.deepEqual(eventAddresses({ data: { to: ['One@Example.com', 'one@example.com', 'bad'] } }, 'fallback@example.com'),
    ['one@example.com']);
  assert.deepEqual(eventAddresses({ data: { to: [{ email: 'Two@Example.com' }] } }, 'fallback@example.com'),
    ['two@example.com']);
  assert.deepEqual(eventAddresses({ data: {} }, 'Fallback@Example.com'), ['fallback@example.com']);
});

test('a bounce keeps the provider reason and a complaint is named plainly', () => {
  assert.equal(suppressionDetail({
    data: { bounce: { message: 'Mailbox full', type: 'Permanent', subType: 'MailboxFull' } }
  }, 'bounced'), 'Mailbox full · MailboxFull');
  assert.equal(suppressionDetail({ data: { bounce: {} } }, 'bounced'),
    'The receiving server rejected the message.');
  assert.equal(suppressionDetail({}, 'complained'),
    'The recipient marked the email as spam.');
});
