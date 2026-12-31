'use server';

import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { workerConfigured } from '../../lib/config';
import {
  BOOKING_CONSENT_VERSION, bookingLeadRow, bookingTouchRow, parseBookingAttribution
} from '../../lib/booking-attribution';
import {
  BOOKING_KINDS, bookingProblem, formatBookingDate, isBookingKind, type BookingState
} from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { bookingClientIp, pendingBookingRoom, takeBookingAttempt } from '../../lib/booking-throttle';
import { systemClient } from '../../lib/supabase';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function createBooking(_: BookingState, form: FormData): Promise<BookingState> {
  if (!workerConfigured()) return { ok: false, message: 'The booking diary is not available right now.' };
  if (value(form, 'website')) return { ok: true, message: 'Thank you. The studio will confirm by email.' };

  const input = {
    name: value(form, 'name'),
    email: value(form, 'email').toLowerCase(),
    phone: value(form, 'phone'),
    kind: value(form, 'kind'),
    slot: value(form, 'slot'),
    notes: value(form, 'notes')
  };
  const db = systemClient();
  // SEC-03: take a hashed IP and email attempt before any write. A refused or
  // failed throttle blocks the request, so abuse protection never fails open.
  const incoming = await headers();
  const allowed = await takeBookingAttempt(db, {
    ip: bookingClientIp((name) => incoming.get(name)),
    email: input.email
  });
  if (!allowed) {
    return { ok: false, message: 'Too many booking requests just now. Please wait a few minutes and try again.' };
  }
  if (form.get('consent') !== 'yes') return { ok: false, message: 'Please agree to be contacted about this booking.' };

  // J-14: owner closure dates and bank holidays share one offered-slot rule.
  const closures = await loadBookingClosures(db);
  if (closures.unavailable) {
    return { ok: false, message: 'The booking diary could not be read. Please try again in a moment.' };
  }
  const now = new Date();
  const problem = bookingProblem(input, now, closures.dates);
  if (problem) return { ok: false, message: problem };
  if (!isBookingKind(input.kind)) return { ok: false, message: 'Choose a consultation or a site visit.' };
  const room = await pendingBookingRoom(db, input.email, now);
  if (room === 'unavailable') {
    return { ok: false, message: 'The booking diary could not be checked. Please try again in a moment.' };
  }
  if (room === 'limit') {
    return { ok: false, message: 'You already have booking requests waiting for the studio. The studio will reply by email.' };
  }

  const startsAt = new Date(input.slot).toISOString();
  const nowIso = new Date().toISOString();
  const attribution = parseBookingAttribution({
    utmSource: value(form, 'utm_source'), utmMedium: value(form, 'utm_medium'),
    utmCampaign: value(form, 'utm_campaign'), utmContent: value(form, 'utm_content'),
    utmTerm: value(form, 'utm_term'), referrer: value(form, 'referrer'), landingPath: '/book'
  }, nowIso);
  const { data: existing } = await db.from('studio_bookings').select('id')
    .eq('starts_at', startsAt).in('status', ['pending', 'confirmed']).maybeSingle();
  if (existing) return { ok: false, message: 'That time was just taken. Please choose another.' };

  let campaignId: string | null = null;
  if (attribution.campaign) {
    const { data: campaigns, error: campaignError } = await db.from('studio_campaigns')
      .select('id,name').limit(200);
    if (!campaignError && Array.isArray(campaigns)) {
      const match = campaigns.find((row: any) => String(row.id) === attribution.campaign
        || String(row.name ?? '').toLowerCase() === attribution.campaign!.toLowerCase());
      campaignId = match?.id ? String(match.id) : null;
    }
  }
  const enquiryId = randomUUID();

  const { data: booking, error } = await db.from('studio_bookings').insert({
    name: input.name.slice(0, 120),
    email: input.email,
    phone: input.phone || null,
    kind: input.kind,
    starts_at: startsAt,
    notes: input.notes ? input.notes.slice(0, 2000) : null,
    enquiry_id: enquiryId,
    source: attribution.stored,
    consent_at: nowIso,
    consent_version: BOOKING_CONSENT_VERSION
  }).select('id,name,email,phone,kind,starts_at,notes').single();
  if (error || !booking) {
    return {
      ok: false,
      message: error?.code === '23505'
        ? 'That time was just taken. Please choose another.'
        : 'The booking could not be saved. Please try again.'
    };
  }

  // One Growth lead and one first-touch record per booking. Attribution
  // failures are logged and never cancel a valid booking request.
  const { error: leadError } = await db.from('studio_opportunities').insert(bookingLeadRow({
    name: input.name, kind: input.kind, startsAt: booking.starts_at,
    enquiryId, attribution, campaignId
  }));
  if (leadError) console.error('Studio Desk booking lead could not be saved');
  else {
    const touch = bookingTouchRow({ enquiryId, attribution, campaignId, observedAt: nowIso });
    if (touch) {
      const { error: touchError } = await db.from('studio_campaign_touch').insert(touch);
      if (touchError) console.error('Studio Desk booking touch could not be saved');
    }
  }

  const label = BOOKING_KINDS[input.kind];
  const when = formatBookingDate(booking.starts_at);
  const detail = [
    `New ${label.toLowerCase()} request.`,
    `Name: ${input.name}`,
    `Email: ${input.email}`,
    input.phone ? `Phone: ${input.phone}` : null,
    `Time: ${when} (Europe/London)`,
    attribution.attributed ? `Source: ${attribution.note}` : null,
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

  // A request stays out of Google Calendar until the studio confirms it. The
  // confirmation path creates the event.
  return {
    ok: true,
    message: `Thank you, ${input.name}. Your ${label.toLowerCase()} request is in. Your appointment is not confirmed yet.`,
    when
  };
}
