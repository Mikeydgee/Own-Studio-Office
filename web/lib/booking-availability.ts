import 'server-only';
import {
  readBookingAvailability, type BookingAvailability, type BookingCalendarState
} from './booking-availability-core.ts';
import type { BookingSlot, BusyWindow } from './booking.ts';
import { bookingBusy } from './calendar-booking.ts';
import { googleCalendarConfig } from './google-calendar.ts';
import { systemClient } from './supabase.ts';

export type { BookingAvailability, BookingCalendarState } from './booking-availability-core.ts';
export { BOOKING_CALENDAR_TIMEOUT_MS } from './booking-availability-core.ts';

export interface BookingAvailabilityOptions {
  calendarTimeoutMs?: number;
  config?: ReturnType<typeof googleCalendarConfig> | null;
  busy?: (config: any, start: string, end: string) => Promise<BusyWindow[]>;
  client?: { from: (table: string) => any };
}

/**
 * Read the booking diary and, when connected, the studio calendar. The public
 * form and the versioned API both use this one path, so they agree on clashes
 * and on the reported calendar state.
 */
export async function bookingAvailability(
  slots: BookingSlot[], options: BookingAvailabilityOptions = {}
): Promise<BookingAvailability> {
  const client = options.client ?? systemClient();
  const config = options.config === undefined ? googleCalendarConfig() : options.config;
  return readBookingAvailability(slots, {
    calendarConfig: config ?? null,
    busy: options.busy ?? bookingBusy,
    calendarTimeoutMs: options.calendarTimeoutMs,
    readDiary: async (range) => {
      const result = await client.from('studio_bookings').select('starts_at')
        .in('status', ['pending', 'confirmed'])
        .gte('starts_at', range.start)
        .lte('starts_at', range.end);
      return { data: result.data, error: result.error };
    }
  });
}
