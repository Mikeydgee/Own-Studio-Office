'use server';

import { redirect } from 'next/navigation';
import {
  bookingEmailBody, bookingEmailSubject, isBookingKind, slotIsAllowed, type ClientBooking
} from '../../../lib/booking';
import { loadBookingClosures } from '../../../lib/booking-closures';
import { verifyBookingToken } from '../../../lib/booking-token';
import { deleteBookingEvent } from '../../../lib/calendar-booking';
import { outboundProblem } from '../../../lib/config';
import { googleCalendarConfig } from '../../../lib/google-calendar';
import { systemClient } from '../../../lib/supabase';

interface CancelResult {
  outcome: string;
  calendar_event_id: string | null;
  mail_queued: boolean;
}

const safePath = (signed: string) => `/booking/${encodeURIComponent(signed)}`;

function formToken(form: FormData) {
  const signed = String(form.get('token') ?? '').trim();
  return { signed, raw: verifyBookingToken(signed) };
}

export async function cancelClientBooking(form: FormData) {
  const { signed, raw } = formToken(form);
  if (!raw) redirect('/booking/invalid?notice=invalid-token');
  const base = safePath(signed);
  const db = systemClient();

  const { data: view, error: viewError } = await db.rpc('studio_booking_manage_view', { p_token: raw });
  const booking = (view as ClientBooking[] | null)?.[0];
  if (viewError || !booking) redirect(`${base}?notice=invalid-token`);
  if (booking.status === 'cancelled') redirect(`${base}?notice=already-cancelled`);
  if (!isBookingKind(booking.kind)) redirect(`${base}?notice=failed`);

  const queueMail = outboundProblem() === null;
  const subject = bookingEmailSubject({ kind: booking.kind, status: 'cancelled' });
  const body = bookingEmailBody({
    name: booking.name, kind: booking.kind, starts_at: booking.starts_at, status: 'cancelled'
  });
  const { data: cancelled, error } = await db.rpc('studio_booking_cancel_by_token', {
    p_token: raw, p_subject: subject, p_body: body, p_queue_mail: queueMail
  });
  const result = (cancelled as CancelResult[] | null)?.[0];
  if (error || !result) redirect(`${base}?notice=failed`);
  if (result.outcome === 'already_cancelled') redirect(`${base}?notice=already-cancelled`);
  if (result.outcome !== 'cancelled') redirect(`${base}?notice=invalid-token`);

  let calendar = 'none';
  if (result.calendar_event_id) {
    const config = googleCalendarConfig();
    calendar = !config
      ? 'not_configured'
      : await deleteBookingEvent(config, result.calendar_event_id) ? 'removed' : 'failed';
    // A failed record leaves the staff view at "pending". The client statement
    // still describes what actually happened to the calendar attempt.
    await db.rpc('studio_booking_record_calendar_cleanup', { p_token: raw, p_outcome: calendar });
  }
  redirect(`${base}?notice=cancelled&calendar=${calendar}&email=${result.mail_queued ? '1' : '0'}`);
}

export async function requestClientReschedule(form: FormData) {
  const { signed, raw } = formToken(form);
  if (!raw) redirect('/booking/invalid?notice=invalid-token');
  const base = safePath(signed);
  const slot = String(form.get('slot') ?? '').trim();
  const db = systemClient();
  const closures = await loadBookingClosures(db);
  if (closures.unavailable) redirect(`${base}?notice=failed`);
  if (!slotIsAllowed(slot, new Date(), closures.dates)) redirect(`${base}?notice=invalid-slot`);
  const { data, error } = await db.rpc('studio_booking_request_reschedule', {
    p_token: raw, p_starts_at: slot
  });
  if (error || typeof data !== 'string') redirect(`${base}?notice=failed`);
  if (data === 'requested') redirect(`${base}?notice=reschedule-requested`);
  if (data === 'already_requested') redirect(`${base}?notice=reschedule-exists`);
  if (data === 'cancelled') redirect(`${base}?notice=already-cancelled`);
  if (data === 'same_slot') redirect(`${base}?notice=same-slot`);
  if (data === 'invalid_slot') redirect(`${base}?notice=invalid-slot`);
  redirect(`${base}?notice=invalid-token`);
}
