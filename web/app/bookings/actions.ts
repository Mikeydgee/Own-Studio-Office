'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { extractBrief } from '../../lib/rollout/f11-consultation';
import { sha256 } from '../../lib/rollout/shared';
import {
  bookingCalendarAction, bookingEmailBody, bookingEmailSubject, bookingRescheduleEmailBody,
  bookingRescheduleEmailSubject, isBookingKind, type BookingEmailKind, type BookingRescheduleDecision
} from '../../lib/booking';
import { bookingManagePath } from '../../lib/booking-token';
import { isClosureDate } from '../../lib/booking-closures';
import {
  cancelBooking, confirmBooking, issueBookingManageToken, readBookingManageTokenState, restoreBookingManageToken,
  type BookingManageTokenState
} from '../../lib/booking-workflow';
import { createBookingEvent, deleteBookingEvent, moveBookingEvent, repairBookingEvent } from '../../lib/calendar-booking';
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
  requested_starts_at: string | null;
  reschedule_status: string | null;
}

interface RescheduleDecisionResult {
  outcome: string;
  starts_at: string | null;
  calendar_event_id: string | null;
  mail_queued: boolean;
  request_id: string | null;
}

interface CalendarSyncClaim {
  outcome: string;
  booking_id: string | null;
  action: string | null;
  starts_at: string | null;
  booking_status: string | null;
  attempt: string | null;
}

interface CalendarRepairResult {
  outcome: 'created' | 'updated' | 'failed' | 'not_configured' | 'none';
  event_id: string | null;
  reason: string | null;
}

type StudioDb = ReturnType<typeof systemClient>;

function configuredOrigin() {
  const value = process.env.STUDIO_DESK_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {
    // Fall back to the request headers.
  }
  return null;
}

async function requestOrigin() {
  const configured = configuredOrigin();
  if (configured) return configured;
  const values = await headers();
  // A browser action carries the public page origin. The proxy host can be an
  // internal address, so prefer the origin or referer before the host header.
  for (const key of ['referer', 'origin']) {
    const value = values.get(key);
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
    } catch {
      // Try the next header.
    }
  }
  const host = (values.get('x-forwarded-host') ?? values.get('host') ?? '').split(',')[0].trim().toLowerCase();
  const proto = (values.get('x-forwarded-proto') ?? 'http').split(',')[0].trim().toLowerCase();
  if (!/^[a-z0-9.-]+(?::\d+)?$/.test(host)) return null;
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

interface RotatedManageUrl {
  url: string;
  previous: BookingManageTokenState;
}

/**
 * Rotate the client link and keep the old hash. The caller restores the old
 * hash unless a new email with the new link is actually queued, so a failed or
 * repeated send never kills the client's current link.
 */
async function confirmationManageUrl(booking: BookingRow): Promise<RotatedManageUrl | null> {
  const origin = await requestOrigin();
  if (!origin) return null;
  const previous = await readBookingManageTokenState(booking.id);
  if (!previous) return null;
  const token = await issueBookingManageToken(booking.id);
  if (!token) return null;
  const path = bookingManagePath(token);
  if (!path) {
    await restoreBookingManageToken(booking.id, previous);
    return null;
  }
  return { url: `${origin}${path}`, previous };
}

