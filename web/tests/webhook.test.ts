import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import {
  WEBHOOK_DELIVERY_HEADER, WEBHOOK_EVENT_HEADER, WEBHOOK_EVENT_NAMES, WEBHOOK_EVENTS,
  WEBHOOK_SIGNATURE_HEADER, WEBHOOK_SIGNATURE_V2_HEADER, WEBHOOK_TIMESTAMP_HEADER, WEBHOOK_VERSION_HEADER,
  webhookEndpointProblem, webhookHeaders, webhookSignatureBase, webhookSignatureV2Base
} from '../lib/webhook-events.ts';
import {
  webhookSignature, webhookSignatureValid, webhookSignatureV2, webhookSignatureV2Valid
} from '../lib/webhook-signature.ts';
import { sendWebhookTest, WEBHOOK_TEST_TIMEOUT_MS, type WebhookTestTarget } from '../lib/webhook-test.ts';
import { isPublicAddress, resolveWebhookTarget, webhookTargetProblem } from '../lib/webhook-target.ts';
import { pinnedLookup, sendPinnedWebhook } from '../lib/webhook-transport.ts';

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

  const event = 'booking.confirmed';
  const delivery = '40000000-0000-4000-8000-000000000001';
  const expectedV2 = '556c3ea071ea3e114150c001ad9f110e0bd13a552c1dbe6a9e31f5d1087587e7';
  assert.equal(webhookSignatureV2Base(timestamp, event, delivery, body),
    `v2\n${timestamp}\n${event}\n${delivery}\n${body}`);
  assert.equal(webhookSignatureV2(secret, timestamp, event, delivery, body), expectedV2);
  assert.equal(webhookSignatureV2Valid(secret, timestamp, event, delivery, body, `sha256=${expectedV2}`), true);
  assert.equal(webhookSignatureV2Valid(secret, timestamp, event, delivery, `${body} `, `sha256=${expectedV2}`), false);
  assert.equal(webhookSignatureV2Valid(secret, '1765543201', event, delivery, body, `sha256=${expectedV2}`), false);
  assert.equal(webhookSignatureV2Valid(secret, timestamp, 'booking.cancelled', delivery, body, `sha256=${expectedV2}`), false);
  assert.equal(webhookSignatureV2Valid(secret, timestamp, event, '40000000-0000-4000-8000-000000000002', body, `sha256=${expectedV2}`), false);
});

test('webhook headers carry the event, delivery, timestamp and signature', () => {
  const headers = webhookHeaders({
    timestamp: '1765543200', signature: 'a'.repeat(64), signatureV2: 'b'.repeat(64),
    event: 'booking.confirmed', delivery: 'delivery-1'
  });
  assert.equal(headers['content-type'], 'application/json');
  assert.equal(headers[WEBHOOK_EVENT_HEADER], 'booking.confirmed');
  assert.equal(headers[WEBHOOK_DELIVERY_HEADER], 'delivery-1');
  assert.equal(headers[WEBHOOK_TIMESTAMP_HEADER], '1765543200');
  assert.equal(headers[WEBHOOK_SIGNATURE_HEADER], `sha256=${'a'.repeat(64)}`);
  assert.equal(headers[WEBHOOK_SIGNATURE_V2_HEADER], `sha256=${'b'.repeat(64)}`);
  assert.equal(headers[WEBHOOK_VERSION_HEADER], '2026-12-12');
  assert.equal(WEBHOOK_EVENT_NAMES.length, 6);
  assert.ok(Object.keys(WEBHOOK_EVENTS).includes('booking.reschedule_requested'));
  assert.ok(Object.keys(WEBHOOK_EVENTS).includes('integration.event'));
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
  assert.match(webhookEndpointProblem('not a webhook', true) ?? '', /spaces/);
  assert.match(webhookEndpointProblem('not-a-url', true) ?? '', /http/);
  assert.match(webhookEndpointProblem('javascript:alert(1)', true) ?? '', /http/);
  assert.match(webhookEndpointProblem('https://', true) ?? '', /complete/);
  assert.match(webhookEndpointProblem('', true) ?? '', /8 and 2,048/);
});

type TestCall = { name: string; args: Record<string, unknown> | undefined };

function testDb(target: WebhookTestTarget | null) {
  const calls: TestCall[] = [];
  return {
    calls,
    rpc(name: string, args?: Record<string, unknown>) {
      calls.push({ name, args });
      if (name === 'studio_webhook_test_create') {
        return Promise.resolve({ data: target ? [target] : [], error: null });
      }
      return Promise.resolve({ data: 'recorded', error: null });
    }
  };
}

const testTarget = (overrides: Partial<WebhookTestTarget> = {}): WebhookTestTarget => ({
  delivery_id: '40000000-0000-4000-8000-000000000001',
  attempt_id: '40000000-0000-4000-8000-000000000002',
  claim_token: '40000000-0000-4000-8000-000000000003',
  endpoint_url: 'http://127.0.0.1:4567/hooks',
  secret: 'a'.repeat(64),
  request_body: '{"event":"webhook.test","test":true}',
  ...overrides
});

