'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { isBookingKind } from '../../lib/booking';
import { createBookingEvent, deleteBookingEvent } from '../../lib/calendar-booking';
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

export async function updateBooking(form: FormData) {
  const { owner } = await requireMember();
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
    let calendarRemoved = true;
    if (booking.calendar_event_id) {
      const config = googleCalendarConfig();
      calendarRemoved = config ? await deleteBookingEvent(config, booking.calendar_event_id) : false;
    }
    const { error: saveError } = await db.from('studio_bookings').update({ status: 'cancelled' }).eq('id', id);
    redirect(`/bookings?notice=${saveError ? 'failed' : calendarRemoved ? 'cancelled' : 'cancelled-calendar'}`);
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
  redirect(`/bookings?notice=${saveError ? 'failed' : eventId ? 'confirmed' : 'confirmed-no-calendar'}`);
}