async function queueBookingEmail(db: StudioDb, booking: BookingRow, kind: BookingEmailKind) {
  if (!isBookingKind(booking.kind) || outboundProblem()) return false;
  const subject = bookingEmailSubject({ kind: booking.kind, status: kind });
  let body: string;
  let rotated: RotatedManageUrl | null = null;
  if (kind === 'confirmed') {
    rotated = await confirmationManageUrl(booking);
    if (!rotated) return false;
    body = bookingEmailBody({
      name: booking.name, kind: booking.kind, starts_at: booking.starts_at, status: kind, manage_url: rotated.url
    });
  } else {
    body = bookingEmailBody({
      name: booking.name, kind: booking.kind, starts_at: booking.starts_at, status: kind
    });
  }
  try {
    const { data, error } = await db.rpc('studio_queue_booking_email', {
      booking: booking.id, email_kind: kind, q_subject: subject, q_body: body
    });
    const queuedNow = !error && Boolean(data);
    let success = queuedNow;
    if (!success && !error) {
      // A second click found the one-shot email already queued. Treat that as
      // success, so the owner is not told to fix a working connection.
      const { data: existing } = await systemClient().from('studio_tasks')
        .select('id').eq('source_event', `booking-mail:${booking.id}:${kind}`).maybeSingle();
      success = Boolean(existing);
    }
    if (!queuedNow && rotated) await restoreBookingManageToken(booking.id, rotated.previous);
    return success;
  } catch {
    if (rotated) await restoreBookingManageToken(booking.id, rotated.previous);
    return false;
  }
}

const calendarFlag = (outcome: string) =>
  outcome === 'removed' ? '1' : outcome === 'none' ? 'none' : '0';

const calendarClaimNotices: Record<string, string> = {
  denied: 'denied',
  invalid: 'invalid',
  missing: 'missing',
  not_confirmed: 'calendar-sync-not-confirmed',
  cancelled: 'calendar-sync-cancelled',
  already_synced: 'calendar-sync-already',
  busy: 'calendar-sync-busy',
  invalid_action: 'calendar-sync-invalid'
};

/** Run one repair with the existing calendar helpers. A repair never emails. */
async function repairBookingCalendar(booking: BookingRow, action: string | null): Promise<CalendarRepairResult> {
  const config = googleCalendarConfig();
  if (!config) {
    return { outcome: 'not_configured', event_id: null, reason: 'Google Calendar is not connected.' };
  }
  if (!isBookingKind(booking.kind)) {
    return { outcome: 'failed', event_id: null, reason: 'The booking type is invalid.' };
  }
  const payload = {
    id: booking.id,
    name: booking.name,
    email: booking.email,
    phone: booking.phone,
    kind: booking.kind,
    starts_at: booking.starts_at,
    notes: booking.notes
  };
  if (action === 'remove') {
    if (!booking.calendar_event_id) {
      return { outcome: 'none', event_id: null, reason: null };
    }
    const removed = await deleteBookingEvent(config, booking.calendar_event_id);
    return removed
      ? { outcome: 'none', event_id: null, reason: null }
      : { outcome: 'failed', event_id: null, reason: 'The calendar event could not be removed.' };
  }
  if (action !== 'create' && action !== 'update') {
    return { outcome: 'failed', event_id: null, reason: 'The calendar repair action is invalid.' };
  }
  const repaired = await repairBookingEvent(config, payload, booking.calendar_event_id);
  if (repaired.outcome === 'failed') {
    return {
      outcome: 'failed', event_id: null,
      reason: action === 'create' ? 'The calendar event could not be created.' : 'The calendar event could not be updated.'
    };
  }
  return { outcome: repaired.outcome, event_id: repaired.id, reason: null };
}

async function recordCalendarRepair(
  db: StudioDb, booking: string, attempt: string, result: CalendarRepairResult
) {
  const { data, error } = await db.rpc('studio_booking_record_calendar_move', {
    p_booking: booking,
    p_outcome: result.outcome,
    p_event_id: result.event_id,
    p_attempt: attempt,
    p_reason: result.reason
  });
  return !error && data === true;
}

