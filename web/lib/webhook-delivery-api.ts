import { isEnquiryId } from './studio.ts';

export const WEBHOOK_DELIVERY_DEFAULT_LIMIT = 25;
export const WEBHOOK_DELIVERY_MAX_LIMIT = 50;
export const WEBHOOK_DELIVERY_STATUSES = ['queued', 'sending', 'delivered', 'failed', 'skipped'] as const;
export type WebhookDeliveryStatus = typeof WEBHOOK_DELIVERY_STATUSES[number];

export interface WebhookDeliverySource {
  delivery_id: string;
  endpoint_id: string;
  endpoint_label: string;
  event_id: string;
  event_name: string;
  status: string;
  attempts: number;
  last_response_code: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  replay_of: string | null;
  replayed_at: string | null;
  replay_id: string | null;
}

export interface WebhookDeliveryApiView {
  id: string;
  event_id: string;
  event: string;
  endpoint_id: string;
  endpoint_label: string;
  status: string;
  attempts: number;
  last_response_code: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  replay_of: string | null;
  replayed_at: string | null;
  replay_id: string | null;
}

export interface WebhookDeliveryQuery {
  limit: number;
  endpoint: string | null;
  status: WebhookDeliveryStatus | null;
}

export type WebhookDeliveryQueryProblem = { field: string; message: string };

function iso(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function requiredIso(value: string) {
  return iso(value) ?? new Date(0).toISOString();
}

/**
 * A delivery row is safe when it identifies the delivery, event and endpoint,
 * and reports status. The URL, signing secret, raw request body and owner
 * columns never enter the API projection.
 */
export function webhookDeliveryView(row: WebhookDeliverySource): WebhookDeliveryApiView {
  return {
    id: row.delivery_id,
    event_id: row.event_id,
    event: row.event_name,
    endpoint_id: row.endpoint_id,
    endpoint_label: row.endpoint_label,
    status: row.status,
    attempts: row.attempts,
    last_response_code: row.last_response_code,
    last_error: row.last_error,
    created_at: requiredIso(row.created_at),
    updated_at: requiredIso(row.updated_at),
    delivered_at: iso(row.delivered_at),
    replay_of: row.replay_of,
    replayed_at: iso(row.replayed_at),
    replay_id: row.replay_id
  };
}

/** Parse the list query before any database read. */
export function parseWebhookDeliveryQuery(search: URLSearchParams):
  { ok: true; query: WebhookDeliveryQuery } | { ok: false; problem: WebhookDeliveryQueryProblem } {
  const rawLimit = (search.get('limit') ?? '').trim();
  let limit = WEBHOOK_DELIVERY_DEFAULT_LIMIT;
  if (rawLimit) {
    if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > WEBHOOK_DELIVERY_MAX_LIMIT) {
      return {
        ok: false,
        problem: {
          field: 'limit',
          message: `Use a limit between 1 and ${WEBHOOK_DELIVERY_MAX_LIMIT}.`
        }
      };
    }
    limit = Number(rawLimit);
  }

  const endpoint = (search.get('endpoint') ?? '').trim();
  if (endpoint && !isEnquiryId(endpoint)) {
    return { ok: false, problem: { field: 'endpoint', message: 'Use a webhook endpoint UUID.' } };
  }

  const rawStatus = (search.get('status') ?? '').trim();
  if (rawStatus && !(WEBHOOK_DELIVERY_STATUSES as readonly string[]).includes(rawStatus)) {
    return {
      ok: false,
      problem: {
        field: 'status',
        message: `Use one of ${WEBHOOK_DELIVERY_STATUSES.join(', ')}.`
      }
    };
  }

  return {
    ok: true,
    query: {
      limit,
      endpoint: endpoint || null,
      status: (rawStatus || null) as WebhookDeliveryStatus | null
    }
  };
}
