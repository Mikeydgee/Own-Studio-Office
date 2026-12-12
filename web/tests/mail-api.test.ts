import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mailApiAuth, mailApiError, mailApiRow, parseIdempotencyKey, parseQueueQuery, retryRefusal, type QueueRow
} from '../lib/mail-api.ts';

const token = 'test-token-value-1234567890';
const request = (header?: string) => new Request('https://desk.example/api/v1/mail/queue', {
  headers: header === undefined ? {} : { authorization: header }
});

test('the mail API accepts only the configured bearer token', () => {
  assert.equal(mailApiAuth(request(), token), 'missing');
  assert.equal(mailApiAuth(request('Basic abc'), token), 'missing');
  assert.equal(mailApiAuth(request('Bearer wrong-token'), token), 'invalid');
  assert.equal(mailApiAuth(request(`Bearer ${token}`), token), 'ok');
  assert.equal(mailApiAuth(request(`bearer ${token}`), token), 'ok');
  assert.equal(mailApiAuth(request(`Bearer ${token} extra`), token), 'invalid');
  assert.equal(mailApiAuth(request('Bearer anything'), ''), 'not_configured');
});

test('the queue query takes a known status and a bounded limit', () => {
  const url = (query: string) => new URL(`https://desk.example/api/v1/mail/queue${query}`);
  assert.deepEqual(parseQueueQuery(url('')), { status: undefined, limit: 50 });
  assert.deepEqual(parseQueueQuery(url('?status=attention&limit=20')), { status: 'attention', limit: 20 });
  assert.deepEqual(parseQueueQuery(url('?status=sent')), { status: 'sent', limit: 50 });
  for (const query of ['?status=lost', '?limit=0', '?limit=101', '?limit=1.5', '?limit=ten']) {
    assert.ok('error' in parseQueueQuery(url(query)), query);
  }
});

test('an idempotency key is optional but must be printable and bounded', () => {
  assert.deepEqual(parseIdempotencyKey(null), {});
  assert.deepEqual(parseIdempotencyKey('retry-0001'), { key: 'retry-0001' });
  for (const value of ['short', 'has a space', 'k'.repeat(201), 'tab\there']) {
    assert.ok('error' in parseIdempotencyKey(value), value);
  }
});

test('a refusal explains why the row will not be sent again', () => {
  assert.deepEqual(retryRefusal('sent'), {
    status: 409, code: 'already_sent', message: 'This email is already sent. No second copy was sent.'
  });
  assert.equal(retryRefusal('sending').code, 'in_flight');
  assert.equal(retryRefusal('queued').code, 'not_ready');
  assert.equal(retryRefusal('attention').code, 'owner_unavailable');
});

test('the API row keeps the queue facts and leaves the message body out', () => {
  const row: QueueRow = {
    id: '11111111-1111-4111-8111-111111111111', recipient: 'client@example.com',
    subject: 'Your quote', status: 'attention', attempts: 2, failure_reason: 'Resend refused the email: domain not verified',
    provider_id: null, approved_at: '2026-12-12T09:00:00+00:00', claimed_at: null, sent_at: null,
    task_id: null, question_id: null, followup_id: null, quote_document_id: null,
    delivery_status: 'bounced', delivery_event_at: '2026-12-12T10:00:00+00:00'
  };
  const output = mailApiRow(row);
  assert.equal(output.failure_reason, 'Resend refused the email: domain not verified');
  assert.equal(output.attempts, 2);
  assert.equal(output.delivery_status, 'bounced');
  assert.ok(!('body' in output));
});

test('API errors are JSON with a machine-readable code', async () => {
  const response = mailApiError(409, 'already_sent', 'No second copy was sent.');
  assert.equal(response.status, 409);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  assert.deepEqual(await response.json(), { error: { code: 'already_sent', message: 'No second copy was sent.' } });
});
