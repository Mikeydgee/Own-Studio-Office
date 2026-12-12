import { withBookingApi } from '../../../../lib/booking-api';
import { bookingApiError, bookingApiJson } from '../../../../lib/booking-api-contract';
import {
  INBOUND_BODY_MAX_BYTES, encodeInboundEventCursor, inboundEventView, parseInboundEvent,
  parseInboundEventQuery, type InboundEventApiRow
} from '../../../../lib/inbound-events';

export const dynamic = 'force-dynamic';

/** One page of received events, newest first, with an optional type and time filter. */
export async function GET(request: Request) {
  return withBookingApi(request, 'events:read', async ({ db, ownerId }) => {
    const parsed = parseInboundEventQuery(new URL(request.url).searchParams);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }
    const query = parsed.query;
    const { data, error } = await db.rpc('studio_api_event_page', {
      p_owner: ownerId,
      p_limit: query.limit + 1,
      p_type: query.type,
      p_since: query.since,
      p_until: query.until,
      p_cursor_at: query.cursor?.at ?? null,
      p_cursor_id: query.cursor?.id ?? null
    });
    if (error) {
      return bookingApiError(500, 'database_error', 'Received events could not be read.');
    }
    const found = (data ?? []) as InboundEventApiRow[];
    const rows = found.slice(0, query.limit);
    const last = rows[rows.length - 1];
    return bookingApiJson({
      data: rows.map(inboundEventView),
      pagination: {
        limit: query.limit,
        has_more: found.length > query.limit,
        next_cursor: found.length > query.limit && last
          ? encodeInboundEventCursor({ at: last.received_at, id: last.event_id })
          : null
      },
      filters: { type: query.type, since: query.since, until: query.until }
    });
  });
}

/**
 * Accept one typed event from an external tool. The event is stored with its
 * type, payload, source token and received time, then fanned out to every
 * active endpoint subscribed to `integration.event`. The worker sends the
 * resulting deliveries with the same signature and retry rules as bookings.
 */
export async function POST(request: Request) {
  return withBookingApi(request, 'events:write', async ({ db, tokenId, ownerId }) => {
    const length = Number(request.headers.get('content-length') ?? 0);
    if (Number.isFinite(length) && length > INBOUND_BODY_MAX_BYTES) {
      return bookingApiError(413, 'body_too_large', 'Keep the JSON body under 16 KiB.');
    }

    let value: unknown;
    try {
      value = await request.json();
    } catch {
      return bookingApiError(400, 'invalid_json', 'Send a valid JSON object.');
    }
    const parsed = parseInboundEvent(value);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }

    const { data, error } = await db.rpc('studio_inbound_event_accept', {
      p_owner: ownerId, p_token: tokenId, p_type: parsed.input.type, p_payload: parsed.input.payload
    });
    if (error) {
      return bookingApiError(500, 'database_error', 'The event could not be stored.');
    }
    const row = (data as { event_id: string; received_at: string; deliveries: number }[] | null)?.[0];
    if (!row) {
      return bookingApiError(413, 'event_too_large', 'The event is too large to store or fan out.');
    }

    return bookingApiJson({
      data: {
        id: row.event_id,
        type: parsed.input.type,
        received_at: row.received_at,
        deliveries: row.deliveries
      }
    }, 202);
  }, { idempotency: true });
}
