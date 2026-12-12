import 'server-only';
import { isBookingKind } from './booking';
import { newBookingToken } from './booking-token';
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
 * Return a valid client manage token, or create one for this booking. The API
 * reschedule route and the staff confirmation path share this plumbing, so a
 * booking always uses the same client-scoped RPC and its exact rules.
 */
export async function ensureBookingManageToken(
  row: Pick<BookingWorkflowRow, 'id' | 'manage_token' | 'manage_token_expires_at'>
): Promise<string | null> {
  const expires = row.manage_token_expires_at ? Date.parse(row.manage_token_expires_at) : NaN;
  if (row.manage_token && Number.isFinite(expires) && expires > Date.now()) return row.manage_token;
  const token = newBookingToken();
  const { error } = await systemClient().from('studio_bookings').update({
    manage_token: token,
    manage_token_expires_at: new Date(Date.now() + 180 * 86_400_000).toISOString()
  }).eq('id', row.id);
  return error ? null : token;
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
 * Request a different offered time through the same token-scoped RPC and
 * trigger used by the client self-service link. The API route supplies a
 * server-side manage token, so it never exposes that token to the caller. This
 * function never queues client mail; the request webhook fires in the trigger.
 */
export async function requestBookingReschedule(
  row: BookingWorkflowRow, startsAt: string
): Promise<BookingRescheduleResult> {
  if (row.status === 'cancelled') {
    return { ok: false, code: 'cancelled', requested_starts_at: null };
  }
  const token = await ensureBookingManageToken(row);
  if (!token) return { ok: false, code: 'failed', requested_starts_at: null };

  const { data, error } = await systemClient().rpc('studio_booking_request_reschedule', {
    p_token: token, p_starts_at: startsAt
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
