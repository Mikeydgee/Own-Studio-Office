export const INBOUND_EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_.-]{0,79}$/;
export const INBOUND_PAYLOAD_MAX_CHARS = 14_000;
export const INBOUND_BODY_MAX_BYTES = 16_384;

export interface InboundEventInput {
  type: string;
  payload: Record<string, unknown>;
}

export interface InboundEventProblem {
  field: string;
  message: string;
}

export interface InboundAttemptOutcome {
  attempt: number;
  status: string;
  http_status: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface InboundDeliveryOutcome {
  delivery_id: string;
  endpoint_id: string;
  endpoint_label: string | null;
  status: string;
  attempts: number;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  attempt_history: InboundAttemptOutcome[];
}

export interface InboundRedeliveryRow {
  outcome: string;
  delivery_id: string;
  event_id: string;
  status: string;
  attempts: number;
  attempt_limit: number;
  next_attempt_at: string;
}

export interface InboundEventRow {
  event_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  source_token_name: string | null;
  source_hint: string | null;
  received_at: string;
  deliveries: number;
  delivered: number;
  failed: number;
  outcomes: InboundDeliveryOutcome[];
}

export interface InboundEventApiRow {
  event_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  source_name: string | null;
  received_at: string;
  deliveries: number;
  delivered: number;
  failed: number;
}

export interface InboundEventReadRow extends InboundEventApiRow {
  outcomes: InboundDeliveryOutcome[];
}

export const INBOUND_EVENT_DEFAULT_LIMIT = 20;
export const INBOUND_EVENT_MAX_LIMIT = 50;

export interface InboundEventCursor {
  at: string;
  id: string;
}

export interface InboundEventQuery {
  limit: number;
  type: string | null;
  since: string | null;
  until: string | null;
  cursor: InboundEventCursor | null;
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUERY_KEYS = new Set(['limit', 'type', 'since', 'until', 'cursor']);

function timeParam(search: URLSearchParams, name: string):
  { ok: true; value: string | null } | { ok: false; problem: InboundEventProblem } {
  const raw = search.get(name);
  if (raw === null) return { ok: true, value: null };
  const value = raw.trim();
  if (!TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value))) {
    return {
      ok: false,
      problem: { field: name, message: 'Use an ISO 8601 timestamp with a time zone, such as 2026-12-12T10:00:00.000Z.' }
    };
  }
  return { ok: true, value };
}

/**
 * Validate an inbound event body before any database write.
 *
 * The type is a lowercase slug (for example `order.created`) so a receiver can
 * route on it. The payload must be a JSON object and stays small enough for
 * the signed outbound envelope to fit the delivery body limit.
 */
export function parseInboundEvent(value: unknown):
  { ok: true; input: InboundEventInput } | { ok: false; problem: InboundEventProblem } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, problem: { field: 'body', message: 'Send a JSON object.' } };
  }
  const input = value as Record<string, unknown>;
  const type = typeof input.type === 'string' ? input.type.trim() : '';
  if (!type || !INBOUND_EVENT_TYPE_PATTERN.test(type)) {
    return {
      ok: false,
      problem: {
        field: 'type',
        message: 'Use a lowercase type between 1 and 80 characters: letters, digits, dots, dashes or underscores.'
      }
    };
  }
  const payload = input.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, problem: { field: 'payload', message: 'Send the payload as a JSON object.' } };
  }
  if (JSON.stringify(payload).length > INBOUND_PAYLOAD_MAX_CHARS) {
    return {
      ok: false,
      problem: { field: 'payload', message: `Keep the payload under ${INBOUND_PAYLOAD_MAX_CHARS.toLocaleString('en-GB')} characters.` }
    };
  }
  return { ok: true, input: { type, payload: payload as Record<string, unknown> } };
}

/**
 * Validate the read query before any database read. Unknown keys are refused
 * so a typo cannot silently return the wrong page.
 */
export function parseInboundEventQuery(search: URLSearchParams):
  { ok: true; query: InboundEventQuery } | { ok: false; problem: InboundEventProblem } {
  for (const key of search.keys()) {
    if (!QUERY_KEYS.has(key)) {
      return {
        ok: false,
        problem: { field: key, message: 'Unknown query parameter. Use limit, type, since, until or cursor.' }
      };
    }
  }

  const rawLimit = search.get('limit');
  let limit = INBOUND_EVENT_DEFAULT_LIMIT;
  if (rawLimit !== null) {
    const text = rawLimit.trim();
    if (!/^\d{1,3}$/.test(text) || Number(text) < 1 || Number(text) > INBOUND_EVENT_MAX_LIMIT) {
      return {
        ok: false,
        problem: { field: 'limit', message: `Use a whole number from 1 to ${INBOUND_EVENT_MAX_LIMIT}.` }
      };
    }
    limit = Number(text);
  }

  let type: string | null = null;
  if (search.has('type')) {
    const value = (search.get('type') ?? '').trim();
    if (!INBOUND_EVENT_TYPE_PATTERN.test(value)) {
      return {
        ok: false,
        problem: {
          field: 'type',
          message: 'Use a lowercase type between 1 and 80 characters: letters, digits, dots, dashes or underscores.'
        }
      };
    }
    type = value;
  }

  const since = timeParam(search, 'since');
  if (!since.ok) return since;
  const until = timeParam(search, 'until');
  if (!until.ok) return until;
  if (since.value && until.value && Date.parse(since.value) > Date.parse(until.value)) {
    return { ok: false, problem: { field: 'since', message: 'The since time must be on or before the until time.' } };
  }

  let cursor: InboundEventCursor | null = null;
  if (search.has('cursor')) {
    const value = (search.get('cursor') ?? '').trim();
    cursor = decodeInboundEventCursor(value);
    if (!cursor) {
      return { ok: false, problem: { field: 'cursor', message: 'Use the next_cursor value from the previous page.' } };
    }
  }

  return { ok: true, query: { limit, type, since: since.value, until: until.value, cursor } };
}

