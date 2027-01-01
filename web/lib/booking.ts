import { englandWalesHolidays } from './uk-bank-holidays.ts';

export const BOOKING_KINDS = {
  consultation: 'Consultation',
  site_visit: 'Site visit'
} as const;

export type BookingKind = keyof typeof BOOKING_KINDS;
export const isBookingKind = (value: string): value is BookingKind => Object.hasOwn(BOOKING_KINDS, value);

export const SLOT_MINUTES = 60;
export const BOOKING_TIMEZONE = 'Europe/London';
export const BOOKING_LOCATION = 'Own. Interior Design';
const SLOT_MS = SLOT_MINUTES * 60_000;
const SLOT_HOURS = [10, 14] as const;
const LEAD_MS = 2 * 60 * 60_000;
export const BOOKING_DAYS = 14;

export interface BookingSlot { start: string; label: string }
export interface BookingService {
  kind: BookingKind;
  name: string;
  duration_minutes: number;
  timezone: string;
  location: string;
}
export const BOOKING_DURATIONS: Record<BookingKind, number> = { consultation: 30, site_visit: 60 };
export const BOOKING_SERVICES: BookingService[] = (Object.keys(BOOKING_KINDS) as BookingKind[]).map((kind) => ({
  kind, name: BOOKING_KINDS[kind], duration_minutes: BOOKING_DURATIONS[kind],
  timezone: BOOKING_TIMEZONE, location: BOOKING_LOCATION
}));
export function bookingService(value: string): BookingService | null {
  return isBookingKind(value) ? BOOKING_SERVICES.find((service) => service.kind === value) ?? null : null;
}
export interface BusyWindow { start: string; end: string }
export interface BookingInput {
  name: string;
  email: string;
  phone: string;
  kind: string;
  slot: string;
  notes: string;
}
export interface BookingValues {
  name?: string; email?: string; phone?: string; kind?: string; slot?: string; notes?: string; consent?: string;
}

export interface BookingState {
  ok?: boolean;
  message?: string;
  when?: string;
  values?: BookingValues;
}

/**
 * Keep the visitor's typed values on every error so the form can echo them
 * back instead of clearing the fields after a failed submit. Trims and caps
 * each field to the same limits the validator and the database use.
 */
export function bookingValuesFromForm(read: (name: string) => unknown): BookingValues {
  const text = (key: string) => String(read(key) ?? '').trim();
  return {
    name: text('name').slice(0, 120),
    email: text('email').slice(0, 254),
    phone: text('phone').slice(0, 40),
    kind: text('kind'),
    slot: text('slot'),
    notes: text('notes').slice(0, 2000),
    consent: read('consent') === 'yes' ? 'yes' : ''
  };
}

export interface ClientBooking {
  name: string;
  kind: string;
  starts_at: string;
  status: string;
  requested_starts_at: string | null;
  reschedule_status: string | null;
}

const datePartsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
});
const offsetFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', timeZoneName: 'longOffset'
});
const slotLabelFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function londonDateParts(date: Date) {
  const parts = Object.fromEntries(datePartsFormat.formatToParts(date).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

function londonOffsetMinutes(date: Date) {
  const name = offsetFormat.formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name);
  if (!match?.[1]) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

function londonInstant(year: number, month: number, day: number, hour: number) {
  const base = Date.UTC(year, month - 1, day, hour, 0, 0);
  let guess = base;
  for (let pass = 0; pass < 3; pass += 1) {
    guess = base - londonOffsetMinutes(new Date(guess)) * 60_000;
  }
  return guess;
}

// Weekday slots at 10:00 and 14:00 London time, excluding weekends, bank
// holidays and owner closure dates. A slot needs two hours' notice.
export function bookingSlots(
  now = new Date(), days = BOOKING_DAYS, closures: readonly string[] = []
): BookingSlot[] {
  const today = londonDateParts(now);
  const closed = closures.length ? new Set(closures) : null;
  const slots: BookingSlot[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset, 12));
    const day = date.toISOString().slice(0, 10);
    if (englandWalesHolidays.has(day) || closed?.has(day)) continue;
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const hour of SLOT_HOURS) {
      const start = londonInstant(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour);
      if (start < now.getTime() + LEAD_MS) continue;
      slots.push({ start: new Date(start).toISOString(), label: slotLabelFormat.format(new Date(start)) });
    }
  }
  return slots;
}

