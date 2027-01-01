import 'server-only';
import { raceTimeout, type BookingSlot, type BusyWindow } from './booking.ts';
import {
  CALENDAR_AVAILABILITY_TIMEOUT_MS, finishBookingAvailability, readBookingAvailability,
  type BookingAvailability, type BookingCalendarRead, type BookingCalendarState,
  type BookingDiaryRead, type BookingWindowRange
} from './booking-availability-core.ts';
import { bookingBusy } from './calendar-booking.ts';
import { googleCalendarConfig } from './google-calendar.ts';
import { systemClient } from './supabase.ts';

export { finishBookingAvailability, CALENDAR_AVAILABILITY_TIMEOUT_MS } from './booking-availability-core.ts';
export { BOOKING_CALENDAR_TIMEOUT_MS } from './booking-availability-core.ts';
export type {
  BookingAvailability, BookingCalendarRead, BookingCalendarState, BookingDiaryRead, BookingWindowRange
} from './booking-availability-core.ts';

/** Read the requested slots in the booking diary. */
export async function readBookingDiary(range: BookingWindowRange): Promise<BookingDiaryRead> {
  if (!range) return { booked: [], diary: 'ok' };
  const { data, error } = await systemClient().from('studio_bookings')
    .select('starts_at')
    .in('status', ['pending', 'confirmed'])
    .gte('starts_at', range.start)
    .lte('starts_at', range.end);
  if (error) return { booked: [], diary: 'unavailable' };
  return { booked: ((data ?? []) as { starts_at: string }[]).map((row) => row.starts_at), diary: 'ok' };
}

/** Read the connected studio calendar, bounded to 2 seconds including the token grant. */
export async function readBookingCalendar(range: BookingWindowRange): Promise<BookingCalendarRead> {
  if (!range) return { busy: [], calendar: 'not_checked' };
  const config = googleCalendarConfig();
  if (!config) return { busy: [], calendar: 'not_configured' };
  try {
    const busy = await raceTimeout(
      bookingBusy(config, range.start, range.end, false, CALENDAR_AVAILABILITY_TIMEOUT_MS),
      CALENDAR_AVAILABILITY_TIMEOUT_MS
    );
    return { busy, calendar: 'checked' };
  } catch {
    return { busy: [], calendar: 'unavailable' };
  }
}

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
