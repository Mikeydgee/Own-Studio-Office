import { bookingCalendarEventId } from './booking.ts';

export function calendarCreateIdentity(bookingId: string) {
  const id = bookingCalendarEventId(bookingId);
  return id ? { id, extendedProperties: { private: { ownBookingId: bookingId.toLowerCase() } } } : null;
}

type CalendarIdentity = NonNullable<ReturnType<typeof calendarCreateIdentity>>;

export function matchesCalendarReceipt(value: unknown, expected: CalendarIdentity): boolean {
  if (!value || typeof value !== 'object') return false;
  const row = value as { id?: unknown; status?: unknown; extendedProperties?: { private?: { ownBookingId?: unknown } } };
  return row.id === expected.id && row.status !== 'cancelled'
    && row.extendedProperties?.private?.ownBookingId === expected.extendedProperties.private.ownBookingId;
}

export function matchesCalendarSlot(value: unknown, eventId: string, startsAt: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const event = value as { id?: unknown; status?: unknown; start?: { dateTime?: unknown }; end?: { dateTime?: unknown } };
  const start = Date.parse(startsAt);
  return event.id === eventId && event.status !== 'cancelled' && Number.isFinite(start)
    && typeof event.start?.dateTime === 'string' && Date.parse(event.start.dateTime) === start
    && typeof event.end?.dateTime === 'string' && Date.parse(event.end.dateTime) === start + 3_600_000;
}

interface CalendarResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** Recover the one deterministic event after an uncertain write, without
 * treating a foreign record, an obsolete time, or an opaque 2xx as proof. */
export async function confirmCalendarCreate(
  identity: CalendarIdentity,
  startsAt: string,
  io: {
    create(): Promise<CalendarResponse>;
    lookup(): Promise<CalendarResponse>;
    repair(): Promise<boolean>;
  }
): Promise<string | null> {
  try {
    const response = await io.create();
    if (response.ok) {
      const event = await response.json();
      if (matchesCalendarReceipt(event, identity) && matchesCalendarSlot(event, identity.id, startsAt)) return identity.id;
    } else if (response.status !== 409 && response.status < 500) {
      return null;
    }
  } catch {
    // A write can succeed before its response is lost.
  }
  try {
    const response = await io.lookup();
    if (!response.ok) return null;
    const event = await response.json();
    if (!matchesCalendarReceipt(event, identity)) return null;
    if (matchesCalendarSlot(event, identity.id, startsAt)) return identity.id;
    return await io.repair() ? identity.id : null;
  } catch {
    return null;
  }
}

export type BookingMailEvidence = 'not_queued' | 'queued' | 'attention' | 'accepted' | 'delivered' | 'delayed' | 'bounced' | 'complained';
export function bookingMailEvidence(row: {
  status: string; provider_id?: string | null; sent_at?: string | null;
  delivery_status?: string | null; delivery_event_at?: string | null;
} | null): BookingMailEvidence {
  if (!row) return 'not_queued';
  if (row.status === 'attention') return 'attention';
  if (row.status !== 'sent' || !row.provider_id || !row.sent_at) return 'queued';
  const state = row.delivery_status;
  return row.delivery_event_at && Number.isFinite(Date.parse(row.delivery_event_at))
    && (state === 'delivered' || state === 'delayed' || state === 'bounced' || state === 'complained')
    ? state : 'accepted';
}

export function remainingSupplierCommitment(orderedPence: number, invoicedPence: number, substituted: boolean) {
  return substituted ? 0 : Math.max(0, orderedPence - invoicedPence);
}
