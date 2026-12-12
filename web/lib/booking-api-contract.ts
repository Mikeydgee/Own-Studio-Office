import { BOOKING_KINDS, isBookingKind, slotIsAllowed } from './booking.ts';
import { isEmail } from './studio.ts';
import { API_VERSION } from './api-tokens.ts';

export const BOOKING_API_SAFE_FIELDS =
  'id,status,kind,starts_at,created_at,calendar_event_id,cancelled_via,calendar_sync_at,calendar_move_at';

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

function iso(value: string, fallback = new Date(0).toISOString()) {
  const date = new Date(value);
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
    timezone: 'Europe/London',
    location: 'Own. Interior Design',
    join_details: null,
    staff_name: null,
    calendar_event_id: row.calendar_event_id,
    cancelled_via: row.cancelled_via,
    updated_at: iso(row.calendar_sync_at ?? row.calendar_move_at ?? row.created_at)
  };
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function bookingApiProblem(value: unknown, now = new Date()): BookingApiProblem | null {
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
  if (!startsAt || !Number.isFinite(Date.parse(startsAt)) || !slotIsAllowed(startsAt, now)) {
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

export function parseBookingApiInput(value: unknown, now = new Date()):
  { ok: true; input: BookingApiInput } | { ok: false; problem: BookingApiProblem } {
  const problem = bookingApiProblem(value, now);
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
