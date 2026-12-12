import { withBookingApi } from '../../../../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson } from '../../../../../../../../lib/booking-api-contract';
import {
  inboundRedeliverProblem, inboundRedeliveryView,
  type InboundRedeliveryRow
} from '../../../../../../../../lib/inbound-events';
import { isEnquiryId } from '../../../../../../../../lib/studio';

export const dynamic = 'force-dynamic';

/**
 * Queue one more attempt for one webhook delivery. The delivery keeps its
 * event id, raw body and signed timestamp, so the receiver sees the same event
 * and signature. The worker records the new attempt through the usual path.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; deliveryId: string }> }
) {
  return withBookingApi(request, 'deliveries:redeliver', async ({ db, ownerId }) => {
    const { id, deliveryId } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The event id must be a UUID.', 'event');
    }
    if (!isEnquiryId(deliveryId)) {
      return bookingApiError(400, 'invalid_input', 'The delivery id must be a UUID.', 'delivery');
    }

    const body = (await request.text()).trim();
    if (body) {
      let value: unknown;
      try {
        value = JSON.parse(body);
      } catch {
        return bookingApiError(400, 'invalid_json', 'Send an empty body or a valid JSON object.', 'body');
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return bookingApiError(400, 'invalid_input', 'Send an empty body or a valid JSON object.', 'body');
      }
      const key = Object.keys(value as Record<string, unknown>)[0];
      if (key) {
        return bookingApiError(400, 'invalid_input', 'This route accepts no body fields.', key);
      }
    }

    const { data, error } = await db.rpc('studio_api_delivery_redeliver', {
      p_owner: ownerId, p_event: id, p_delivery: deliveryId
    });
    if (error) {
      return bookingApiError(500, 'database_error', 'The delivery could not be queued.');
    }
    const row = (data as InboundRedeliveryRow[] | null)?.[0];
    if (!row) {
      return bookingApiError(500, 'database_error', 'The delivery could not be queued.');
    }
    const problem = inboundRedeliverProblem(row.outcome);
    if (problem) {
      return bookingApiError(problem.status, problem.code, problem.message, problem.field);
    }
    return bookingApiJson({
      data: inboundRedeliveryView(row),
      message: 'The delivery is queued for another attempt.'
    }, 202);
  });
}
