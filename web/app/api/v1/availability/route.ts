import { withBookingApi } from '../../../../lib/booking-api';
import {
  bookingApiError, bookingApiJson, bookingApiService, bookingApiSlot, parseAvailabilityQuery
} from '../../../../lib/booking-api-contract';
import { BOOKING_DAYS, bookingSlots, bookingSlotsBetween } from '../../../../lib/booking';
import { bookingAvailability } from '../../../../lib/booking-availability';
import { loadBookingClosures } from '../../../../lib/booking-closures';
import { systemClient } from '../../../../lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  return withBookingApi(request, 'availability:read', async () => {
    const parsed = parseAvailabilityQuery(new URL(request.url).searchParams);
    if (!parsed.ok) {
      return bookingApiError(400, 'invalid_input', parsed.problem.message, parsed.problem.field);
    }

    const closures = await loadBookingClosures(systemClient());
    if (closures.unavailable) {
      return bookingApiError(500, 'database_error', 'Availability could not be read.');
    }
    const now = new Date();
    const slots = bookingSlotsBetween(
      bookingSlots(now, BOOKING_DAYS, closures.dates), parsed.query.from, parsed.query.to
    );
    const availability = await bookingAvailability(slots);
    if (availability.diary === 'unavailable') {
      return bookingApiError(500, 'database_error', 'Availability could not be read.');
    }
    if (availability.calendar === 'unavailable') {
      return bookingApiError(503, 'calendar_unavailable', 'The studio calendar could not be checked.');
    }

    const service = bookingApiService(parsed.query.service);
    const data = availability.available.map((slot) => bookingApiSlot(slot, parsed.query.service));
    return bookingApiJson({
      service,
      range: { from: parsed.query.from, to: parsed.query.to, timezone: service.timezone },
      calendar: availability.calendar,
      count: data.length,
      data
    });
  });
}
