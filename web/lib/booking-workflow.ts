import 'server-only';
import { isBookingKind } from './booking';
import { bookingTokenHash, newBookingToken } from './booking-token';
import { createBookingEvent, deleteBookingEvent, type BookingCalendarEvent } from './calendar-booking';
import { googleCalendarConfig } from './google-calendar';
import { systemClient } from './supabase';

export interface BookingWorkflowRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
  status: string;
  calendar_event_id: string | null;
  created_at?: string;
  cancelled_via?: string | null;
  calendar_sync_at?: string | null;
  calendar_move_at?: string | null;
  manage_token?: string | null;
  manage_token_expires_at?: string | null;
  requested_starts_at?: string | null;
  reschedule_status?: string | null;
}

export interface BookingWorkflowInput {
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
}

export type BookingCalendarOutcome =
  'created' | 'existing' | 'none' | 'removed' | 'failed' | 'not_configured';

export interface BookingMutationResult {
  ok: boolean;
  code: 'ok' | 'missing' | 'cancelled' | 'already_cancelled' | 'slot_taken' | 'failed';
  calendar: BookingCalendarOutcome;
  event_id: string | null;
}

export interface BookingRescheduleResult {
  ok: boolean;
  code: 'ok' | 'missing' | 'cancelled' | 'already_requested' | 'same_slot' | 'invalid_slot' | 'failed';
  requested_starts_at: string | null;
}

const columns = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,created_at,cancelled_via,calendar_sync_at,calendar_move_at';

/**
 * Store one client manage token and return the raw token for the client link.
 * The live database keeps only its SHA-256 hash. Older local databases built
 * from the earlier migrations keep the plaintext column, so fall back to it
 * only when the hash column does not exist.
 */
export async function issueBookingManageToken(bookingId: string, rawToken?: string | null): Promise<string | null> {
  const supplied = rawToken?.trim().toLowerCase();
  const token = supplied && /^[a-f0-9]{64}$/.test(supplied) ? supplied : newBookingToken();
  const expires = new Date(Date.now() + 180 * 86_400_000).toISOString();
  const db = systemClient();
  const { error } = await db.from('studio_bookings').update({
    manage_token_hash: bookingTokenHash(token),
    manage_token_expires_at: expires
  }).eq('id', bookingId);
  if (!error) return token;
  const missingHashColumn = error.code === '42703' || /manage_token_hash/i.test(error.message ?? '');
  if (!missingHashColumn) return null;
  const legacy = await db.from('studio_bookings').update({
    manage_token: token,
    manage_token_expires_at: expires
  }).eq('id', bookingId);
  return legacy.error ? null : token;
}

export interface BookingManageTokenState {
  hash: string | null;
  expires_at: string | null;
  legacy?: string | null;
}

/** Read the current manage token state so a failed send can restore the old link. */
export async function readBookingManageTokenState(bookingId: string): Promise<BookingManageTokenState | null> {
  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('manage_token_hash,manage_token_expires_at').eq('id', bookingId).maybeSingle();
  if (!error && data) {
    const row = data as { manage_token_hash?: string | null; manage_token_expires_at?: string | null };
    return { hash: row.manage_token_hash ?? null, expires_at: row.manage_token_expires_at ?? null };
  }
  const missingHash = error && (error.code === '42703' || /manage_token_hash/i.test(error.message ?? ''));
  if (!missingHash) return null;
  const legacy = await db.from('studio_bookings')
    .select('manage_token,manage_token_expires_at').eq('id', bookingId).maybeSingle();
  if (legacy.error || !legacy.data) return null;
  const row = legacy.data as { manage_token?: string | null; manage_token_expires_at?: string | null };
  return { hash: null, expires_at: row.manage_token_expires_at ?? null, legacy: row.manage_token ?? null };
}

/** Put the previous manage token back when no email carried the new link. */
export async function restoreBookingManageToken(bookingId: string, state: BookingManageTokenState): Promise<void> {
  const db = systemClient();
  const { error } = await db.from('studio_bookings').update({
    manage_token_hash: state.hash,
    manage_token_expires_at: state.expires_at
  }).eq('id', bookingId);
  if (!error) return;
  const missingHash = error.code === '42703' || /manage_token_hash/i.test(error.message ?? '');
  if (!missingHash) {
    console.error('booking manage token restore failed', bookingId, error.message ?? error);
    return;
  }
  const legacy = await db.from('studio_bookings').update({
    manage_token: state.legacy ?? null,
    manage_token_expires_at: state.expires_at
  }).eq('id', bookingId);
  if (legacy.error) console.error('booking manage token restore failed', bookingId, legacy.error.message ?? legacy.error);
}

/**
 * Return a client manage token for this booking, creating one when needed.
 * The API reschedule route and the staff confirmation path share this plumbing,
 * so a booking always uses the same client-scoped RPC and its exact rules.
 */
export async function ensureBookingManageToken(
  row: Pick<BookingWorkflowRow, 'id' | 'manage_token' | 'manage_token_expires_at'>
): Promise<string | null> {
  const raw = row.manage_token && /^[a-f0-9]{64}$/i.test(row.manage_token) ? row.manage_token : null;
  return issueBookingManageToken(row.id, raw);
}

function calendarBooking(row: BookingWorkflowRow): BookingCalendarEvent | null {
  if (!isBookingKind(row.kind)) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    kind: row.kind,
    starts_at: row.starts_at,
    notes: row.notes
  };
}