const recorded = (calls: TestCall[]) => calls.find((call) => call.name === 'studio_webhook_test_record');

test('a test delivery is signed and a 2xx result is recorded as success', async () => {
  const target = testTarget();
  const db = testDb(target);
  const sent: { url: string; headers: Headers; body: string }[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init?.headers), body: String(init?.body) });
    return new Response('', { status: 201 });
  }) as typeof fetch;
  const result = await sendWebhookTest({
    endpointId: 'endpoint-1', db, fetcher, now: 1_765_543_200_000, allowLocal: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.responseCode, 201);
  assert.equal(result.deliveryId, target.delivery_id);
  assert.match(result.message, /HTTP 201/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, target.endpoint_url);
  assert.equal(sent[0].body, target.request_body);
  const timestamp = sent[0].headers.get(WEBHOOK_TIMESTAMP_HEADER);
  assert.equal(timestamp, '1765543200');
  assert.equal(sent[0].headers.get(WEBHOOK_EVENT_HEADER), 'webhook.test');
  assert.equal(sent[0].headers.get(WEBHOOK_DELIVERY_HEADER), target.delivery_id);
  assert.equal(webhookSignatureValid(
    target.secret, timestamp!, sent[0].body, sent[0].headers.get(WEBHOOK_SIGNATURE_HEADER)!
  ), true);
  assert.equal(webhookSignatureV2Valid(
    target.secret, timestamp!, 'webhook.test', target.delivery_id, sent[0].body,
    sent[0].headers.get(WEBHOOK_SIGNATURE_V2_HEADER)!
  ), true);
  assert.equal(sent[0].headers.get(WEBHOOK_VERSION_HEADER), '2026-12-12');
  assert.equal(recorded(db.calls)?.args?.p_success, true);
  assert.equal(recorded(db.calls)?.args?.p_response_code, 201);
  assert.equal(recorded(db.calls)?.args?.p_error, null);
});

test('a retried test reuses the fixed signed timestamp', async () => {
  const target = testTarget({ signed_at: '2026-12-12T10:00:00.000Z' });
  const db = testDb(target);
  let timestamp: string | null = null;
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    timestamp = new Headers(init?.headers).get(WEBHOOK_TIMESTAMP_HEADER);
    return new Response('', { status: 200 });
  }) as typeof fetch;
  await sendWebhookTest({
    endpointId: 'endpoint-1', db, fetcher, allowLocal: true, now: 1_800_000_000_000
  });
  assert.equal(timestamp, String(Date.parse('2026-12-12T10:00:00.000Z') / 1000));
});

test('a refused test response is recorded as a failure and does not throw', async () => {
  const db = testDb(testTarget());
  const fetcher = (async () => new Response('', { status: 500 })) as typeof fetch;
  const result = await sendWebhookTest({ endpointId: 'endpoint-1', db, fetcher, allowLocal: true });

  assert.equal(result.ok, false);
  assert.equal(result.responseCode, 500);
  assert.match(result.message, /HTTP 500/);
  assert.equal(recorded(db.calls)?.args?.p_success, false);
  assert.equal(recorded(db.calls)?.args?.p_response_code, 500);
  assert.match(String(recorded(db.calls)?.args?.p_error), /HTTP 500/);
});

test('a network error and a timeout are recorded as failures', async () => {
  const network = testDb(testTarget());
  const offline = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  const offlineResult = await sendWebhookTest({
    endpointId: 'endpoint-1', db: network, fetcher: offline, allowLocal: true
  });
  assert.equal(offlineResult.ok, false);
  assert.equal(offlineResult.responseCode, null);
  assert.match(offlineResult.message, /did not answer/);
  assert.equal(recorded(network.calls)?.args?.p_success, false);
  assert.equal(recorded(network.calls)?.args?.p_response_code, null);

  assert.equal(WEBHOOK_TEST_TIMEOUT_MS, 8_000);
  const slow = testDb(testTarget());
  const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  const tooSlow = (async () => { throw timeout; }) as typeof fetch;
  const slowResult = await sendWebhookTest({
    endpointId: 'endpoint-1', db: slow, fetcher: tooSlow, allowLocal: true
  });
  assert.equal(slowResult.ok, false);
  assert.match(slowResult.message, /8 seconds/);
  assert.equal(recorded(slow.calls)?.args?.p_success, false);
});

test('a test on a missing or inactive endpoint reports why it did not start', async () => {
  const db = testDb(null);
  const fetcher = (async () => new Response('', { status: 200 })) as typeof fetch;
  const result = await sendWebhookTest({ endpointId: 'endpoint-1', db, fetcher, allowLocal: true });
  assert.equal(result.ok, false);
  assert.equal(result.deliveryId, null);
  assert.match(result.message, /could not start/);
  assert.equal(recorded(db.calls), undefined);
});