export function slotIsAllowed(slot: string, now = new Date(), closures: readonly string[] = []) {
  const at = Date.parse(slot);
  return Number.isFinite(at) && bookingSlots(now, BOOKING_DAYS, closures).some((item) => Date.parse(item.start) === at);
}

export function availableBookingSlots(slots: BookingSlot[], booked: string[], busy: BusyWindow[]): BookingSlot[] {
  const taken = new Set(booked.map((value) => Date.parse(value)).filter(Number.isFinite));
  const spans = busy
    .map(({ start, end }) => ({ start: Date.parse(start), end: Date.parse(end) }))
    .filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end));
  return slots.filter(({ start }) => {
    const at = Date.parse(start);
    if (!Number.isFinite(at) || taken.has(at)) return false;
    const end = at + SLOT_MS;
    return !spans.some((busySpan) => busySpan.start < end && busySpan.end > at);
  });
}

export function bookingSlotsBetween(slots: BookingSlot[], from: string, to: string) {
  return slots.filter(({ start }) => {
    const parts = londonDateParts(new Date(start));
    const day = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    return day >= from && day <= to;
  });
}

export function bookingWindow(slots: BookingSlot[]) {
  if (!slots.length) return null;
  return {
    start: slots[0].start,
    end: new Date(Date.parse(slots[slots.length - 1].start) + SLOT_MS).toISOString()
  };
}

export function bookingProblem(input: BookingInput, now = new Date(), closures: readonly string[] = []): string | null {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  const notes = input.notes.trim();
  if (!name || name.length > 120) return 'Enter your name. Use 120 characters or fewer.';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
  if (phone.length > 40) return 'Keep the phone number to 40 characters or fewer.';
  if (!isBookingKind(input.kind)) return 'Choose a consultation or a site visit.';
  if (!slotIsAllowed(input.slot, now, closures)) return 'Choose one of the available times.';
  if (notes.length > 2000) return 'Keep your note to 2,000 characters or fewer.';
  return null;
}

export function formatBookingDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateTimeFormat.format(date) : 'the requested time';
}

export type BookingEmailKind = 'confirmed' | 'cancelled';

export function bookingEmailSubject(input: { kind: BookingKind; status: BookingEmailKind }) {
  return input.status === 'confirmed'
    ? `Your ${BOOKING_KINDS[input.kind].toLowerCase()} is confirmed — Own. Interior Design`
    : 'Booking update — Own. Interior Design';
}

export function bookingEmailBody(input: {
  name: string; kind: BookingKind; starts_at: string; status: BookingEmailKind; manage_url?: string | null;
}) {
  const first = input.name.trim().split(/\s+/)[0] || 'there';
  const label = BOOKING_KINDS[input.kind].toLowerCase();
  const when = formatBookingDate(input.starts_at);
  const lines = input.status === 'cancelled'
    ? [
      `Hello ${first},`,
      '',
      `Your ${label} on ${when} (Europe/London) has been cancelled.`,
      '',
      'Reply to this email if you would like to arrange another time.',
      '',
      'With best wishes,',
      'John',
      'Own. Interior Design'
    ]
    : [
      `Hello ${first},`,
      '',
      `Your ${label} is confirmed for ${when} (Europe/London).`,
      '',
      ...(input.manage_url ? [
        'You can change or cancel this booking here:',
        input.manage_url,
        ''
      ] : []),
      'Please reply to this email if you need to change the time.',
      '',
      'With best wishes,',
      'John',
      'Own. Interior Design'
    ];
  return lines.join('\n').slice(0, 8000);
}

export type BookingRescheduleDecision = 'accepted' | 'declined';

export function bookingRescheduleEmailSubject(kind: BookingKind, decision: BookingRescheduleDecision) {
  return decision === 'accepted'
    ? `Your ${BOOKING_KINDS[kind].toLowerCase()} has moved — Own. Interior Design`
    : 'Your booking time could not be changed — Own. Interior Design';
}

