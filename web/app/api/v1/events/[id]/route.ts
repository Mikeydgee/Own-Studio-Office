import { withBookingApi } from '../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson } from '../../../../../lib/booking-api-contract';
import {
  inboundEventDetailView, type InboundEventReadRow
} from '../../../../../lib/inbound-events';
import { isEnquiryId } from '../../../../../lib/studio';

export const dynamic = 'force-dynamic';

/** One received event with the outcome of each webhook delivery it fanned out to. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBookingApi(request, 'events:read', async ({ db, ownerId }) => {
    const { id } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The event id must be a UUID.', 'id');
    }
    const { data, error } = await db.rpc('studio_api_event_read', { p_owner: ownerId, p_event: id });
    if (error) {
      return bookingApiError(500, 'database_error', 'The event could not be read.');
    }
    const row = (data as InboundEventReadRow[] | null)?.[0];
    if (!row) {
      return bookingApiError(404, 'not_found', 'No event has that id.');
    }
    return bookingApiJson({ data: inboundEventDetailView(row) });
  });
}