export async function repairBookingCalendarSync(form: FormData) {
  const { db: sessionDb, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  if (!isEnquiryId(id)) redirect('/bookings?notice=invalid');

  const { data: claimData, error: claimError } = await sessionDb.rpc('studio_booking_calendar_sync_claim', {
    p_booking: id, p_action: null
  });
  const claim = (claimData as CalendarSyncClaim[] | null)?.[0];
  if (claimError || !claim) redirect('/bookings?notice=calendar-sync-failed');
  if (claim.outcome !== 'claimed') {
    redirect(`/bookings?notice=${calendarClaimNotices[claim.outcome] ?? 'calendar-sync-failed'}`);
  }

  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id')
    .eq('id', id).maybeSingle();
  const booking = data as BookingRow | null;
  if (error || !booking) redirect('/bookings?notice=missing');
  if (claim.booking_status && booking.status !== claim.booking_status) {
    redirect('/bookings?notice=calendar-sync-stale');
  }

  const result = await repairBookingCalendar(booking, claim.action);
  if (!claim.attempt || !await recordCalendarRepair(db, id, claim.attempt, result)) {
    redirect('/bookings?notice=calendar-sync-record-failed');
  }
  const resultName = result.outcome === 'none' && claim.action === 'remove' ? 'removed' : result.outcome;
  redirect(`/bookings?notice=calendar-repaired&result=${resultName}`);
}

export async function repairAllBookingCalendarSync() {
  const { db: sessionDb, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');

  const { data: claimData, error: claimError } = await sessionDb.rpc('studio_booking_calendar_sync_claim_all');
  const claims = (claimData as CalendarSyncClaim[] | null) ?? [];
  if (claimError) redirect('/bookings?notice=calendar-sync-failed');
  if (!claims.length || claims[0].outcome === 'none') redirect('/bookings?notice=calendar-sync-none');
  if (claims[0].outcome !== 'claimed') {
    redirect(`/bookings?notice=${calendarClaimNotices[claims[0].outcome] ?? 'calendar-sync-failed'}`);
  }

  const claimed = claims.filter((claim) => claim.outcome === 'claimed' && claim.booking_id && claim.attempt);
  const db = systemClient();
  const { data: bookingData } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id')
    .in('id', claimed.map((claim) => claim.booking_id));
  const bookings = new Map((bookingData ?? []).map((row) => [row.id, row as BookingRow]));

  let synced = 0;
  let notConnected = 0;
  let failed = 0;
  for (const claim of claimed) {
    const booking = claim.booking_id ? bookings.get(claim.booking_id) : null;
    if (!booking || !claim.attempt || (claim.booking_status && booking.status !== claim.booking_status)) {
      failed += 1;
      continue;
    }
    const result = await repairBookingCalendar(booking, claim.action);
    if (!await recordCalendarRepair(db, booking.id, claim.attempt, result)) {
      failed += 1;
      continue;
    }
    if (result.outcome === 'not_configured') notConnected += 1;
    else if (result.outcome === 'failed') failed += 1;
    else synced += 1;
  }

  redirect(`/bookings?notice=calendar-synced-all&synced=${synced}&not_connected=${notConnected}&failed=${failed}`);
}

export async function updateBooking(form: FormData) {
  const { db: sessionDb, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  const operation = String(form.get('operation') ?? '');
  if (!isEnquiryId(id) || !['confirm', 'cancel'].includes(operation)) redirect('/bookings?notice=invalid');

  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,requested_starts_at,reschedule_status')
    .eq('id', id).maybeSingle();
  const booking = data as BookingRow | null;
  if (error || !booking) redirect('/bookings?notice=missing');
  if (booking.status === 'cancelled') redirect('/bookings?notice=invalid');

  if (operation === 'cancel') {
    const result = await cancelBooking(booking);
    if (!result.ok) redirect('/bookings?notice=failed');
    const emailQueued = await queueBookingEmail(sessionDb, { ...booking, status: 'cancelled' }, 'cancelled');
    redirect(`/bookings?notice=cancelled&calendar=${calendarFlag(result.calendar)}&email=${emailQueued ? '1' : '0'}`);
  }

  const result = await confirmBooking(booking);
  if (!result.ok) redirect('/bookings?notice=failed');
  const emailQueued = await queueBookingEmail(sessionDb, { ...booking, status: 'confirmed' }, 'confirmed');
  redirect(`/bookings?notice=confirmed&calendar=${result.event_id ? '1' : '0'}&email=${emailQueued ? '1' : '0'}`);
}

/** BQ-22: queue the missing booking email again after the owner fixes email setup. */
export async function retryBookingEmail(form: FormData) {
  const { db: sessionDb, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  if (!isEnquiryId(id)) redirect('/bookings?notice=invalid');
  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,requested_starts_at,reschedule_status')
    .eq('id', id).maybeSingle();
  const booking = data as BookingRow | null;
  if (error || !booking) redirect('/bookings?notice=missing');
  if (booking.status !== 'confirmed' && booking.status !== 'cancelled') {
    redirect('/bookings?notice=booking-email-pending');
  }
  const kind: BookingEmailKind = booking.status;
  const { data: existing, error: existingError } = await db.from('studio_tasks')
    .select('id').eq('source_event', `booking-mail:${booking.id}:${kind}`).maybeSingle();
  if (existingError) redirect('/bookings?notice=booking-email-failed');
  if (existing) redirect('/bookings?notice=booking-email-exists');
  if (outboundProblem()) redirect('/bookings?notice=booking-email-setup');
  const queued = await queueBookingEmail(sessionDb, booking, kind);
  redirect(`/bookings?notice=${queued ? 'booking-email-queued' : 'booking-email-failed'}`);
}

/** J-14: the owner can close or reopen one day in the booking diary. */
export async function setBookingClosure(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied#booking-closures');
  const date = String(form.get('date') ?? '').trim();
  const note = String(form.get('note') ?? '').trim();
  if (!isClosureDate(date) || note.length > 120) redirect('/bookings?notice=closure-invalid#booking-closures');
  const { data, error } = await db.rpc('studio_booking_closure_set', {
    p_date: date, p_note: note || null
  });
  redirect(`/bookings?notice=${error || data !== true ? 'closure-failed' : 'closure-saved'}#booking-closures`);
}

export async function removeBookingClosure(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied#booking-closures');
  const date = String(form.get('date') ?? '').trim();
  if (!isClosureDate(date)) redirect('/bookings?notice=closure-invalid#booking-closures');
  const { data, error } = await db.rpc('studio_booking_closure_remove', { p_date: date });
  redirect(`/bookings?notice=${error || data !== true ? 'closure-failed' : 'closure-removed'}#booking-closures`);
}

export async function decideReschedule(form: FormData) {
  const { db: sessionDb, owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  const decision = String(form.get('decision') ?? '');
  const requested = String(form.get('requested') ?? '');
  const expected = Date.parse(requested);
  if (!isEnquiryId(id) || !['accept', 'decline'].includes(decision) || !Number.isFinite(expected)) {
    redirect('/bookings?notice=invalid');
  }

  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,requested_starts_at,reschedule_status')
    .eq('id', id).maybeSingle();
  const booking = data as BookingRow | null;
  if (error || !booking) redirect('/bookings?notice=missing');
  if (!isBookingKind(booking.kind)) redirect('/bookings?notice=invalid');

  const emailDecision: BookingRescheduleDecision = decision === 'accept' ? 'accepted' : 'declined';
  const canMail = booking.reschedule_status === 'requested'
    && booking.requested_starts_at !== null
    && Date.parse(booking.requested_starts_at) === expected
    && outboundProblem() === null;
  const rotated = canMail ? await confirmationManageUrl(booking) : null;
  const queueMail = Boolean(canMail && rotated);
  const requestedAt = booking.requested_starts_at ?? new Date(expected).toISOString();
  const subject = queueMail
    ? bookingRescheduleEmailSubject(booking.kind, emailDecision)
    : '';
  const body = queueMail && rotated
    ? bookingRescheduleEmailBody({
      name: booking.name, kind: booking.kind, decision: emailDecision,
      original_starts_at: booking.starts_at, requested_starts_at: requestedAt, manage_url: rotated.url
    })
    : '';

  const { data: resultData, error: resultError } = await sessionDb.rpc('studio_booking_decide_reschedule', {
    p_booking: id,
    p_decision: decision,
    p_expected_requested_at: new Date(expected).toISOString(),
    p_subject: subject,
    p_body: body,
    p_queue_mail: queueMail
  });
  const result = (resultData as RescheduleDecisionResult[] | null)?.[0];
  if (resultError || !result) {
    if (rotated) await restoreBookingManageToken(id, rotated.previous);
    redirect('/bookings?notice=failed');
  }
  // A refused request or an action that queued no email must leave the
  // client's existing link working.
  if (rotated && result.mail_queued !== true) await restoreBookingManageToken(id, rotated.previous);

  if (result.outcome === 'accepted') {
    const newStart = result.starts_at ?? requestedAt;
    let calendar = 'none';
    let movedEventId: string | null = null;
    const config = googleCalendarConfig();
    const calendarBooking = {
      id: booking.id, name: booking.name, email: booking.email, phone: booking.phone,
      kind: booking.kind, starts_at: newStart, notes: booking.notes
    };
    if (!config) {
      calendar = 'not_configured';
    } else if (result.calendar_event_id) {
      const moved = await moveBookingEvent(config, result.calendar_event_id, calendarBooking);
      calendar = moved.outcome;
      movedEventId = moved.id;
    } else {
      const created = await createBookingEvent(config, calendarBooking);
      calendar = created ? 'created' : 'failed';
      movedEventId = created;
    }
    await db.rpc('studio_booking_record_calendar_move', {
      p_booking: id, p_outcome: calendar, p_event_id: movedEventId
    });
    redirect(`/bookings?notice=reschedule-accepted&calendar=${calendar}&email=${result.mail_queued ? '1' : '0'}`);
  }
  if (result.outcome === 'declined') {
    redirect(`/bookings?notice=reschedule-declined&email=${result.mail_queued ? '1' : '0'}`);
  }

  const notices: Record<string, string> = {
    already_accepted: 'reschedule-already-accepted',
    already_declined: 'reschedule-already-declined',
    stale: 'reschedule-stale',
    cancelled: 'reschedule-cancelled',
    expired: 'reschedule-expired',
    conflict: 'reschedule-conflict',
    invalid_slot: 'reschedule-invalid-slot',
    denied: 'denied',
    missing: 'missing',
    invalid: 'invalid'
  };
  redirect(`/bookings?notice=${notices[result.outcome] ?? 'failed'}`);
}

export async function createBookingCalendarEvent(form: FormData) {
  const { owner } = await requireMember();
  if (!owner) redirect('/bookings?notice=denied');
  const id = String(form.get('booking') ?? '');
  if (!isEnquiryId(id)) redirect('/bookings?notice=invalid');

  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,requested_starts_at,reschedule_status')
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

function rolloutActor(member: { uid: string; owner: boolean; aal?: string | null }) {
  return { uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const, owner: member.owner, enabled: true, aal: member.aal ?? null };
}

export async function captureConsultation(form: FormData) {
  const member = await requireMember();
  const { db } = member;
  if (!featureVisible('F11', rolloutActor(member))) redirect('/bookings?notice=feature-off#consultations');
  const bookingRaw = String(form.get('booking') ?? '').trim();
  const bookingId = isEnquiryId(bookingRaw) ? bookingRaw : null;
  const notes = String(form.get('notes') ?? '').trim();
  const consentRef = String(form.get('consent_ref') ?? '').trim();
  if (!notes || !consentRef) redirect('/bookings?notice=consultation-failed#consultations');
  const sourceHash = sha256({ bookingId, notes, consentRef }).slice(0, 32);
  const { data: existingConsultation } = await db.from('studio_consultation').select('*')
    .eq('source_hash', sourceHash).eq('consent_ref', consentRef).maybeSingle();
  const consultationId = existingConsultation?.id ?? randomUUID();
  const { data: existingBrief } = existingConsultation
    ? await db.from('studio_brief_revision').select('*').eq('consultation_id', consultationId).order('version', { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const transcript = String(form.get('transcript') ?? '').trim();
  const audioPresent = Boolean(transcript);
  const permissionRecorded = form.get('permission_recorded') === 'yes';
  const providerApproved = form.get('provider_approved') === 'yes';
  const retentionDays = Number(form.get('retention_days') ?? 7);
  const surveyConfirmed = form.get('survey_confirmed') === 'yes';
  const surveyRoom = String(form.get('survey_room') ?? '').trim().toLowerCase();
  const surveyDimensions = String(form.get('survey_dimensions') ?? '').trim();
  const surveyEvidence = surveyConfirmed && surveyRoom && surveyDimensions
    ? { confirmed: true, rooms: { [surveyRoom]: { dimensionsVerified: true, dimensions: surveyDimensions } } }
    : null;
  const existing = existingBrief ? {
    sourceHash, consentRef, version: existingBrief.version,
    draft: { rooms: existingBrief.rooms ?? [], facts: existingBrief.facts ?? {}, citations: [] },
    gaps: existingBrief.gaps ?? [], state: existingConsultation?.state ?? 'review'
  } : null;
  const result = extractBrief(consultationId, sourceHash, consentRef, {
    notes,
    permission: {
      recorded: permissionRecorded, purpose: 'consultation', retentionDays,
      participantsConsented: form.get('participants_consented') === 'yes', providerApproved
    },
    audio: audioPresent ? {
      present: true, transcriptStatus: 'ok', transcript, providerApproved, scanPassed: true
    } : null,
    surveyEvidence, existing, now: new Date().toISOString()
  });
  if (!result.ok && !result.draft) redirect('/bookings?notice=consultation-failed#consultations');
  const { error: consultError } = await db.from('studio_consultation').upsert({
    id: consultationId, booking_id: bookingId, source_hash: sourceHash, consent_ref: consentRef,
    permission_ref: consentRef, state: result.state, recorded_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }, { onConflict: 'source_hash,consent_ref' });
  if (consultError) redirect('/bookings?notice=consultation-failed#consultations');
  if (result.ok && result.draft) {
    const { error: briefError } = await db.from('studio_brief_revision').upsert({
      consultation_id: consultationId, version: result.version, rooms: result.draft.rooms,
      facts: result.draft.facts, gaps: result.gaps, updated_at: new Date().toISOString()
    }, { onConflict: 'consultation_id,version' });
    if (briefError) redirect('/bookings?notice=consultation-failed#consultations');
  }
  revalidatePath('/bookings');
  revalidatePath('/enquiries');
  redirect('/bookings?notice=consultation-saved#consultations');
}

export async function approveBrief(form: FormData) {
  const member = await requireMember();
  const { db, owner, uid } = member;
  if (!owner) redirect('/bookings?notice=denied#consultations');
  if (!featureVisible('F11', rolloutActor(member))) redirect('/bookings?notice=feature-off#consultations');
  const briefId = String(form.get('brief') ?? '');
  const consultationId = String(form.get('consultation') ?? '');
  if (!isEnquiryId(briefId) || !isEnquiryId(consultationId)) redirect('/bookings?notice=invalid#consultations');
  const { data: brief } = await db.from('studio_brief_revision').select('id,gaps').eq('id', briefId).eq('consultation_id', consultationId).maybeSingle();
  if (!brief) redirect('/bookings?notice=brief-failed#consultations');
  const gaps = Array.isArray(brief.gaps) ? brief.gaps as Array<{ blocking?: boolean; resolved?: boolean }> : [];
  if (gaps.some((gap) => gap.blocking !== false && !gap.resolved)) redirect('/bookings?notice=brief-failed#consultations');
  const { error } = await db.from('studio_brief_revision').update({
    approved_by: uid, approved_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }).eq('id', briefId);
  if (!error) {
    await db.from('studio_consultation').update({ state: 'approved', approved_by: uid, updated_at: new Date().toISOString() }).eq('id', consultationId);
  }
  revalidatePath('/bookings');
  revalidatePath('/enquiries');
  redirect(`/bookings?notice=${error ? 'brief-failed' : 'brief-approved'}#consultations`);
}