export function bookingRescheduleEmailBody(input: {
  name: string; kind: BookingKind; decision: BookingRescheduleDecision;
  original_starts_at: string; requested_starts_at: string; manage_url: string;
}) {
  const first = input.name.trim().split(/\s+/)[0] || 'there';
  const label = BOOKING_KINDS[input.kind].toLowerCase();
  const original = formatBookingDate(input.original_starts_at);
  const requested = formatBookingDate(input.requested_starts_at);
  const lines = input.decision === 'accepted'
    ? [
      `Hello ${first},`,
      '',
      `Your ${label} has moved to ${requested} (Europe/London).`,
      '',
      'You can change or cancel this booking here:',
      input.manage_url,
      '',
      'Please reply to this email if you need to change the time.',
      '',
      'With best wishes,',
      'John',
      'Own. Interior Design'
    ]
    : [
      `Hello ${first},`,
      '',
      `We could not move your ${label} to ${requested} (Europe/London).`,
      '',
      `Your original time, ${original} (Europe/London), is still booked.`,
      '',
      'You can ask for another time or cancel this booking here:',
      input.manage_url,
      '',
      'With best wishes,',
      'John',
      'Own. Interior Design'
    ];
  return lines.join('\n').slice(0, 8000);
}

/** A stable Google event id makes a repeated repair update the same event. */
export function bookingCalendarEventId(bookingId: string) {
  const compact = bookingId.replace(/-/g, '').toLowerCase();
  // Google calendar event ids use base32hex: lowercase a-v and 0-9 only.
  return /^[a-f0-9]{32}$/.test(compact) ? `studio${compact}` : null;
}

export type CalendarSyncState = 'healthy' | 'needs_sync' | 'not_connected' | 'not_needed';

export interface CalendarSyncInput {
  status: string;
  calendar_event_id: string | null;
  calendar_move_status: string | null;
  calendar_cleanup_status: string | null;
  calendar_sync_reason: string | null;
  calendar_sync_at: string | null;
  calendar_move_at: string | null;
  calendar_sync_attempt_at: string | null;
}

export interface CalendarSyncView {
  state: CalendarSyncState;
  label: string;
  detail: string;
  at: string | null;
  action: 'create' | 'update' | 'remove' | null;
  needsRepair: boolean;
}

const CALENDAR_ATTEMPT_MS = 2 * 60_000;

function calendarAttemptIsFresh(value: string | null, now: number) {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) && now - at < CALENDAR_ATTEMPT_MS;
}

/**
 * Derive the staff calendar state from the fields the database records. A
 * confirmed booking needs an event. A cancelled booking must not keep one.
 * Pending bookings have no calendar duty yet.
 */
export function bookingCalendarSync(input: CalendarSyncInput, now = Date.now()): CalendarSyncView {
  const at = input.calendar_sync_at ?? input.calendar_move_at ?? null;
  const reason = input.calendar_sync_reason?.trim() || null;
  const running = calendarAttemptIsFresh(input.calendar_sync_attempt_at, now);

  if (input.status === 'pending') {
    return {
      state: 'not_needed', label: 'Not in calendar yet', detail: 'Confirm the booking first.',
      at: null, action: null, needsRepair: false
    };
  }

  if (input.status === 'confirmed') {
    if (!input.calendar_event_id) {
      const disconnected = input.calendar_move_status === 'not_configured';
      return {
        state: disconnected ? 'not_connected' : 'needs_sync',
        label: disconnected ? 'Calendar not connected' : 'Needs sync',
        detail: running ? 'Calendar repair is running.' : reason ?? (disconnected
          ? 'Google Calendar is not connected. The booking has no event.'
          : 'No calendar event is recorded.'),
        at: running ? input.calendar_sync_attempt_at : at,
        action: running ? null : 'create',
        needsRepair: true
      };
    }
    if (input.calendar_move_status === 'failed'
      || input.calendar_move_status === 'not_configured'
      || input.calendar_move_status === 'pending') {
      const disconnected = input.calendar_move_status === 'not_configured';
      const detail = running ? 'Calendar repair is running.' : reason ?? (disconnected
        ? 'Google Calendar is not connected. The event was not updated.'
        : input.calendar_move_status === 'pending'
          ? 'The last calendar update did not finish.'
          : 'The last calendar update failed.');
      return {
        state: disconnected ? 'not_connected' : 'needs_sync',
        label: disconnected ? 'Calendar not connected' : 'Needs sync',
        detail,
        at: running ? input.calendar_sync_attempt_at : at,
        action: running ? null : 'update',
        needsRepair: true
      };
    }
    return {
      state: 'healthy', label: 'Calendar in sync',
      detail: input.calendar_move_status === 'none' ? 'Original event unchanged.' : 'Event saved.',
      at, action: null, needsRepair: false
    };
  }

  if (input.status === 'cancelled') {
    if (!input.calendar_event_id) {
      return {
        state: 'healthy', label: 'No live calendar event',
        detail: reason ? `No event is recorded. ${reason}` : 'No event is recorded for this cancellation.',
        at, action: null, needsRepair: false
      };
    }
    const disconnected = input.calendar_cleanup_status === 'not_configured';
    return {
      state: disconnected ? 'not_connected' : 'needs_sync',
      label: disconnected ? 'Calendar not connected' : 'Needs sync',
      detail: running ? 'Calendar repair is running.' : reason ?? (disconnected
        ? 'Google Calendar is not connected. The event was not removed.'
        : 'The cancelled booking still has a calendar event.'),
      at: running ? input.calendar_sync_attempt_at : at,
      action: running ? null : 'remove',
      needsRepair: true
    };
  }

  return {
    state: 'not_needed', label: 'Calendar not checked', detail: 'This booking has no calendar duty.',
    at: null, action: null, needsRepair: false
  };
}

