'use server';

import { headers } from 'next/headers';
import { workerConfigured } from '../../lib/config';
import {
  BOOKING_CONSENT_VERSION, bookingTouchRow, parseBookingAttribution
} from '../../lib/booking-attribution';
import {
  BOOKING_KINDS, bookingProblem, bookingValuesFromForm, formatBookingDate, isBookingKind, type BookingState
} from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { bookingClientIp, pendingBookingRoom, takeBookingAttempt } from '../../lib/booking-throttle';
import {
  BOOKING_LIMIT_MESSAGE, bookingSourceColumns, bookingSourceFromForm, buildBookingLead
} from '../../lib/booking-source';
import { recordFunnelEvent } from '../../lib/web-measurement';
import { systemClient } from '../../lib/supabase';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function createBooking(_: BookingState, form: FormData): Promise<BookingState> {
  // Keep the visitor's typed values on every error so the form can echo them
  // back instead of clearing the fields after a failed submit.
  const values = bookingValuesFromForm((key) => form.get(key));
  const fail = (message: string): BookingState => ({ ok: false, message, values });
  if (!workerConfigured()) return fail('The booking diary is not available right now.');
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
  const requestHeaders = await headers();

  // SEC-03: take a hashed IP and email attempt before any read or write. A
  // refused or failed throttle blocks the request, so abuse protection never
  // fails open.
  const allowed = await takeBookingAttempt(db, {
    ip: bookingClientIp((name) => requestHeaders.get(name)),
    email: input.email
  });
  if (!allowed) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail(BOOKING_LIMIT_MESSAGE);
  }
  if (form.get('consent') !== 'yes') return fail('Please agree to be contacted about this booking.');

  // J-14: owner closure dates and bank holidays share one offered-slot rule.
  const closures = await loadBookingClosures(db);
  if (closures.unavailable) {
    return fail('The booking diary could not be read. Please try again in a moment.');
  }
  const now = new Date();
  const problem = bookingProblem(input, now, closures.dates);
  if (problem) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail(problem);
  }
  if (!isBookingKind(input.kind)) return fail('Choose a consultation or a site visit.');
  const room = await pendingBookingRoom(db, input.email, now);
  if (room === 'unavailable') {
    return fail('The booking diary could not be checked. Please try again in a moment.');
  }
  if (room === 'limit') {
    return fail('You already have booking requests waiting for the studio. The studio will reply by email.');
  }

  const startsAt = new Date(input.slot).toISOString();
  const nowIso = new Date().toISOString();
  const attribution = parseBookingAttribution({
    utmSource: value(form, 'utm_source'), utmMedium: value(form, 'utm_medium'),
    utmCampaign: value(form, 'utm_campaign'), utmContent: value(form, 'utm_content'),
    utmTerm: value(form, 'utm_term'), referrer: value(form, 'referrer') || requestHeaders.get('referer') || '',
    landingPath: '/book'
  }, nowIso);
  const { data: existing } = await db.from('studio_bookings').select('id')
    .eq('starts_at', startsAt).in('status', ['pending', 'confirmed']).maybeSingle();
  if (existing) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail('That time was just taken. Please choose another.');
  }

  const source = bookingSourceFromForm(form, requestHeaders.get('referer'));
  const sourceColumns = bookingSourceColumns(source);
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
  const { data: booking, error } = await db.from('studio_bookings').insert({
    name: input.name.slice(0, 120),
    email: input.email,
    phone: input.phone || null,
    kind: input.kind,
    starts_at: startsAt,
    notes: input.notes ? input.notes.slice(0, 2000) : null,
    ...sourceColumns,
    source: attribution.stored,
    consent_at: nowIso,
    consent_version: BOOKING_CONSENT_VERSION
  }).select('id,name,email,phone,kind,starts_at,notes').single();
  if (error || !booking) {
    await recordFunnelEvent(db, 'booking_request_error', 'book');
    return fail(error?.code === '23505'
      ? 'That time was just taken. Please choose another.'
      : 'The booking could not be saved. Please try again.');
  }

  // Link one Growth lead and its enquiry snapshot for attribution. A linkage
  // failure never loses the booking: it is counted separately so the owner can
  // see it. The snapshot uses the booking id so the link is idempotent and F28
  // counts this booking as a consultation.
  const lead = buildBookingLead({
    id: booking.id,
    name: input.name,
    email: input.email,
    phone: input.phone || null,
    kind: input.kind,
    notes: input.notes || null,
    startsAt
  }, source, now);
  let linked = false;
  try {
    const { error: feedError } = await db.from('studio_enquiry_feed')
      .upsert(lead.enquiry, { onConflict: 'id', ignoreDuplicates: true });
    if (!feedError) {
      const { data: opportunity, error: opportunityError } = await db.from('studio_opportunities')
        .upsert({ ...lead.opportunity, campaign_id: campaignId }, { onConflict: 'source_enquiry_id' })
        .select('id').single();
      if (!opportunityError && opportunity?.id) {
        const { error: linkError } = await db.from('studio_bookings')
          .update({ ...lead.bookingUpdate, opportunity_id: opportunity.id })
          .eq('id', booking.id);
        linked = !linkError;
        if (linkError) console.error('Studio Desk booking lead link could not be saved');
      } else if (opportunityError) {
        console.error('Studio Desk booking lead could not be saved');
      }
    }
  } catch {
    linked = false;
  }
  if (!linked) await recordFunnelEvent(db, 'booking_linkage_failed', 'book');
  else {
    // One first-touch campaign record per booking. A failure is logged and
    // never cancels a valid booking request.
    const touch = bookingTouchRow({ enquiryId: booking.id, attribution, campaignId, observedAt: nowIso });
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

  await recordFunnelEvent(db, 'booking_request_success', 'book');

  // A request stays out of Google Calendar until the studio confirms it. The
  // confirmation path creates the event.
  return {
    ok: true,
    message: `Thank you, ${input.name}. Your ${label.toLowerCase()} request is in. Your appointment is not confirmed yet.`,
    when
  };
}
