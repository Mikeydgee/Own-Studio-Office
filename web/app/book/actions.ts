'use server';

import { headers } from 'next/headers';
import { workerConfigured } from '../../lib/config';
import { googleCalendarConfig } from '../../lib/google-calendar';
import { createBookingEvent } from '../../lib/calendar-booking';
import {
  BOOKING_KINDS, bookingProblem, formatBookingDate, isBookingKind, type BookingState
} from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { clientAddress } from '../../lib/auth-throttle';
import {
  BOOKING_LIMIT_MESSAGE, bookingSourceColumns, bookingSourceFromForm, buildBookingLead, guardBooking
} from '../../lib/booking-source';
import { recordFunnelEvent } from '../../lib/web-measurement';
import { systemClient } from '../../lib/supabase';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function createBooking(_: BookingState, form: FormData): Promise<BookingState> {
  // Keep the visitor's typed values on every error so the form can echo them
  // back instead of clearing the fields after a failed submit.
  const values = {
    name: value(form, 'name').slice(0, 120),
    email: value(form, 'email').slice(0, 254),
    phone: value(form, 'phone').slice(0, 40),
    kind: value(form, 'kind'),
    slot: value(form, 'slot'),
    notes: value(form, 'notes').slice(0, 2000),
    consent: form.get('consent') === 'yes' ? 'yes' : ''
  };
  const fail = (message: string): BookingState => ({ ok: false, message, values });
  if (!workerConfigured()) return fail('The booking diary is not available right now.');
  if (value(form, 'website')) return { ok: true, message: 'Thank you. The studio will confirm by email.' };
  if (form.get('consent') !== 'yes') return fail('Please agree to be contacted about this booking.');

  const input = {
    name: value(form, 'name'),
    email: value(form, 'email').toLowerCase(),
    phone: value(form, 'phone'),
    kind: value(form, 'kind'),
    slot: value(form, 'slot'),
    notes: value(form, 'notes')
  };
  const db = systemClient();
  const requestHeaders = await headers();

  // Hashed IP and email limits run before any read, write or calendar call.
  const ip = clientAddress((name) => requestHeaders.get(name));
  const limited = await guardBooking(db, ip, input.email);
  if (limited === 'limited') {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail(BOOKING_LIMIT_MESSAGE);
  }

  const closures = await loadBookingClosures(db);
  if (closures.unavailable) {
    return fail('The booking diary could not be read. Please try again in a moment.');
  }
  const problem = bookingProblem(input, new Date(), closures.dates);
  if (problem) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail(problem);
  }
  if (!isBookingKind(input.kind)) return fail('Choose a consultation or a site visit.');
  const startsAt = new Date(input.slot).toISOString();
  const { data: existing } = await db.from('studio_bookings').select('id')
    .eq('starts_at', startsAt).in('status', ['pending', 'confirmed']).maybeSingle();
  if (existing) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail('That time was just taken. Please choose another.');
  }

  const source = bookingSourceFromForm(form, requestHeaders.get('referer'));
  const sourceColumns = bookingSourceColumns(source);
  const { data: booking, error } = await db.from('studio_bookings').insert({
    name: input.name.slice(0, 120),
    email: input.email,
    phone: input.phone || null,
    kind: input.kind,
    starts_at: startsAt,
    notes: input.notes ? input.notes.slice(0, 2000) : null,
    ...sourceColumns
  }).select('id,name,email,phone,kind,starts_at,notes').single();
  if (error || !booking) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail(error?.code === '23505'
      ? 'That time was just taken. Please choose another.'
      : 'The booking could not be saved. Please try again.');
  }

  // Link one Growth lead for attribution. A linkage failure never loses the
  // booking: it is counted separately so the owner can see it.
  const lead = buildBookingLead({
    id: booking.id,
    name: input.name,
    email: input.email,
    phone: input.phone || null,
    kind: input.kind,
    notes: input.notes || null,
    startsAt
  }, source);
  let linked = false;
  try {
    const { error: feedError } = await db.from('studio_enquiry_feed')
      .upsert(lead.enquiry, { onConflict: 'id', ignoreDuplicates: true });
    if (!feedError) {
      const { data: opportunity, error: opportunityError } = await db.from('studio_opportunities')
        .upsert(lead.opportunity, { onConflict: 'source_enquiry_id' })
        .select('id').single();
      if (!opportunityError && opportunity?.id) {
        const { error: linkError } = await db.from('studio_bookings')
          .update({ ...lead.bookingUpdate, opportunity_id: opportunity.id })
          .eq('id', booking.id);
        linked = !linkError;
      }
    }
  } catch {
    linked = false;
  }
  if (!linked) await recordFunnelEvent(db, 'booking_linkage_failed', 'book');

  const label = BOOKING_KINDS[input.kind];
  const when = formatBookingDate(booking.starts_at);
  const detail = [
    `New ${label.toLowerCase()} request.`,
    `Name: ${input.name}`,
    `Email: ${input.email}`,
    input.phone ? `Phone: ${input.phone}` : null,
    `Time: ${when} (Europe/London)`,
    input.notes ? `Note:\n${input.notes}` : null
  ].filter(Boolean).join('\n').slice(0, 8000);

  const { data: task } = await db.from('studio_tasks').insert({
    title: `Booking: ${label} — ${input.name}`.slice(0, 160),
    detail,
    lane: 'Studio',
    agent: 'michael',
    status: 'review',
    source_email: input.email,
    due_at: booking.starts_at,
    source_event: `booking:${booking.id}`
  }).select('id').maybeSingle();
  if (task?.id) await db.from('studio_bookings').update({ task_id: task.id }).eq('id', booking.id);

  const config = googleCalendarConfig();
  const eventId = config ? await createBookingEvent(config, {
    id: booking.id,
    name: booking.name,
    email: booking.email,
    phone: booking.phone,
    kind: input.kind,
    starts_at: booking.starts_at,
    notes: booking.notes
  }) : null;
  if (eventId) await db.from('studio_bookings').update({ calendar_event_id: eventId }).eq('id', booking.id);

  await recordFunnelEvent(db, 'booking_request_success', 'book');

  return {
    ok: true,
    message: `Thank you, ${input.name}. Your ${label.toLowerCase()} request is in. Your appointment is not confirmed yet.`,
    when
  };
}
