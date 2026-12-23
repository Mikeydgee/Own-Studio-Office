import { withBookingApi } from '../../../../lib/booking-api';
import {
  BOOKING_API_SAFE_FIELDS, bookingApiError, bookingApiJson, bookingApiView, parseBookingApiInput
} from '../../../../lib/booking-api-contract';
import { loadBookingClosures } from '../../../../lib/booking-closures';
import { createPendingBooking, confirmBooking } from '../../../../lib/booking-workflow';
import { systemClient } from '../../../../lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  return withBookingApi(request, 'bookings:read', async ({ db, ownerId }) => {
    const { data, error } = await db.from('studio_bookings')
      .select(BOOKING_API_SAFE_FIELDS)
      .eq('owner_id', ownerId)
      .gte('starts_at', new Date().toISOString())
      .in('status', ['pending', 'confirmed'])
      .order('starts_at', { ascending: true })
      .limit(100);
    if (error) return bookingApiError(500, 'database_error', 'Bookings could not be read.');
    const rows = (data ?? []) as Parameters<typeof bookingApiView>[0][];
    return bookingApiJson({ data: rows.map(bookingApiView), count: rows.length });
  });
}

export async function POST(request: Request) {
  return withBookingApi(request, 'bookings:create', async ({ db, ownerId }) => {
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
    const parsed = parseBookingApiInput(value, new Date(), closures.dates);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }

    const created = await createPendingBooking(parsed.input, ownerId);
    if (!created.ok) {
      return created.code === 'slot_taken'
        ? bookingApiError(409, 'slot_taken', 'That time is already booked.')
        : bookingApiError(500, 'database_error', 'The booking could not be created.');
    }

    const confirmed = await confirmBooking(created.booking);
    if (!confirmed.ok) {
      await db.from('studio_bookings').delete().eq('id', created.booking.id);
      return bookingApiError(500, 'booking_failed', 'The booking could not be confirmed.');
    }

    const data = bookingApiView({
      id: created.booking.id,
      status: 'confirmed',
      kind: created.booking.kind,
      starts_at: created.booking.starts_at,
      created_at: created.booking.created_at ?? new Date().toISOString(),
      calendar_event_id: confirmed.event_id,
      cancelled_via: null,
      calendar_sync_at: created.booking.calendar_sync_at ?? null,
      calendar_move_at: created.booking.calendar_move_at ?? null,
      updated_at: new Date().toISOString()
    });
    return bookingApiJson({
      data, calendar: confirmed.calendar, mail: 'not_queued', event: 'booking.confirmed'
    }, 201, { location: `/api/v1/bookings/${created.booking.id}` });
  }, { idempotency: true });
}