/** Opaque, URL-safe cursor. It carries the last row key in the page. */
export function encodeInboundEventCursor(cursor: InboundEventCursor) {
  return Buffer.from(JSON.stringify({ v: 1, a: cursor.at, i: cursor.id }), 'utf8').toString('base64url');
}

export function decodeInboundEventCursor(value: string): InboundEventCursor | null {
  if (!value || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  if (row.v !== 1) return null;
  const at = typeof row.a === 'string' && TIMESTAMP.test(row.a) && Number.isFinite(Date.parse(row.a)) ? row.a : null;
  if (!at || typeof row.i !== 'string' || !UUID.test(row.i)) return null;
  return { at, id: row.i };
}

function iso(value: string | null | undefined) {
  const date = new Date(value ?? '');
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** The list view never carries the token, its hint or another owner's rows. */
export function inboundEventView(row: InboundEventApiRow) {
  return {
    id: row.event_id,
    type: row.event_type,
    payload: row.payload,
    received_at: iso(row.received_at) ?? row.received_at,
    source: { name: row.source_name },
    deliveries: { total: row.deliveries, delivered: row.delivered, failed: row.failed }
  };
}

function outcomeView(row: InboundDeliveryOutcome) {
  return {
    id: row.delivery_id,
    endpoint: { id: row.endpoint_id, label: row.endpoint_label },
    status: row.status,
    attempts: row.attempts,
    last_status: row.last_status,
    last_error: row.last_error,
    created_at: iso(row.created_at) ?? row.created_at,
    updated_at: iso(row.updated_at) ?? row.updated_at,
    delivered_at: row.delivered_at ? iso(row.delivered_at) ?? row.delivered_at : null,
    attempt_history: (row.attempt_history ?? []).map((attempt) => ({
      attempt: attempt.attempt,
      status: attempt.status,
      http_status: attempt.http_status,
      error: attempt.error,
      started_at: iso(attempt.started_at) ?? attempt.started_at,
      finished_at: attempt.finished_at ? iso(attempt.finished_at) ?? attempt.finished_at : null
    }))
  };
}

/** The detail view adds per-delivery outcomes in delivery creation order. */
export function inboundEventDetailView(row: InboundEventReadRow) {
  return {
    ...inboundEventView(row),
    deliveries: (row.outcomes ?? []).map(outcomeView)
  };
}

/** A queued redelivery. The worker records the next attempt through the usual path. */
export function inboundRedeliveryView(row: InboundRedeliveryRow) {
  return {
    id: row.delivery_id,
    event_id: row.event_id,
    status: row.status,
    attempts: row.attempts,
    attempt_limit: row.attempt_limit,
    next_attempt_at: iso(row.next_attempt_at) ?? row.next_attempt_at
  };
}

/** Map one redelivery outcome to a safe JSON error, or null when queued. */
export function inboundRedeliverProblem(outcome: string):
  { status: number; code: string; message: string; field?: string } | null {
  if (outcome === 'ok') return null;
  if (outcome === 'missing_event') {
    return { status: 404, code: 'not_found', message: 'No event has that id.' };
  }
  if (outcome === 'missing_delivery') {
    return { status: 404, code: 'not_found', message: 'No delivery has that id.' };
  }
  if (outcome === 'mismatch') {
    return {
      status: 400, code: 'invalid_input',
      message: 'The delivery does not belong to this event.', field: 'delivery'
    };
  }
  if (outcome === 'inactive') {
    return { status: 409, code: 'delivery_inactive', message: 'The endpoint is paused or deleted.' };
  }
  if (outcome === 'busy') {
    return { status: 409, code: 'delivery_busy', message: 'The delivery is being sent. Try again in a moment.' };
  }
  if (outcome === 'limit') {
    return { status: 409, code: 'attempt_limit', message: 'This delivery has used all 8 attempts.' };
  }
  return { status: 500, code: 'delivery_failed', message: 'The delivery could not be queued.' };
}
