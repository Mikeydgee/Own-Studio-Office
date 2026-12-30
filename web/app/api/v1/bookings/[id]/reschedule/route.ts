import { withBookingApi } from '../../../../../../lib/booking-api';
import {
  bookingApiError, bookingApiJson, bookingApiRescheduleView, bookingApiView, bookingRescheduleError,
  parseRescheduleApiInput
} from '../../../../../../lib/booking-api-contract';
import { loadBookingClosures } from '../../../../../../lib/booking-closures';
import { requestBookingReschedule, type BookingWorkflowRow } from '../../../../../../lib/booking-workflow';
import { systemClient } from '../../../../../../lib/supabase';
import { isEnquiryId } from '../../../../../../lib/studio';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WORKFLOW_FIELDS = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,created_at,cancelled_via,calendar_sync_at,calendar_move_at';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBookingApi(request, 'bookings:reschedule', async ({ db, ownerId }) => {
    const { id } = await params;
    if (!isEnquiryId(id)) {
      return bookingApiError(400, 'invalid_input', 'The booking id must be a UUID.', 'id');
    }

    const length = Number(request.headers.get('content-length') ?? 0);
    if (Number.isFinite(length) && length > 16_384) {
      return bookingApiError(413, 'body_too_large', 'Keep the JSON body under 16 KiB.');
    }
    let value: unknown;
    try {
      value = await request.json();
    } catch {
      return bookingApiError(400, 'invalid_json', 'Send a valid JSON object.');
    }
    const closures = await loadBookingClosures(systemClient());
    if (closures.unavailable) {
      return bookingApiError(500, 'database_error', 'Availability could not be read.');
    }
    const parsed = parseRescheduleApiInput(value, new Date(), closures.dates);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }

    const { data, error } = await db.from('studio_bookings')
      .select(WORKFLOW_FIELDS).eq('id', id).eq('owner_id', ownerId).maybeSingle();
    if (error) return bookingApiError(500, 'database_error', 'The booking could not be read.');
    if (!data) return bookingApiError(404, 'not_found', 'No booking has that id.');

    const booking = data as BookingWorkflowRow;
    const requested = await requestBookingReschedule(booking, parsed.starts_at);
    if (!requested.ok) {
      const problem = bookingRescheduleError(requested.code);
      if (!problem) return bookingApiError(500, 'booking_failed', 'The reschedule request could not be saved.');
      return bookingApiError(problem.status, problem.code, problem.message, problem.field);
    }

    const view = bookingApiView({
      id: booking.id,
      status: booking.status,
      kind: booking.kind,
      starts_at: booking.starts_at,
      created_at: booking.created_at ?? new Date().toISOString(),
      calendar_event_id: booking.calendar_event_id,
      cancelled_via: booking.cancelled_via ?? null,
      calendar_sync_at: booking.calendar_sync_at ?? null,
      calendar_move_at: booking.calendar_move_at ?? null,
      updated_at: new Date().toISOString()
    });
    return bookingApiJson({
      data: view,
      reschedule: bookingApiRescheduleView(requested.requested_starts_at ?? parsed.starts_at),
      mail: 'not_queued',
      event: 'booking.reschedule_requested'
    });
  }, { idempotency: true });
}