export function calendarSyncSummary(rows: CalendarSyncInput[]) {
  const views = rows.map((row) => bookingCalendarSync(row));
  return {
    needsSync: views.filter((view) => view.needsRepair).length,
    notConnected: views.filter((view) => view.state === 'not_connected').length,
    healthy: views.filter((view) => view.state === 'healthy').length,
    pending: views.filter((view) => view.state === 'not_needed').length
  };
}

export function calendarRepairNotice(result?: string) {
  switch (result) {
    case 'created': return { text: 'Calendar repaired. The event was created.', tone: 'status' as const };
    case 'updated': return { text: 'Calendar repaired. The event was updated.', tone: 'status' as const };
    case 'removed': return { text: 'Calendar repaired. The calendar event was removed.', tone: 'status' as const };
    case 'not_configured': return {
      text: 'Calendar repair could not run. Google Calendar is not connected. The booking still needs sync.',
      tone: 'alert' as const
    };
    case 'failed': return {
      text: 'Calendar repair failed. The booking still needs sync. Check Google Calendar.',
      tone: 'alert' as const
    };
    default: return { text: 'Calendar repair ran. Refresh to check the booking.', tone: 'status' as const };
  }
}

export function calendarRepairAllNotice(input: { synced?: number; not_connected?: number; failed?: number }) {
  const synced = Math.max(0, Math.trunc(input.synced ?? 0));
  const notConnected = Math.max(0, Math.trunc(input.not_connected ?? 0));
  const failed = Math.max(0, Math.trunc(input.failed ?? 0));
  if (!synced && !notConnected && !failed) {
    return { text: 'No calendar repairs were available to run.', tone: 'status' as const };
  }
  const parts = [`${synced} synced`];
  if (notConnected) parts.push(`${notConnected} still not connected`);
  if (failed) parts.push(`${failed} failed`);
  return {
    text: `Calendar sync finished. ${parts.join(', ')}.`,
    tone: notConnected || failed ? 'alert' as const : 'status' as const
  };
}

export function calendarMoveText(hasEvent: boolean, status?: string | null) {
  switch (status) {
    case 'updated': return 'Calendar event moved.';
    case 'created': return 'Calendar event created for the new time.';
    case 'failed': return 'Calendar event could not be updated. Check the event in Google Calendar.';
    case 'not_configured': return 'Calendar not connected. Move the event in Google Calendar.';
    case 'pending': return 'Calendar update pending.';
    case 'none': return hasEvent ? 'Original calendar event unchanged.' : 'No calendar event.';
    default: return hasEvent ? 'Calendar event saved.' : 'No calendar event yet.';
  }
}

export function rescheduleDecisionNotice(
  decision: BookingRescheduleDecision, calendar?: string, email?: string
) {
  const emailOk = email === '1';
  if (decision === 'declined') {
    return {
      text: `Reschedule declined. The booking stays at its original time. The calendar event was not changed. ${emailOk
        ? 'The client email is queued.'
        : 'The client email was not queued. Check the email setup.'}`,
      tone: emailOk ? 'status' as const : 'alert' as const
    };
  }
  const calendarText = calendar === 'updated'
    ? 'The calendar event was moved.'
    : calendar === 'created'
      ? 'A calendar event was created for the new time.'
      : calendar === 'not_configured'
        ? 'The calendar is not connected. Move the event in Google Calendar.'
        : calendar === 'failed'
          ? 'The calendar event could not be moved. Check it in Google Calendar.'
          : calendar === 'none'
            ? 'There was no calendar event to move.'
            : 'The calendar was not changed.';
  return {
    text: `Reschedule accepted. The booking moved. ${calendarText} ${emailOk
      ? 'The update email is queued.'
      : 'The update email was not queued. Check the email setup.'}`,
    tone: (calendar === 'updated' || calendar === 'created' || calendar === 'none') && emailOk
      ? 'status' as const : 'alert' as const
  };
}

