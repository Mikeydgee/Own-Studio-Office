import { withBookingApi } from '../../../../lib/booking-api';
import { bookingApiError, bookingApiJson } from '../../../../lib/booking-api-contract';
import { INBOUND_BODY_MAX_BYTES, parseInboundEvent } from '../../../../lib/inbound-events';

export const dynamic = 'force-dynamic';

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
  });
}
