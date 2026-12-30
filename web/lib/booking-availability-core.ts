import { availableBookingSlots, type BookingSlot, type BusyWindow } from './booking.ts';

export type BookingCalendarState = 'checked' | 'not_configured' | 'unavailable' | 'not_checked';
export type BookingWindowRange = { start: string; end: string } | null;

export interface BookingAvailability {
  available: BookingSlot[];
  calendar: BookingCalendarState;
  diary: 'ok' | 'unavailable';
}

export interface BookingDiaryRead {
  booked: string[];
  diary: 'ok' | 'unavailable';
}

export interface BookingCalendarRead {
  busy: BusyWindow[];
  calendar: BookingCalendarState;
}

/** Calendar availability may hold the public form for no more than 2 seconds. */
export const CALENDAR_AVAILABILITY_TIMEOUT_MS = 2000;

/** Filter a slot list against the diary and calendar reads (pure). */
export function finishBookingAvailability(
  slots: BookingSlot[], diary: BookingDiaryRead, calendar: BookingCalendarRead
): BookingAvailability {
  if (diary.diary === 'unavailable') return { available: [], calendar: 'not_checked', diary: 'unavailable' };
  const busy = calendar.calendar === 'checked' ? calendar.busy : [];
  return { available: availableBookingSlots(slots, diary.booked, busy), calendar: calendar.calendar, diary: 'ok' };
}