export function clientCancelNotice(calendar?: string, email?: string) {
  const calendarText = calendar === 'removed'
    ? 'The studio calendar event was removed.'
    : calendar === 'failed'
      ? 'The studio could not remove the calendar event. The studio will check it.'
      : calendar === 'not_configured'
        ? 'The studio calendar is not connected. The studio will check it.'
        : calendar === 'none'
          ? 'There was no calendar event to remove.'
          : 'The studio has your cancellation.';
  const emailOk = email === '1';
  return {
    text: `Your booking is cancelled. ${calendarText} ${emailOk
      ? 'A cancellation email is queued.'
      : 'The cancellation email was not queued. The studio can see your cancellation here.'}`,
    tone: (calendar === 'removed' || calendar === 'none' || calendar === undefined) && emailOk
      ? 'status' as const : 'alert' as const
  };
}

export type BookingCalendarAction = 'ready' | 'exists' | 'invalid' | 'setup';

/** The owner can create an event only for a confirmed booking without one. */
export function bookingCalendarAction(status: string, hasEvent: boolean, configured: boolean): BookingCalendarAction {
  if (status !== 'confirmed') return 'invalid';
  if (hasEvent) return 'exists';
  return configured ? 'ready' : 'setup';
}

function icsValue(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
}

function icsStamp(date: Date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

const ICS_LINE_OCTETS = 75;

/** Fold one content line on UTF-8 octet boundaries, never inside a character. */
function foldIcsLine(line: string) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= ICS_LINE_OCTETS) return line;
  const parts: string[] = [];
  let current = '';
  let octets = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    const limit = parts.length ? ICS_LINE_OCTETS - 1 : ICS_LINE_OCTETS;
    if (octets + size > limit) {
      parts.push(current);
      current = character;
      octets = size;
    } else {
      current += character;
      octets += size;
    }
  }
  if (current) parts.push(current);
  return parts.map((part, index) => index ? ` ${part}` : part).join('\r\n');
}

export interface BookingCalendarExport {
  booking_id: string;
  status: string;
  service_name: string;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  location: string | null;
  join_details: string | null;
  staff_name: string | null;
  calendar_event_id: string | null;
  updated_at: string;
}

/** A filename derived only from the service and the booking time. */
export function bookingExportFilename(booking: Pick<BookingCalendarExport, 'service_name' | 'starts_at'>) {
  const start = new Date(booking.starts_at);
  const stamp = Number.isFinite(start.getTime())
    ? start.toISOString().slice(0, 16).replace('T', '-').replace(':', '')
    : 'booking';
  const slug = booking.service_name.toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'booking';
  return `own-${slug}-${stamp}.ics`;
}

/**
 * Build a deterministic calendar file from the booking record. The UID is the
 * booking id, so re-downloading updates the same event instead of adding a
 * duplicate. Times are UTC and a missing or invalid end becomes one hour.
 */
export function bookingExportIcs(booking: BookingCalendarExport): string | null {
  if (booking.status !== 'confirmed') return null;
  const start = new Date(booking.starts_at);
  if (!Number.isFinite(start.getTime())) return null;
  const requestedEnd = booking.ends_at ? new Date(booking.ends_at) : null;
  const end = requestedEnd && Number.isFinite(requestedEnd.getTime()) && requestedEnd.getTime() > start.getTime()
    ? requestedEnd
    : new Date(start.getTime() + SLOT_MS);
  const updated = new Date(booking.updated_at);
  const stamp = Number.isFinite(updated.getTime()) ? updated : start;
  const service = booking.service_name.trim() || 'Booking';
  const staff = booking.staff_name?.trim() || 'Own. Interior Design';
  const join = booking.join_details?.trim();
  const description = [
    `${service} with ${staff}.`,
    ...(join ? [`Join: ${join}`] : []),
    'Booked through Own. Studio Desk.'
  ].join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Own. Studio Desk//Booking Export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-TIMEZONE:${icsValue(booking.timezone.trim() || 'Europe/London')}`,
    'BEGIN:VEVENT',
    `UID:${booking.booking_id}@ownsupport.co.uk`,
    `DTSTAMP:${icsStamp(stamp)}`,
    `DTSTART:${icsStamp(start)}`,
    `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsValue(`Own. Interior Design · ${service}`)}`,
    ...(booking.location?.trim() ? [`LOCATION:${icsValue(booking.location.trim())}`] : []),
    `DESCRIPTION:${icsValue(description)}`,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'SEQUENCE:0',
    `LAST-MODIFIED:${icsStamp(stamp)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ];
  return lines.map(foldIcsLine).join('\r\n');
}

export function bookingIcs(booking: {
  id: string; starts_at: string; kind: BookingKind; name: string; email: string; notes?: string | null;
}, now = new Date()) {
  const start = new Date(booking.starts_at);
  const end = new Date(start.getTime() + SLOT_MS);
  const label = BOOKING_KINDS[booking.kind];
  const description = `Booking with ${booking.name} (${booking.email}).${booking.notes ? `\n${booking.notes}` : ''}`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Own. Studio Desk//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${booking.id}@ownsupport.co.uk`,
    `DTSTAMP:${icsStamp(now)}`,
    `DTSTART:${icsStamp(start)}`,
    `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsValue(`Own. Interior Design · ${label}`)}`,
    `DESCRIPTION:${icsValue(description)}`,
    'LOCATION:Own. Interior Design',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n');
}

