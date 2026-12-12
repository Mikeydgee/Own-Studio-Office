import 'server-only';
import { systemClient } from './supabase';
import { WEBHOOK_MAX_ATTEMPTS, webhookEndpointProblem, webhookHeaders } from './webhook-events';
import { webhookSignature } from './webhook-signature';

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
}

export interface WebhookDependencies {
  db?: ReturnType<typeof systemClient>;
  fetcher?: typeof fetch;
}

function retryableStatus(status: number) {
  return status >= 500 || [408, 409, 429].includes(status);
}

/** Claim one due delivery, send it once and record the real result. */
export async function sendWebhook(deps: WebhookDependencies = {}) {
  const db = deps.db ?? systemClient();
  const fetcher = deps.fetcher ?? fetch;
  const { data, error } = await db.rpc('studio_claim_webhook_delivery');
  if (error) throw new Error('Webhook claim failed');
  const delivery = (data as ClaimedWebhook[] | null)?.[0];
  if (!delivery) return false;
  if (!delivery.secret || delivery.attempt < 1 || delivery.attempt > WEBHOOK_MAX_ATTEMPTS) {
    throw new Error('Webhook claim returned an invalid delivery');
  }

  const problem = webhookEndpointProblem(delivery.endpoint_url, process.env.NODE_ENV !== 'production');
  if (problem) {
    const { error: recordError } = await db.rpc('studio_webhook_record_attempt', {
      p_delivery: delivery.delivery_id,
      p_claim: delivery.claim_token,
      p_attempt_id: delivery.attempt_id,
      p_success: false,
      p_response_code: null,
      p_error: problem,
      p_retryable: false
    });
    if (recordError) throw new Error('Webhook result could not be recorded');
    return true;
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = webhookSignature(delivery.secret, timestamp, delivery.request_body);
  let statusCode: number | null = null;
  let success = false;
  let retryable = true;
  let errorText: string | null = null;
  try {
    const response = await fetcher(delivery.endpoint_url, {
      method: 'POST',
      headers: webhookHeaders({
        timestamp, signature, event: delivery.event_name, delivery: delivery.delivery_id
      }),
      body: delivery.request_body,
      signal: AbortSignal.timeout(10_000)
    });
    statusCode = response.status;
    success = response.ok;
    retryable = !success && retryableStatus(response.status);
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
