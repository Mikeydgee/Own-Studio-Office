import {
  BOOKING_DURATIONS, BOOKING_KINDS, BOOKING_LOCATION, BOOKING_TIMEZONE, bookingService, isBookingKind,
  slotIsAllowed, type BookingKind, type BookingService, type BookingSlot
} from './booking.ts';
import { isEmail } from './studio.ts';
import { API_VERSION } from './api-tokens.ts';

export const BOOKING_API_SAFE_FIELDS =
  'id,status,kind,starts_at,created_at,calendar_event_id,cancelled_via,calendar_sync_at,calendar_move_at,updated_at';

export interface BookingApiSource {
  id: string;
  status: string;
  kind: string;
  starts_at: string;
  created_at: string;
  calendar_event_id: string | null;
  cancelled_via: string | null;
  calendar_sync_at: string | null;
  calendar_move_at: string | null;
  updated_at?: string | null;
}

export interface BookingApiView {
  id: string;
  status: string;
  service: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  location: string;
  join_details: null;
  staff_name: null;
  calendar_event_id: string | null;
  cancelled_via: string | null;
  updated_at: string;
}

export interface BookingApiInput {
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
}

export type BookingApiProblem = { field: string; message: string };

export interface AvailabilityQuery {
  service: BookingKind;
  from: string;
  to: string;
}

export interface BookingApiSlot {
  starts_at: string;
  ends_at: string;
  label: string;
  service: string;
}

export interface BookingApiReschedule {
  status: 'requested';
  requested_starts_at: string;
}

export interface BookingApiErrorSpec {
  status: number;
  code: string;
  message: string;
  field?: string;
}

const AVAILABILITY_DAYS = 31;
const calendarDate = /^\d{4}-\d{2}-\d{2}$/;

function dateValue(value: string) {
  if (!calendarDate.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

/** Validate the discovery query before any diary or calendar read. */
export function parseAvailabilityQuery(search: URLSearchParams):
  { ok: true; query: AvailabilityQuery } | { ok: false; problem: BookingApiProblem } {
  const service = (search.get('service') ?? '').trim();
  if (!isBookingKind(service)) {
    return { ok: false, problem: { field: 'service', message: 'Use consultation or site_visit.' } };
  }
  const from = (search.get('from') ?? '').trim();
  const fromDate = dateValue(from);
  if (!fromDate) {
    return { ok: false, problem: { field: 'from', message: 'Use a date in YYYY-MM-DD format.' } };
  }
  const to = (search.get('to') ?? '').trim();
  const toDate = dateValue(to);
  if (!toDate) {
    return { ok: false, problem: { field: 'to', message: 'Use a date in YYYY-MM-DD format.' } };
  }
  if (toDate < fromDate) {
    return { ok: false, problem: { field: 'to', message: 'The end date must be on or after the start date.' } };
  }
  if ((toDate.getTime() - fromDate.getTime()) / 86_400_000 + 1 > AVAILABILITY_DAYS) {
    return { ok: false, problem: { field: 'to', message: 'Choose a range of 31 days or fewer.' } };
  }
  return { ok: true, query: { service, from, to } };
}

/** Only the public service facts are returned. No internal notes or pricing. */
export function bookingApiService(value: BookingKind): BookingService {
  return bookingService(value) ?? {
    kind: value, name: BOOKING_KINDS[value], duration_minutes: BOOKING_DURATIONS[value],
    timezone: BOOKING_TIMEZONE, location: BOOKING_LOCATION
  };
}

export function bookingApiSlot(slot: BookingSlot, service: BookingKind): BookingApiSlot {
  return {
    starts_at: new Date(slot.start).toISOString(),
    ends_at: new Date(Date.parse(slot.start) + 3_600_000).toISOString(),
    label: slot.label,
    service: BOOKING_KINDS[service]
  };
}

/** Validate the reschedule body with the same offered-slot rule as the client link. */
export function parseRescheduleApiInput(
  value: unknown, now = new Date(), closures: readonly string[] = []
): { ok: true; starts_at: string } | { ok: false; problem: BookingApiProblem } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, problem: { field: 'body', message: 'Send a JSON object.' } };
  }
  const startsAt = text((value as Record<string, unknown>).starts_at);
  if (!startsAt || !Number.isFinite(Date.parse(startsAt)) || !slotIsAllowed(startsAt, now, closures)) {
    return {
      ok: false,
      problem: {
        field: 'starts_at',
        message: 'Use an offered weekday 10:00 or 14:00 London slot in the next 14 days.'
      }
    };
  }
  return { ok: true, starts_at: new Date(startsAt).toISOString() };
}

/** The response keeps the requested time outside the safe booking fields. */
export function bookingApiRescheduleView(startsAt: string): BookingApiReschedule {
  return { status: 'requested', requested_starts_at: iso(startsAt) };
}

