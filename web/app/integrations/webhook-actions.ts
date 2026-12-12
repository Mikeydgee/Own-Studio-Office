'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { isEnquiryId } from '../../lib/studio';
import {
  isWebhookEventName, WEBHOOK_MAX_TOTAL_ATTEMPTS, WEBHOOK_SECRET_PATTERN, webhookEndpointProblem,
  type WebhookEventName
} from '../../lib/webhook-events';
import { sendWebhookTest } from '../../lib/webhook-test';

export type WebhookFormState = {
  status?: 'error' | 'created' | 'rotated' | 'updated';
  message?: string;
  secret?: string;
  endpointId?: string;
};

export type WebhookRetryState = {
  status?: 'error' | 'queued';
  message?: string;
  deliveryId?: string;
};

export type WebhookReplayState = {
  status?: 'error' | 'queued';
  message?: string;
  deliveryId?: string;
};

export type WebhookTestState = {
  status?: 'error' | 'success' | 'failed';
  message?: string;
  endpointId?: string;
};

function parse(form: FormData) {
  const label = String(form.get('label') ?? '').trim();
  const url = String(form.get('url') ?? '').trim();
  const events = form.getAll('events').map(String);
  return { label, url, events };
}

function validEvents(events: string[]): events is WebhookEventName[] {
  return events.length > 0 && new Set(events).size === events.length && events.every(isWebhookEventName);
}

export async function createWebhookEndpoint(
  _state: WebhookFormState,
  form: FormData
): Promise<WebhookFormState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can manage webhooks.' };
  const { label, url, events } = parse(form);
  if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) {
    return { status: 'error', message: 'Enter a name between 1 and 80 characters.' };
  }
  const problem = webhookEndpointProblem(url, process.env.NODE_ENV !== 'production');
  if (problem) return { status: 'error', message: problem };
  if (!validEvents(events)) return { status: 'error', message: 'Choose at least one event.' };

  const { data, error } = await db.rpc('studio_webhook_endpoint_create', {
    p_label: label, p_url: url, p_events: events
  });
  const row = (data as { endpoint_id: string; secret: string }[] | null)?.[0];
  if (error || !row?.secret || !WEBHOOK_SECRET_PATTERN.test(row.secret)) {
    return { status: 'error', message: 'The webhook could not be created. Check the migration and owner access.' };
  }
  revalidatePath('/integrations');
  return {
    status: 'created', endpointId: row.endpoint_id, secret: row.secret,
    message: 'Webhook created. Copy the signing secret now. It will not be shown again.'
  };
}

export async function updateWebhookEndpoint(
  _state: WebhookFormState,
  form: FormData
): Promise<WebhookFormState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can manage webhooks.' };
  const endpointId = String(form.get('endpoint') ?? '');
  if (!isEnquiryId(endpointId)) return { status: 'error', message: 'That webhook was not found.' };
  const { label, url, events } = parse(form);
  if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) {
    return { status: 'error', endpointId, message: 'Enter a name between 1 and 80 characters.' };
  }
  const problem = webhookEndpointProblem(url, process.env.NODE_ENV !== 'production');
  if (problem) return { status: 'error', endpointId, message: problem };
  if (!validEvents(events)) return { status: 'error', endpointId, message: 'Choose at least one event.' };

  const { data, error } = await db.rpc('studio_webhook_endpoint_update', {
    p_endpoint: endpointId, p_label: label, p_url: url, p_events: events
  });
  if (error || data !== true) {
    return { status: 'error', endpointId, message: 'The webhook could not be updated. Check the endpoint is active.' };
  }
  revalidatePath('/integrations');
  return {
    status: 'updated', endpointId,
    message: 'Endpoint updated. The new event choices apply to the next booking change.'
  };
}

