import 'server-only';
import { systemClient } from './supabase';
import { webhookHeaders } from './webhook-events';
import { resolveWebhookTarget, type WebhookResolver } from './webhook-target';
import { sendPinnedWebhook } from './webhook-transport';
import { webhookSignature, webhookSignatureV2 } from './webhook-signature';

export interface ClaimedWebhook {
  delivery_id: string;
  endpoint_id: string;
  endpoint_url: string;
  secret: string;
  event_name: string;
  request_body: string;
  attempt: number;
  attempt_id: string;
  claim_token: string;
  /** The timestamp fixed when the delivery was created. Retries reuse it. */
  signed_at: string;
  attempt_limit: number;
}

export interface WebhookDependencies {
  db?: ReturnType<typeof systemClient>;
  fetcher?: typeof fetch;
  resolver?: WebhookResolver;
  allowLocal?: boolean;
}

/** Claim one due delivery, send it once and record the real result. */
export async function sendWebhook(deps: WebhookDependencies = {}) {
  const db = deps.db ?? systemClient();
  const { data, error } = await db.rpc('studio_claim_webhook_delivery');
  if (error) throw new Error('Webhook claim failed');
  const delivery = (data as ClaimedWebhook[] | null)?.[0];
  if (!delivery) return false;
  if (!delivery.secret || delivery.attempt < 1 || delivery.attempt > delivery.attempt_limit) {
    throw new Error('Webhook claim returned an invalid delivery');
  }

  const target = await resolveWebhookTarget(
    delivery.endpoint_url,
    deps.allowLocal ?? process.env.NODE_ENV !== 'production',
    deps.resolver
  );
  if (!target.ok) {
    const { error: recordError } = await db.rpc('studio_webhook_record_attempt', {
      p_delivery: delivery.delivery_id,
      p_claim: delivery.claim_token,
      p_attempt_id: delivery.attempt_id,
      p_success: false,
      p_response_code: null,
      p_error: target.problem,
      p_retryable: false
    });
    if (recordError) throw new Error('Webhook result could not be recorded');
    return true;
  }

  // The signed timestamp is fixed per delivery, so every retry carries the
  // same body and signature. The receiver can de-duplicate on the event id.
  const signedAt = new Date(delivery.signed_at).getTime();
  const timestamp = String(Math.floor((Number.isFinite(signedAt) ? signedAt : Date.now()) / 1000));
  const signature = webhookSignature(delivery.secret, timestamp, delivery.request_body);
  const signatureV2 = webhookSignatureV2(delivery.secret, timestamp, delivery.event_name,
    delivery.delivery_id, delivery.request_body);
  let statusCode: number | null = null;
  let success = false;
  let retryable = true;
  let errorText: string | null = null;
  const headers = webhookHeaders({
    timestamp, signature, signatureV2, event: delivery.event_name, delivery: delivery.delivery_id
  });
  try {
    // Use the checked addresses for the real socket so DNS cannot change
    // between the check and the connection. Tests may inject a fetcher.
    const response = deps.fetcher
      ? await deps.fetcher(delivery.endpoint_url, {
        method: 'POST',
        redirect: 'manual',
        headers,
        body: delivery.request_body,
        signal: AbortSignal.timeout(10_000)
      })
      : await sendPinnedWebhook(target.url, target.addresses, {
        headers,
        body: delivery.request_body,
        timeoutMs: 10_000
      });
    statusCode = response.status;
    success = response.ok;
    // Every non-2xx reply is retried within the bounded budget, not only 5xx.
    retryable = !success;
    if (!success) errorText = `The receiver returned HTTP ${response.status}.`;
  } catch {
    errorText = 'The receiver did not answer.';
  }

  const { error: recordError } = await db.rpc('studio_webhook_record_attempt', {
    p_delivery: delivery.delivery_id,
    p_claim: delivery.claim_token,
    p_attempt_id: delivery.attempt_id,
    p_success: success,
    p_response_code: statusCode,
    p_error: errorText,
    p_retryable: retryable
  });
  if (recordError) throw new Error('Webhook result could not be recorded');
  return true;
}