/** Stable, non-leaking errors for every reschedule RPC outcome. */
export function bookingRescheduleError(outcome: string): BookingApiErrorSpec | null {
  if (outcome === 'ok') return null;
  if (outcome === 'cancelled') {
    return { status: 409, code: 'cancelled', message: 'This booking is cancelled.' };
  }
  if (outcome === 'already_requested') {
    return { status: 409, code: 'reschedule_exists', message: 'This booking already has a reschedule request.' };
  }
  if (outcome === 'same_slot') {
    return { status: 409, code: 'same_slot', message: 'That is the time the booking already has.' };
  }
  if (outcome === 'invalid_slot') {
    return {
      status: 400, code: 'invalid_slot',
      message: 'Choose an offered weekday 10:00 or 14:00 London slot in the next 14 days.',
      field: 'starts_at'
    };
  }
  if (outcome === 'missing') {
    return { status: 404, code: 'not_found', message: 'No booking has that id.' };
  }
  return { status: 500, code: 'booking_failed', message: 'The reschedule request could not be saved.' };
}

function iso(value: string | null | undefined, fallback = new Date(0).toISOString()) {
  const date = new Date(value ?? '');
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback;
}

/** Only the calendar-safe fields are returned. Client contact details and notes never leave the server. */
export function bookingApiView(row: BookingApiSource): BookingApiView {
  const starts = new Date(row.starts_at);
  const start = Number.isFinite(starts.getTime()) ? starts : new Date(0);
  return {
    id: row.id,
    status: row.status,
    service: isBookingKind(row.kind) ? BOOKING_KINDS[row.kind] : 'Booking',
    starts_at: start.toISOString(),
    ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
    timezone: BOOKING_TIMEZONE,
    location: BOOKING_LOCATION,
    join_details: null,
    staff_name: null,
    calendar_event_id: row.calendar_event_id,
    cancelled_via: row.cancelled_via,
    updated_at: iso(row.updated_at ?? row.calendar_sync_at ?? row.calendar_move_at ?? row.created_at)
  };
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function bookingApiProblem(
  value: unknown, now = new Date(), closures: readonly string[] = []
): BookingApiProblem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { field: 'body', message: 'Send a JSON object.' };
  }
  const input = value as Record<string, unknown>;
  const name = text(input.name);
  if (!name || name.length > 120) {
    return { field: 'name', message: 'Enter a name between 1 and 120 characters.' };
  }
  const email = text(input.email).toLowerCase();
  if (!email || email.length > 254 || !isEmail(email)) {
    return { field: 'email', message: 'Enter a valid email address.' };
  }
  const phone = input.phone === undefined || input.phone === null ? '' : text(input.phone);
  if (phone.length > 40) {
    return { field: 'phone', message: 'Keep the phone number to 40 characters or fewer.' };
  }
  const kind = text(input.kind);
  if (!isBookingKind(kind)) {
    return { field: 'kind', message: 'Use consultation or site_visit.' };
  }
  const startsAt = text(input.starts_at);
  if (!startsAt || !Number.isFinite(Date.parse(startsAt)) || !slotIsAllowed(startsAt, now, closures)) {
    return {
      field: 'starts_at',
      message: 'Use an offered weekday 10:00 or 14:00 London slot in the next 14 days.'
    };
  }
  const notes = input.notes === undefined || input.notes === null ? '' : text(input.notes);
  if (notes.length > 2000) {
    return { field: 'notes', message: 'Keep notes to 2,000 characters or fewer.' };
  }
  return null;
}

export function parseBookingApiInput(
  value: unknown, now = new Date(), closures: readonly string[] = []
): { ok: true; input: BookingApiInput } | { ok: false; problem: BookingApiProblem } {
  const problem = bookingApiProblem(value, now, closures);
  if (problem) return { ok: false, problem };
  const input = value as Record<string, unknown>;
  const name = text(input.name);
  const email = text(input.email).toLowerCase();
  const phone = text(input.phone);
  const kind = text(input.kind);
  const startsAt = new Date(text(input.starts_at)).toISOString();
  const notes = text(input.notes);
  return {
    ok: true,
    input: { name, email, phone: phone || null, kind, starts_at: startsAt, notes: notes || null }
  };
}

export function bookingApiError(
  status: number, code: string, message: string, field?: string,
  headers: Record<string, string> = {}
) {
  return Response.json({
    version: API_VERSION,
    error: { code, message, ...(field ? { field } : {}) }
  }, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-studio-api-version': API_VERSION,
      ...headers
    }
  });
}

export function bookingApiJson(body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}) {
  return Response.json({ version: API_VERSION, ...body }, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-studio-api-version': API_VERSION,
      ...headers
    }
  });
}
