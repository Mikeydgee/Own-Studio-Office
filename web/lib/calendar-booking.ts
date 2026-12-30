import 'server-only';
import { calendarCreateIdentity, confirmCalendarCreate, matchesCalendarSlot } from './commercial.ts';
import { getToken, type ConnectTokenParams } from '@vercel/connect';
import { googleCalendarFreeBusyScope, type googleCalendarConfig } from './google-calendar.ts';
import { BOOKING_KINDS, bookingCalendarEventId, type BookingKind, type BusyWindow } from './booking.ts';

const WRITE_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned';
const API = 'https://www.googleapis.com/calendar/v3';
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

type CalendarConfig = NonNullable<ReturnType<typeof googleCalendarConfig>>;

function tokenParams(config: CalendarConfig, scopes: string[]): ConnectTokenParams {
  return { subject: { type: 'user', id: config.owner }, scopes };
}

export interface BookingCalendarEvent {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: BookingKind;
  starts_at: string;
  notes: string | null;
}

export async function bookingBusy(
  config: CalendarConfig, timeMin: string, timeMax: string, forceRefresh = false, timeoutMs = 5000
): Promise<BusyWindow[]> {
  // The events-read and events-write scopes do not authorize Google FreeBusy.
  const token = await getToken(config.connector, tokenParams(config, [googleCalendarFreeBusyScope]), { forceRefresh });
  const response = await fetch(`${API}/freeBusy`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      timeMin, timeMax, timeZone: 'Europe/London', items: [{ id: config.calendar }]
    }),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error('Calendar availability unavailable');
  const body = await response.json() as {
    calendars?: Record<string, { busy?: unknown; errors?: unknown }>;
  } | null;
  const result = body?.calendars?.[config.calendar];
  if (!result || (result.errors !== undefined && (!Array.isArray(result.errors) || result.errors.length))
      || !Array.isArray(result.busy)) {
    throw new Error('Calendar availability unavailable');
  }
  return result.busy.map((span: { start?: unknown; end?: unknown } | null) => {
    const start = span?.start;
    const end = span?.end;
    if (typeof start !== 'string' || typeof end !== 'string'
        || !timestamp.test(start) || !timestamp.test(end)
        || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))
        || Date.parse(end) <= Date.parse(start)) {
      throw new Error('Calendar availability unavailable');
    }
    return { start, end };
  });
}

function bookingEventData(booking: BookingCalendarEvent) {
  const start = new Date(booking.starts_at);
  const end = new Date(start.getTime() + 60 * 60_000);
  const description = [
    `Booking with ${booking.name}`,
    `Email: ${booking.email}`,
    booking.phone ? `Phone: ${booking.phone}` : null,
    booking.notes ? `Note: ${booking.notes}` : null
  ].filter(Boolean).join('\n');
  return {
    summary: `Own. Interior Design · ${BOOKING_KINDS[booking.kind]}`,
    description,
    start: { dateTime: start.toISOString(), timeZone: 'Europe/London' },
    end: { dateTime: end.toISOString(), timeZone: 'Europe/London' }
  };
}

// The connector may still have a read-only grant. A missing write scope or a
// refused event returns null, and the booking stays in the Desk for the owner
// to confirm. This function never throws to the public action.
export async function createBookingEvent(
  config: CalendarConfig, booking: BookingCalendarEvent, eventId?: string
): Promise<string | null> {
  const identity = calendarCreateIdentity(booking.id);
  if (!identity || (eventId && eventId !== identity.id)) return null;
  try {
    const token = await getToken(config.connector, tokenParams(config, [WRITE_SCOPE]), { forceRefresh: true });
    const base = `${API}/calendars/${encodeURIComponent(config.calendar)}/events`;
    const auth = { authorization: `Bearer ${token}` };
    return confirmCalendarCreate(identity, booking.starts_at, {
      create: () => fetch(`${base}?sendUpdates=none`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ ...bookingEventData(booking), ...identity }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      }),
      lookup: () => fetch(`${base}/${encodeURIComponent(identity.id)}`, {
        headers: auth, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
      }),
      repair: async () => await patchBookingEvent(config, identity.id, booking) === 'updated'
    });
  } catch {
    return null;
  }
}

export interface BookingEventMove {
  id: string | null;
  outcome: 'updated' | 'created' | 'failed';
}

type PatchOutcome = 'updated' | 'missing' | 'failed';

async function patchBookingEvent(
  config: CalendarConfig, eventId: string, booking: BookingCalendarEvent
): Promise<PatchOutcome> {
  try {
    const token = await getToken(config.connector, tokenParams(config, [WRITE_SCOPE]), { forceRefresh: true });
    const response = await fetch(
      `${API}/calendars/${encodeURIComponent(config.calendar)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`,
      {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(bookingEventData(booking)),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      }
    );
    if (response.ok) return matchesCalendarSlot(await response.json(), eventId, booking.starts_at) ? 'updated' : 'failed';
    return response.status === 404 || response.status === 410 ? 'missing' : 'failed';
  } catch {
    return 'failed';
  }
}

// Move the existing event. A stale event id is replaced with a new event. If the
// stable replacement id already exists, it is patched instead, so a retry after
// a lost response does not leave the booking as a dead end. Other failures leave
// the old event untouched and report them.
export async function moveBookingEvent(
  config: CalendarConfig, eventId: string, booking: BookingCalendarEvent, replacementId?: string
): Promise<BookingEventMove> {
  const patched = await patchBookingEvent(config, eventId, booking);
  if (patched === 'updated') return { id: eventId, outcome: 'updated' };
  if (patched === 'failed') return { id: null, outcome: 'failed' };

  const replacement = await createBookingEvent(config, booking, replacementId);
  if (replacement) return { id: replacement, outcome: 'created' };
  return { id: null, outcome: 'failed' };
}

/**
 * Repair a booking event. With a saved id, update it and replace a stale event.
 * With no id, create at the stable id; only recover a row with the booking's own marker.
 * This never creates a second event for the same booking.
 */
export async function repairBookingEvent(
  config: CalendarConfig, booking: BookingCalendarEvent, eventId: string | null
): Promise<BookingEventMove> {
  const stableId = bookingCalendarEventId(booking.id);
  if (eventId) return moveBookingEvent(config, eventId, booking, stableId ?? undefined);
  if (!stableId) return { id: null, outcome: 'failed' };

  const created = await createBookingEvent(config, booking, stableId);
  if (created) return { id: created, outcome: 'created' };
  return { id: null, outcome: 'failed' };
}

export async function deleteBookingEvent(config: CalendarConfig, eventId: string): Promise<boolean> {
  try {
    const token = await getToken(config.connector, tokenParams(config, [WRITE_SCOPE]), { forceRefresh: true });
    const response = await fetch(
      `${API}/calendars/${encodeURIComponent(config.calendar)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`,
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      }
    );
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}
