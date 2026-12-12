export const BOOKING_KINDS = {
  consultation: 'Consultation',
  site_visit: 'Site visit'
} as const;

export type BookingKind = keyof typeof BOOKING_KINDS;
export const isBookingKind = (value: string): value is BookingKind => Object.hasOwn(BOOKING_KINDS, value);

export interface BookingSlot { start: string; label: string }
export interface BusyWindow { start: string; end: string }
export interface BookingInput {
  name: string;
  email: string;
  phone: string;
  kind: string;
  slot: string;
  notes: string;
}
export interface BookingState {
  ok?: boolean;
  message?: string;
  when?: string;
  ics?: string;
}

export interface ClientBooking {
  name: string;
  kind: string;
  starts_at: string;
  status: string;
  requested_starts_at: string | null;
  reschedule_status: string | null;
}

export const SLOT_MINUTES = 60;
const SLOT_MS = SLOT_MINUTES * 60_000;
const SLOT_HOURS = [10, 14] as const;
const LEAD_MS = 2 * 60 * 60_000;
export const BOOKING_DAYS = 14;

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

// Weekday slots at 10:00 and 14:00 London time. A slot needs two hours' notice.
export function bookingSlots(now = new Date(), days = BOOKING_DAYS): BookingSlot[] {
  const today = londonDateParts(now);
  const slots: BookingSlot[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset, 12));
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

export function slotIsAllowed(slot: string, now = new Date()) {
  const at = Date.parse(slot);
  return Number.isFinite(at) && bookingSlots(now).some((item) => Date.parse(item.start) === at);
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

export function bookingWindow(slots: BookingSlot[]) {
  if (!slots.length) return null;
  return {
    start: slots[0].start,
    end: new Date(Date.parse(slots[slots.length - 1].start) + SLOT_MS).toISOString()
  };
}

export function bookingProblem(input: BookingInput, now = new Date()): string | null {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  const notes = input.notes.trim();
  if (!name || name.length > 120) return 'Enter your name. Use 120 characters or fewer.';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
  if (phone.length > 40) return 'Keep the phone number to 40 characters or fewer.';
  if (!isBookingKind(input.kind)) return 'Choose a consultation or a site visit.';
  if (!slotIsAllowed(input.slot, now)) return 'Choose one of the available times.';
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
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function icsStamp(date: Date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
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
