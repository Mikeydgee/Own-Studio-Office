import { webhookHeaders } from './webhook-events.ts';
import { resolveWebhookTarget, type WebhookResolver } from './webhook-target.ts';
import { sendPinnedWebhook } from './webhook-transport.ts';
import { webhookSignature, webhookSignatureV2 } from './webhook-signature.ts';

/** The test request must finish quickly, so the page never waits long. */
export const WEBHOOK_TEST_TIMEOUT_MS = 8_000;

export interface WebhookTestTarget {
  delivery_id: string;
  attempt_id: string;
  claim_token: string;
  endpoint_url: string;
  secret: string;
  request_body: string;
  /** The timestamp fixed when the test delivery was created. */
  signed_at?: string;
}

/** The owner-scoped RPC surface used by the test fire. */
export interface WebhookTestDb {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>;
}

export interface WebhookTestResult {
  ok: boolean;
  deliveryId: string | null;
  responseCode: number | null;
  message: string;
}

/**
 * Send one signed test delivery and record the real outcome.
 *
 * A non-2xx response, a network error and a timeout all become a recorded
 * failure. The function does not throw: the page shows the result instead.
 */
export async function sendWebhookTest(input: {
  endpointId: string;
  db: WebhookTestDb;
  fetcher?: typeof fetch;
  allowLocal?: boolean;
  now?: number;
  resolver?: WebhookResolver;
}): Promise<WebhookTestResult> {
  const allowLocal = input.allowLocal ?? process.env.NODE_ENV !== 'production';
  const started = await input.db.rpc('studio_webhook_test_create', { p_endpoint: input.endpointId });
  const target = (started.data as WebhookTestTarget[] | null | undefined)?.[0];
  if (started.error || !target?.delivery_id || !target.secret) {
    return {
      ok: false, deliveryId: null, responseCode: null,
      message: 'The test could not start. Check the endpoint is active and the webhook migration is applied.'
    };
  }

  const record = async (success: boolean, code: number | null, error: string | null) => {
    try {
      const result = await input.db.rpc('studio_webhook_test_record', {
        p_delivery: target.delivery_id,
        p_claim: target.claim_token,
        p_attempt_id: target.attempt_id,
        p_success: success,
        p_response_code: code,
        p_error: error
      });
      return !result.error;
    } catch {
      return false;
    }
  };

  const checked = await resolveWebhookTarget(target.endpoint_url, allowLocal, input.resolver);
  if (!checked.ok) {
    const logged = await record(false, null, checked.problem);
    return {
      ok: false, deliveryId: target.delivery_id, responseCode: null,
      message: `Test failed · ${checked.problem}${logged ? '' : ' The delivery log could not be updated.'}`
    };
  }

  // A manual retry of a failed test reuses this same signed timestamp, body
  // and signature, so the receiver can de-duplicate on the event id.
  const signedAt = target.signed_at ? new Date(target.signed_at).getTime() : NaN;
  const timestamp = String(Math.floor((Number.isFinite(signedAt) ? signedAt : (input.now ?? Date.now())) / 1000));
  const signature = webhookSignature(target.secret, timestamp, target.request_body);
  const signatureV2 = webhookSignatureV2(target.secret, timestamp, 'webhook.test',
    target.delivery_id, target.request_body);
  let responseCode: number | null = null;
  let success = false;
  let errorText: string | null = null;
  const headers = webhookHeaders({
    timestamp, signature, signatureV2, event: 'webhook.test', delivery: target.delivery_id
  });
  try {
    // Pin the socket to the checked addresses so DNS rebinding cannot reach a
    // private address after the check. Tests may inject a fetcher.
    const response = input.fetcher
      ? await input.fetcher(target.endpoint_url, {
        method: 'POST',
        redirect: 'manual',
        headers,
        body: target.request_body,
        signal: AbortSignal.timeout(WEBHOOK_TEST_TIMEOUT_MS)
      })
      : await sendPinnedWebhook(checked.url, checked.addresses, {
        headers,
        body: target.request_body,
        timeoutMs: WEBHOOK_TEST_TIMEOUT_MS
      });
    responseCode = response.status;
    success = response.ok;
    if (!success) errorText = `The receiver returned HTTP ${response.status}.`;
  } catch (error) {
    const timedOut = error instanceof Error
      && (error.name === 'TimeoutError' || error.name === 'AbortError');
    errorText = timedOut
      ? `The receiver did not answer within ${WEBHOOK_TEST_TIMEOUT_MS / 1000} seconds.`
      : 'The receiver did not answer.';
  }

  const logged = await record(success, responseCode, errorText);
  const detail = success ? `Test delivered · HTTP ${responseCode}.` : `Test failed · ${errorText}`;
  return {
    ok: success,
    deliveryId: target.delivery_id,
    responseCode,
    message: `${detail}${logged ? '' : ' The delivery log could not be updated.'}`
  };
}