/**
 * Move a booking to confirmed with the same calendar step and database update
 * used by the staff action. This function never queues client mail.
 */
export async function confirmBooking(row: BookingWorkflowRow): Promise<BookingMutationResult> {
  if (row.status === 'cancelled') {
    return { ok: false, code: 'cancelled', calendar: 'none', event_id: row.calendar_event_id };
  }

  let eventId = row.calendar_event_id;
  let calendar: BookingCalendarOutcome = eventId ? 'existing' : 'not_configured';
  const event = calendarBooking(row);
  if (!eventId && event) {
    const config = googleCalendarConfig();
    if (config) {
      eventId = await createBookingEvent(config, event);
      calendar = eventId ? 'created' : 'failed';
    }
  }

  const { error } = await systemClient().from('studio_bookings').update({
    status: 'confirmed',
    ...(eventId && eventId !== row.calendar_event_id ? { calendar_event_id: eventId } : {})
  }).eq('id', row.id);
  if (error) return { ok: false, code: 'failed', calendar, event_id: eventId };
  return { ok: true, code: 'ok', calendar, event_id: eventId };
}

/**
 * Cancel a booking with the same calendar removal, status fields and reschedule
 * task close used by the staff action. This function never queues client mail.
 */
export async function cancelBooking(row: BookingWorkflowRow): Promise<BookingMutationResult> {
  if (row.status === 'cancelled') {
    return { ok: false, code: 'already_cancelled', calendar: 'none', event_id: row.calendar_event_id };
  }

  let calendar: BookingCalendarOutcome = 'none';
  if (row.calendar_event_id) {
    const config = googleCalendarConfig();
    calendar = !config
      ? 'not_configured'
      : await deleteBookingEvent(config, row.calendar_event_id) ? 'removed' : 'failed';
  }

  const db = systemClient();
  const { error } = await db.from('studio_bookings').update({
    status: 'cancelled',
    cancelled_via: 'studio',
    requested_starts_at: null,
    reschedule_status: null,
    calendar_cleanup_status: calendar,
    ...(calendar === 'removed' ? { calendar_event_id: null } : {})
  }).eq('id', row.id);
  if (error) return { ok: false, code: 'failed', calendar, event_id: row.calendar_event_id };

  await db.from('studio_tasks').update({
    status: 'done', closed_at: new Date().toISOString(), result: 'The studio cancelled the booking.'
  }).eq('source_event', `booking-reschedule:${row.id}`).eq('status', 'review');

  return {
    ok: true,
    code: 'ok',
    calendar,
    event_id: calendar === 'removed' ? null : row.calendar_event_id
  };
}

/**
 * Request a different offered time through the same rules and trigger used by
 * the client self-service link. The service-role helper works by booking id,
 * so the owner API never rotates or exposes the client's manage token. This
 * function never queues client mail; the request webhook fires in the trigger.
 */
export async function requestBookingReschedule(
  row: BookingWorkflowRow, startsAt: string
): Promise<BookingRescheduleResult> {
  if (row.status === 'cancelled') {
    return { ok: false, code: 'cancelled', requested_starts_at: null };
  }
  // The service-role helper works by booking id, so the API never rotates
  // or exposes the client's manage token.
  const { data, error } = await systemClient().rpc('studio_booking_request_reschedule_by_id', {
    p_booking: row.id, p_starts_at: startsAt
  });
  if (error) return { ok: false, code: 'failed', requested_starts_at: null };
  if (data === null || data === undefined) {
    return { ok: false, code: 'missing', requested_starts_at: null };
  }
  if (typeof data !== 'string') {
    return { ok: false, code: 'failed', requested_starts_at: null };
  }
  if (data === 'requested') {
    return { ok: true, code: 'ok', requested_starts_at: new Date(startsAt).toISOString() };
  }
  if (data === 'already_requested') return { ok: false, code: 'already_requested', requested_starts_at: null };
  if (data === 'same_slot') return { ok: false, code: 'same_slot', requested_starts_at: null };
  if (data === 'invalid_slot') return { ok: false, code: 'invalid_slot', requested_starts_at: null };
  if (data === 'cancelled') return { ok: false, code: 'cancelled', requested_starts_at: null };
  return { ok: false, code: 'failed', requested_starts_at: null };
}

/** Insert an owner-created booking as pending, before the shared confirm step. */
export async function createPendingBooking(input: BookingWorkflowInput, ownerId?: string | null):
  Promise<{ ok: true; booking: BookingWorkflowRow } | { ok: false; code: 'slot_taken' | 'failed' }> {
  const db = systemClient();
  const { data: existing } = await db.from('studio_bookings').select('id')
    .eq('starts_at', input.starts_at).in('status', ['pending', 'confirmed']).maybeSingle();
  if (existing) return { ok: false, code: 'slot_taken' };

  const { data, error } = await db.from('studio_bookings').insert({
    name: input.name.slice(0, 120),
    email: input.email,
    phone: input.phone || null,
    kind: input.kind,
    starts_at: input.starts_at,
    notes: input.notes || null,
    status: 'pending',
    ...(ownerId ? { owner_id: ownerId } : {})
  }).select(columns).single();
  if (error || !data) {
    return { ok: false, code: error?.code === '23505' ? 'slot_taken' : 'failed' };
  }
  return { ok: true, booking: data as BookingWorkflowRow };
}
