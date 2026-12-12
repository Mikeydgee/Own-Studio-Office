import { withBookingApi } from '../../../../../lib/booking-api';
import {
  BOOKING_API_SAFE_FIELDS, bookingApiError, bookingApiJson, bookingApiView
} from '../../../../../lib/booking-api-contract';
import { isEnquiryId } from '../../../../../lib/studio';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBookingApi(request, 'bookings:read', async ({ db, ownerId }) => {
    const { id } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The booking id must be a UUID.', 'id');
    }
    const { data, error } = await db.from('studio_bookings')
      .select(BOOKING_API_SAFE_FIELDS).eq('id', id).eq('owner_id', ownerId).maybeSingle();
    if (error) return bookingApiError(500, 'database_error', 'The booking could not be read.');
    if (!data) return bookingApiError(404, 'not_found', 'No booking has that id.');
    return bookingApiJson({ data: bookingApiView(data as Parameters<typeof bookingApiView>[0]) });
  });
}
