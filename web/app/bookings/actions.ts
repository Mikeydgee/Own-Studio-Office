'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import {
  bookingCalendarAction, bookingEmailBody, bookingEmailSubject, isBookingKind, type BookingEmailKind
} from '../../lib/booking';
import { createBookingEvent, deleteBookingEvent } from '../../lib/calendar-booking';
import { outboundProblem } from '../../lib/config';
import { googleCalendarConfig } from '../../lib/google-calendar';
import { isEnquiryId } from '../../lib/studio';
import { systemClient } from '../../lib/supabase';

interface BookingRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
  status: string;
  calendar_event_id: string | null;
}

type StudioDb = ReturnType<typeof systemClient>;

async function queueBookingEmail(db: StudioDb, booking: BookingRow, kind: BookingEmailKind) {
  if (!isBookingKind(booking.kind) || outboundProblem()) return false;
  const subject = bookingEmailSubject({ kind: booking.kind, status: kind });
  const body = bookingEmailBody({
    name: booking.name, kind: booking.kind, starts_at: booking.starts_at, status: kind
  });
  try {
    const { data, error } = await db.rpc('studio_queue_booking_email', {
      booking: booking.id, email_kind: kind, q_subject: subject, q_body: body
    });
    if (error) return false;
    if (data) return true;
    // A second click found the one-shot email already queued. Treat that as
    // success, so the owner is not told to fix a working connection.
    const { data: existing } = await systemClient().from('studio_tasks')
      .select('id').eq('source_event', `booking-mail:${booking.id}:${kind}`).maybeSingle();
    return Boolean(existing);
  } catch {
    return false;
  }
}

export async function updateBooking(form: FormData) {
  const { db: sessionDb, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  const operation = String(form.get('operation') ?? '');
  if (!isEnquiryId(id) || !['confirm', 'cancel'].includes(operation)) redirect('/bookings?notice=invalid');

  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id')
    .eq('id', id).maybeSingle();
  const booking = data as BookingRow | null;
  if (error || !booking) redirect('/bookings?notice=missing');
  if (booking.status === 'cancelled') redirect('/bookings?notice=invalid');

  if (operation === 'cancel') {
    let calendarOutcome = 'none';
    if (booking.calendar_event_id) {
      const config = googleCalendarConfig();
      calendarOutcome = config ? (await deleteBookingEvent(config, booking.calendar_event_id) ? '1' : '0') : '0';
    }
    const { error: saveError } = await db.from('studio_bookings').update({ status: 'cancelled' }).eq('id', id);
    if (saveError) redirect('/bookings?notice=failed');
    const emailQueued = await queueBookingEmail(sessionDb, { ...booking, status: 'cancelled' }, 'cancelled');
    redirect(`/bookings?notice=cancelled&calendar=${calendarOutcome}&email=${emailQueued ? '1' : '0'}`);
  }

  let eventId = booking.calendar_event_id;
  if (!eventId) {
    const config = googleCalendarConfig();
    if (config && isBookingKind(booking.kind)) {
      eventId = await createBookingEvent(config, {
        id: booking.id,
        name: booking.name,
        email: booking.email,
        phone: booking.phone,
        kind: booking.kind,
        starts_at: booking.starts_at,
        notes: booking.notes
      });
    }
  }
  const { error: saveError } = await db.from('studio_bookings').update({
    status: 'confirmed',
    ...(eventId && eventId !== booking.calendar_event_id ? { calendar_event_id: eventId } : {})
  }).eq('id', id);
  if (saveError) redirect('/bookings?notice=failed');
  const emailQueued = await queueBookingEmail(sessionDb, { ...booking, status: 'confirmed' }, 'confirmed');
  redirect(`/bookings?notice=confirmed&calendar=${eventId ? '1' : '0'}&email=${emailQueued ? '1' : '0'}`);
}

export async function createBookingCalendarEvent(form: FormData) {
  const { owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  if (!isEnquiryId(id)) redirect('/bookings?notice=invalid');

  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id')
    .eq('id', id).maybeSingle();
  const booking = data as BookingRow | null;
  if (error || !booking) redirect('/bookings?notice=missing');

  const config = googleCalendarConfig();
  const action = bookingCalendarAction(booking.status, Boolean(booking.calendar_event_id), Boolean(config));
  if (action === 'exists') redirect('/bookings?notice=calendar-exists');
  if (action === 'invalid') redirect('/bookings?notice=invalid');
  if (action === 'setup' || !config) redirect('/bookings?notice=calendar-setup');
  if (!isBookingKind(booking.kind)) redirect('/bookings?notice=invalid');

  const eventId = await createBookingEvent(config, {
    id: booking.id,
    name: booking.name,
    email: booking.email,
    phone: booking.phone,
    kind: booking.kind,
    starts_at: booking.starts_at,
    notes: booking.notes
  });
  if (!eventId) redirect('/bookings?notice=calendar-failed');
  const { error: saveError } = await db.from('studio_bookings')
    .update({ calendar_event_id: eventId }).eq('id', id);
  redirect(`/bookings?notice=${saveError ? 'failed' : 'calendar-created'}`);
}