test('SEC-01: the send-time target check resolves every address and rejects private ranges', async () => {
  for (const address of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) {
    assert.equal(isPublicAddress(address), true, address);
  }
  for (const address of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1',
    '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('::ffff:8.8.8.8'), true);
  const publicResolver = async () => ['93.184.216.34'];
  const privateResolver = async () => ['93.184.216.34', '10.0.0.5'];
  const brokenResolver = async () => { throw new Error('dns down'); };
  assert.equal(await webhookTargetProblem('https://hooks.example.test/studio', false, publicResolver), null);
  assert.match(await webhookTargetProblem('https://hooks.example.test/studio', false, privateResolver) ?? '', /public/);
  assert.match(await webhookTargetProblem('https://hooks.example.test/studio', false, brokenResolver) ?? '', /checked/);
  assert.match(await webhookTargetProblem('https://127.0.0.1/hooks', false) ?? '', /public/);
  assert.equal(await webhookTargetProblem('http://127.0.0.1:4567/hooks', true), null);
});

test('SEC-01: a redirect is not followed and a private DNS answer is refused before fetch', async () => {
  const redirectTarget = testTarget({ endpoint_url: 'https://hooks.example.test/studio' });
  const db = testDb(redirectTarget);
  let calls = 0;
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    assert.equal(init?.redirect, 'manual');
    return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
  }) as typeof fetch;
  const result = await sendWebhookTest({
    endpointId: 'endpoint-1', db, fetcher, allowLocal: false, resolver: async () => ['93.184.216.34']
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.responseCode, 302);
  assert.match(result.message, /HTTP 302/);

  const privateDb = testDb(redirectTarget);
  let privateCalls = 0;
  const privateFetcher = (async () => { privateCalls += 1; return new Response('', { status: 200 }); }) as typeof fetch;
  const refused = await sendWebhookTest({
    endpointId: 'endpoint-1', db: privateDb, fetcher: privateFetcher, allowLocal: false,
    resolver: async () => ['127.0.0.1']
  });
  assert.equal(privateCalls, 0);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /public/);
  assert.equal(recorded(privateDb.calls)?.args?.p_retryable, undefined);
});

test('SEC-01: the checked address list is pinned to the socket so a second DNS answer is not used', async () => {
  const seen: string[] = [];
  const server = http.createServer((request, response) => {
    seen.push(String(request.headers.host));
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const answers: string[][] = [['127.0.0.1'], ['10.0.0.5']];
  let lookups = 0;
  const rebinding = async () => answers[Math.min(lookups++, answers.length - 1)];
  try {
    const target = await resolveWebhookTarget(`http://localhost:${address.port}/hooks`, true, rebinding);
    assert.equal(target.ok, true);
    if (!target.ok) return;
    assert.deepEqual(target.addresses, ['127.0.0.1']);
    assert.equal(lookups, 1);
    // A later lookup now answers a private address. The socket must still use
    // the address from the send-time check.
    const result = await sendPinnedWebhook(target.url, target.addresses, {
      headers: { 'content-type': 'application/json' }, body: '{"ok":true}', timeoutMs: 2_000
    });
    assert.equal(result.status, 200);
    assert.equal(result.ok, true);
    assert.deepEqual(seen, [`localhost:${address.port}`]);
    assert.equal(lookups, 1);

    // The lookup used by node:http returns only the pinned rows.
    const lookup = pinnedLookup(target.addresses);
    await new Promise<void>((resolve, reject) => {
      lookup('rebind.example.test', { all: true }, (error, rows) => {
        try {
          assert.equal(error, null);
          assert.deepEqual(rows, [{ address: '127.0.0.1', family: 4 }]);
          resolve();
        } catch (assertion) { reject(assertion); }
      });
    });

    // The real send path (no injected fetcher) uses the pinned transport.
    const db = testDb(testTarget({ endpoint_url: `http://localhost:${address.port}/hooks` }));
    const sent = await sendWebhookTest({
      endpointId: 'endpoint-1', db, allowLocal: true, resolver: async () => ['127.0.0.1']
    });
    assert.equal(sent.ok, true);
    assert.equal(sent.responseCode, 200);
    assert.equal(recorded(db.calls)?.args?.p_success, true);
    assert.equal(seen.length, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a test URL that is not allowed in production is refused before any request', async () => {
  const db = testDb(testTarget({ endpoint_url: 'http://example.com/hooks' }));
  let called = false;
  const fetcher = (async () => { called = true; return new Response('', { status: 200 }); }) as typeof fetch;
  const result = await sendWebhookTest({
    endpointId: 'endpoint-1', db, fetcher, allowLocal: false
  });

  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.match(result.message, /HTTPS/);
  assert.equal(recorded(db.calls)?.args?.p_success, false);
  assert.match(String(recorded(db.calls)?.args?.p_error), /HTTPS/);
});
