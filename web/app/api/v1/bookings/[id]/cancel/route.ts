import { withBookingApi } from '../../../../../../lib/booking-api';
import { bookingApiError, bookingApiJson, bookingApiView } from '../../../../../../lib/booking-api-contract';
import { cancelBooking, type BookingWorkflowRow } from '../../../../../../lib/booking-workflow';
import { isEnquiryId } from '../../../../../../lib/studio';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WORKFLOW_FIELDS = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,created_at,cancelled_via,calendar_sync_at,calendar_move_at';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBookingApi(request, 'bookings:cancel', async ({ db, ownerId }) => {
    const { id } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The booking id must be a UUID.', 'id');
    }
    const { data, error } = await db.from('studio_bookings')
      .select(WORKFLOW_FIELDS).eq('id', id).eq('owner_id', ownerId).maybeSingle();
    if (error) return bookingApiError(500, 'database_error', 'The booking could not be read.');
    if (!data) return bookingApiError(404, 'not_found', 'No booking has that id.');

    const booking = data as BookingWorkflowRow;
    if (booking.status === 'cancelled') {
      return bookingApiError(409, 'already_cancelled', 'This booking is already cancelled.');
    }

    const cancelled = await cancelBooking(booking);
    if (!cancelled.ok) {
      return bookingApiError(500, 'booking_failed', 'The booking could not be cancelled.');
    }
    const view = bookingApiView({
      id: booking.id,
      status: 'cancelled',
      kind: booking.kind,
      starts_at: booking.starts_at,
      created_at: booking.created_at ?? new Date().toISOString(),
      calendar_event_id: cancelled.event_id,
      cancelled_via: 'studio',
      calendar_sync_at: booking.calendar_sync_at ?? null,
      calendar_move_at: booking.calendar_move_at ?? null,
      updated_at: new Date().toISOString()
    });
    return bookingApiJson({
      data: view, calendar: cancelled.calendar, mail: 'not_queued', event: 'booking.cancelled'
    });
  }, { idempotency: true });
}
