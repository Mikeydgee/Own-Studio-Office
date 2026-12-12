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