export interface BookingExportAvailability {
  available: boolean;
  reason: string | null;
}

export interface BookingExportLinks {
  ics_path: string;
  ics_filename: string;
  google_url: string;
  outlook_url: string;
}

export interface BookingExportOffer extends BookingExportAvailability {
  links: BookingExportLinks | null;
}

export function bookingExportAvailability(status: string): BookingExportAvailability {
  if (status === 'confirmed') return { available: true, reason: null };
  if (status === 'pending') {
    return { available: false, reason: 'Calendar export is available after the studio confirms this booking.' };
  }
  if (status === 'cancelled') {
    return { available: false, reason: 'This booking is cancelled. There is no live event to add.' };
  }
  return { available: false, reason: 'This booking has no live event to add.' };
}

/** Provider links use the same confirmed time, service and location as the ICS. */
export function bookingExportLinks(input: {
  id: string; status: string; starts_at: string; kind: string;
}): BookingExportLinks | null {
  if (input.status !== 'confirmed') return null;
  const start = new Date(input.starts_at);
  if (!Number.isFinite(start.getTime())) return null;
  const end = new Date(start.getTime() + SLOT_MS);
  const service = isBookingKind(input.kind) ? BOOKING_KINDS[input.kind] : 'Booking';
  const subject = `Own. Interior Design · ${service}`;
  const details = `${service} with Own. Interior Design. Booked through Own. Studio Desk.`;
  const location = 'Own. Interior Design';
  const google = new URL('https://calendar.google.com/calendar/render');
  google.searchParams.set('action', 'TEMPLATE');
  google.searchParams.set('text', subject);
  google.searchParams.set('dates', `${icsStamp(start)}/${icsStamp(end)}`);
  google.searchParams.set('details', details);
  google.searchParams.set('location', location);
  const outlook = new URL('https://outlook.live.com/calendar/0/deeplink/compose');
  outlook.searchParams.set('path', '/calendar/action/compose');
  outlook.searchParams.set('rru', 'addevent');
  outlook.searchParams.set('subject', subject);
  outlook.searchParams.set('startdt', start.toISOString().replace(/\.\d{3}Z$/, 'Z'));
  outlook.searchParams.set('enddt', end.toISOString().replace(/\.\d{3}Z$/, 'Z'));
  outlook.searchParams.set('body', details);
  outlook.searchParams.set('location', location);
  return {
    ics_path: `/bookings/${input.id}/calendar.ics`,
    ics_filename: bookingExportFilename({ service_name: service, starts_at: input.starts_at }),
    google_url: google.toString(),
    outlook_url: outlook.toString()
  };
}

/** The page offers links only for a confirmed booking and gives a reason otherwise. */
export function bookingExportOffer(input: {
  id: string; status: string; starts_at: string; kind: string;
}): BookingExportOffer {
  const availability = bookingExportAvailability(input.status);
  if (!availability.available) return { ...availability, links: null };
  const links = bookingExportLinks(input);
  return links
    ? { available: true, reason: null, links }
    : { available: false, reason: 'The booking time is invalid. The calendar export is not available.', links: null };
}

/** Settle a slow dependency within a deadline. The timer never holds Node open. */
export function raceTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([work, deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
