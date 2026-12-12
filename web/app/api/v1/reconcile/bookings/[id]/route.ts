import { withBookingApi } from '../../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson, bookingApiView } from '../../../../../../lib/booking-api-contract';
import { isEnquiryId } from '../../../../../../lib/studio';

export const dynamic = 'force-dynamic';

interface ReconcileRow {
  id: string;
  status: string;
  kind: string;
  starts_at: string;
  created_at: string;
  calendar_event_id: string | null;
  cancelled_via: string | null;
  calendar_sync_at: string | null;
  calendar_move_at: string | null;
  updated_at: string;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBookingApi(request, 'bookings:reconcile', async ({ db, ownerId }) => {
    const { id } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The booking id must be a UUID.', 'id');
    }
    const { data, error } = await db.rpc('studio_api_booking_read', {
      p_owner: ownerId, p_id: id
    });
    if (error) return bookingApiError(500, 'database_error', 'The booking could not be read.');
    const row = (data as ReconcileRow[] | null)?.[0];
    if (!row) return bookingApiError(404, 'not_found', 'No booking has that id.');
    return bookingApiJson({ data: bookingApiView(row) });
  });
}
