import 'server-only';
import {
  availableBookingSlots, bookingWindow, type BookingSlot, type BusyWindow
} from './booking.ts';
import { bookingBusy } from './calendar-booking.ts';
import { googleCalendarConfig } from './google-calendar.ts';
import { systemClient } from './supabase.ts';

export type BookingCalendarState = 'checked' | 'not_configured' | 'unavailable' | 'not_checked';

export interface BookingAvailability {
  available: BookingSlot[];
  calendar: BookingCalendarState;
  diary: 'ok' | 'unavailable';
}

/**
 * Read the booking diary and, when connected, the studio calendar. The public
 * form and the versioned API both use this one path, so they agree on clashes
 * and on the reported calendar state.
 */
export async function bookingAvailability(slots: BookingSlot[]): Promise<BookingAvailability> {
  const range = bookingWindow(slots);
  if (!range) return { available: [], calendar: 'not_checked', diary: 'ok' };

  const { data, error } = await systemClient().from('studio_bookings')
    .select('starts_at')
    .in('status', ['pending', 'confirmed'])
    .gte('starts_at', range.start)
    .lte('starts_at', range.end);
  if (error) return { available: [], calendar: 'not_checked', diary: 'unavailable' };
  const booked = ((data ?? []) as { starts_at: string }[]).map((row) => row.starts_at);

  const config = googleCalendarConfig();
  if (!config) {
    return { available: availableBookingSlots(slots, booked, []), calendar: 'not_configured', diary: 'ok' };
  }

  let busy: BusyWindow[] = [];
  let calendar: BookingCalendarState = 'checked';
  try {
    busy = await bookingBusy(config, range.start, range.end);
  } catch {
    calendar = 'unavailable';
  }
  return { available: availableBookingSlots(slots, booked, busy), calendar, diary: 'ok' };
}