export async function retryWebhookDelivery(
  _state: WebhookRetryState,
  form: FormData
): Promise<WebhookRetryState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can retry a webhook delivery.' };
  const deliveryId = String(form.get('delivery') ?? '');
  if (!isEnquiryId(deliveryId)) return { status: 'error', message: 'That delivery was not found.' };
  const { data, error } = await db.rpc('studio_webhook_delivery_retry', { p_delivery: deliveryId });
  if (error) return { status: 'error', deliveryId, message: 'The delivery could not be retried.' };
  const outcome = typeof data === 'string' ? data : '';
  if (outcome !== 'queued') {
    const message = outcome === 'limit'
      ? `This delivery has used all ${WEBHOOK_MAX_TOTAL_ATTEMPTS} attempts. Replay it as a new delivery instead.`
      : outcome === 'not_failed' ? 'Only a failed delivery can get another attempt.'
        : outcome === 'inactive' ? 'The endpoint is paused or deleted.'
          : 'That delivery was not found.';
    return { status: 'error', deliveryId, message };
  }
  revalidatePath('/integrations');
  return {
    status: 'queued', deliveryId,
    message: 'One more attempt is queued. The worker sends the same body and signed timestamp; the signature uses the current secret.'
  };
}

export async function rotateWebhookSecret(
  _state: WebhookFormState,
  form: FormData
): Promise<WebhookFormState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can manage webhooks.' };
  const endpointId = String(form.get('endpoint') ?? '');
  if (!isEnquiryId(endpointId)) return { status: 'error', message: 'That webhook was not found.' };
  const { data, error } = await db.rpc('studio_webhook_endpoint_rotate_secret', { p_endpoint: endpointId });
  if (error || typeof data !== 'string' || !WEBHOOK_SECRET_PATTERN.test(data)) {
    return { status: 'error', message: 'The signing secret could not be rotated.' };
  }
  revalidatePath('/integrations');
  return {
    status: 'rotated', endpointId, secret: data,
    message: 'New signing secret. Copy it now. The old secret stops signing every attempt after this point, including retries of deliveries already queued.'
  };
}

export async function setWebhookEnabled(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) return;
  const endpointId = String(form.get('endpoint') ?? '');
  const enabled = String(form.get('enabled') ?? '') === 'true';
  if (!isEnquiryId(endpointId)) return;
  const { error } = await db.rpc('studio_webhook_endpoint_set_enabled', {
    p_endpoint: endpointId, p_enabled: enabled
  });
  if (!error) revalidatePath('/integrations');
}

export async function replayWebhookDelivery(
  _state: WebhookReplayState,
  form: FormData
): Promise<WebhookReplayState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can replay a webhook delivery.' };
  const deliveryId = String(form.get('delivery') ?? '');
  if (!isEnquiryId(deliveryId)) return { status: 'error', message: 'That delivery was not found.' };
  const { data, error } = await db.rpc('studio_webhook_delivery_replay', { p_delivery: deliveryId });
  if (error || typeof data !== 'string' || !isEnquiryId(data)) {
    return {
      status: 'error',
      message: 'The delivery was not replayed. Only a failed delivery from your endpoint can be replayed once.'
    };
  }
  revalidatePath('/integrations');
  return {
    status: 'queued', deliveryId: data,
    message: `Replay queued as delivery ${data.slice(0, 8)}…. The worker will send the same event with a new delivery id.`
  };
}

export async function testWebhookEndpoint(
  _state: WebhookTestState,
  form: FormData
): Promise<WebhookTestState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can send a test.' };
  const endpointId = String(form.get('endpoint') ?? '');
  if (!isEnquiryId(endpointId)) return { status: 'error', message: 'That webhook was not found.' };
  const result = await sendWebhookTest({ endpointId, db });
  revalidatePath('/integrations');
  return {
    status: result.ok ? 'success' : 'failed',
    message: result.message,
    endpointId
  };
}

export async function deleteWebhookEndpoint(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) return;
  const endpointId = String(form.get('endpoint') ?? '');
  if (!isEnquiryId(endpointId)) return;
  const { error } = await db.rpc('studio_webhook_endpoint_delete', { p_endpoint: endpointId });
  if (!error) revalidatePath('/integrations');
}
