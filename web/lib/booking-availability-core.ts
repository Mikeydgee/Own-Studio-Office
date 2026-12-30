import { availableBookingSlots, bookingWindow, type BookingSlot, type BusyWindow } from './booking.ts';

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

export interface BookingAvailabilityDeps {
  /** Read pending and confirmed bookings in the offered window. */
  readDiary: (range: { start: string; end: string }) => PromiseLike<{ data: unknown; error: unknown }>;
  /** A truthy value means the studio calendar is connected. */
  calendarConfig: unknown;
  /** Read busy spans from the connected calendar. */
  busy?: (config: any, start: string, end: string) => Promise<BusyWindow[]>;
  /** Cap on the calendar check. After this the diary still works with a warning. */
  calendarTimeoutMs?: number;
}

/** A slow calendar must not hold the public booking form. */
export const BOOKING_CALENDAR_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Booking calendar check timed out')), timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

/**
 * Read the booking diary and, when connected, the studio calendar at the same
 * time. A calendar error or timeout marks the calendar unavailable but still
 * returns the diary slots, so the page can show the form with a warning.
 */
export async function readBookingAvailability(
  slots: BookingSlot[], deps: BookingAvailabilityDeps
): Promise<BookingAvailability> {
  const range = bookingWindow(slots);
  if (!range) return { available: [], calendar: 'not_checked', diary: 'ok' };

  // A thrown diary read is reported as unavailable, never as an open diary.
  const diaryPromise = Promise.resolve()
    .then(() => deps.readDiary(range))
    .catch(() => ({ data: null, error: { message: 'Booking diary unavailable' } }));
  let busy: BusyWindow[] = [];
  let calendar: BookingCalendarState = 'checked';
  const tasks: Promise<unknown>[] = [diaryPromise];

  if (deps.calendarConfig) {
    const timeoutMs = deps.calendarTimeoutMs ?? BOOKING_CALENDAR_TIMEOUT_MS;
    if (deps.busy) {
      tasks.push(
        withTimeout(Promise.resolve().then(() => deps.busy!(deps.calendarConfig, range.start, range.end)), timeoutMs)
          .then((rows) => { busy = Array.isArray(rows) ? rows : []; })
          .catch(() => { calendar = 'unavailable'; })
      );
    } else {
      calendar = 'unavailable';
    }
  }

  const [diaryResult] = await Promise.all(tasks) as [{ data: unknown; error: unknown } | undefined];
  if (!diaryResult || diaryResult.error || !Array.isArray(diaryResult.data)) {
    return { available: [], calendar: 'not_checked', diary: 'unavailable' };
  }
  const booked = (diaryResult.data as { starts_at?: unknown }[])
    .map((row) => typeof row?.starts_at === 'string' ? row.starts_at : '')
    .filter(Boolean);
  if (!deps.calendarConfig) {
    return { available: availableBookingSlots(slots, booked, []), calendar: 'not_configured', diary: 'ok' };
  }
  return { available: availableBookingSlots(slots, booked, busy), calendar, diary: 'ok' };
}
