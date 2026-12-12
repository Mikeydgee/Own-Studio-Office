import Link from 'next/link';
import { requireMember } from '../../lib/access';
import {
  BOOKING_KINDS, calendarMoveText, formatBookingDate, isBookingKind, rescheduleDecisionNotice
} from '../../lib/booking';
import { systemClient } from '../../lib/supabase';
import { Shell } from '../shell';
import { createBookingCalendarEvent, decideReschedule, updateBooking } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, string> = {
  'confirmed-no-calendar': 'Booking confirmed. The calendar event was not created. Check the Google Calendar connection.',
  'cancelled-calendar': 'Booking cancelled. The calendar event could not be removed. Remove it in Google Calendar.',
  'calendar-created': 'Calendar event saved.',
  'calendar-setup': 'The Google Calendar connection is not configured. Add the connector and calendar ID, then try again.',
  'calendar-failed': 'The calendar event was not created. Check the Google Calendar scope and connection.',
  'calendar-exists': 'This booking already has a calendar event.',
  'reschedule-stale': 'That request changed or was already handled. Refresh and check the booking.',
  'reschedule-conflict': 'That time is now taken. The booking was not moved. Decline the request or ask the client for another time.',
  'reschedule-invalid-slot': 'The requested time is no longer valid. The booking was not moved.',
  'reschedule-expired': 'The booking has already passed. The request cannot be accepted.',
  'reschedule-cancelled': 'The booking is cancelled. The request cannot be accepted.',
  'reschedule-already-accepted': 'This request was already accepted.',
  'reschedule-already-declined': 'This request was already declined.',
  'reschedule-failed': 'The reschedule decision could not be saved. Try again.',
  denied: 'Only the studio owner can confirm, cancel or move bookings.',
  invalid: 'That booking cannot be changed.',
  missing: 'That booking was not found.',
  failed: 'The booking could not be updated. Try again.'
};

const alertNotices = new Set([
  'confirmed-no-calendar', 'cancelled-calendar', 'calendar-setup', 'calendar-failed',
  'reschedule-stale', 'reschedule-conflict', 'reschedule-invalid-slot', 'reschedule-expired',
  'reschedule-cancelled', 'reschedule-failed', 'denied', 'invalid', 'missing', 'failed'
]);

function outcomeNotice(notice?: string, calendar?: string, email?: string) {
  if (notice === 'confirmed') {
    if (calendar === undefined && email === undefined) return { text: 'Booking confirmed.', tone: 'status' as const };
    const calendarOk = calendar === '1';
    const emailOk = email === '1';
    return {
      text: `Booking confirmed. ${calendarOk
        ? 'The calendar event is saved.'
        : 'The calendar event was not created. Check the Google Calendar connection.'} ${emailOk
        ? 'The confirmation email is queued.'
        : 'The confirmation email was not queued. Check the email setup.'}`,
      tone: calendarOk && emailOk ? 'status' as const : 'alert' as const
    };
  }
  if (notice === 'cancelled') {
    if (calendar === undefined && email === undefined) return { text: 'Booking cancelled.', tone: 'status' as const };
    const calendarNone = calendar === 'none';
    const calendarOk = calendar === '1';
    const emailOk = email === '1';
    return {
      text: `Booking cancelled. ${calendarNone
        ? 'There was no calendar event to remove.'
        : calendarOk
          ? 'The calendar event was removed.'
          : 'The calendar event could not be removed. Remove it in Google Calendar.'} ${emailOk
        ? 'The cancellation email is queued.'
        : 'The cancellation email was not queued. Check the email setup.'}`,
      tone: (calendarNone || calendarOk) && emailOk ? 'status' as const : 'alert' as const
    };
  }
  if (notice === 'reschedule-accepted') {
    if (calendar === undefined && email === undefined) return { text: 'Reschedule accepted.', tone: 'status' as const };
    return rescheduleDecisionNotice('accepted', calendar, email);
  }
  if (notice === 'reschedule-declined') {
    if (calendar === undefined && email === undefined) return { text: 'Reschedule declined.', tone: 'status' as const };
    return rescheduleDecisionNotice('declined', calendar, email);
  }
  return null;
}

interface BookingRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
  status: 'pending' | 'confirmed' | 'cancelled';
  calendar_event_id: string | null;
  task_id: string | null;
  requested_starts_at: string | null;
  reschedule_status: string | null;
  cancelled_via: string | null;
  calendar_cleanup_status: string | null;
  calendar_move_status: string | null;
}

function calendarCleanupText(row: BookingRow) {
  switch (row.calendar_cleanup_status) {
    case 'removed': return 'Calendar event removed.';
    case 'failed': return 'Calendar event could not be removed. Remove it in Google Calendar.';
    case 'not_configured': return 'Calendar not connected. Check the calendar for an event.';
    case 'pending': return 'Calendar removal pending.';
    case 'none': return 'There was no calendar event.';
    default: return row.calendar_event_id ? 'Calendar event saved.' : 'No calendar event yet.';
  }
}

const statusTone = (status: BookingRow['status']) =>
  status === 'confirmed' ? 'done' : status === 'cancelled' ? 'failed' : 'attention';

export default async function BookingsPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; calendar?: string; email?: string }>;
}) {
  const { owner } = await requireMember();
  const { notice, calendar, email } = await searchParams;
  const outcome = outcomeNotice(notice, calendar, email);
  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,task_id,requested_starts_at,reschedule_status,cancelled_via,calendar_cleanup_status,calendar_move_status')
    .order('starts_at', { ascending: true }).limit(100);
  const rows = (data ?? []) as BookingRow[];

  return <Shell active="bookings" owner={owner}>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Studio diary</p>
        <h1>Bookings<span className="period">.</span></h1>
        <p>Consultation and site-visit requests from the public booking page.</p>
      </div>
      <Link className="button secondary" href="/book">Open booking page</Link>
    </header>

    {outcome && <p className="notice" role={outcome.tone}>{outcome.text}</p>}
    {!outcome && notice && notices[notice] && <p className="notice" role={alertNotices.has(notice) ? 'alert' : 'status'}>
      {notices[notice]}
    </p>}
    {error && <p className="notice" role="alert">Bookings could not be loaded. Refresh to try again.</p>}

    <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Requests</p><h2>{rows.length} in the diary</h2></div>
        <span className="status">{rows.filter((row) => row.status === 'pending').length} to confirm</span>
      </div>
      {rows.length ? <div className="project-card-body">
        <ul className="project-activity">
          {rows.map((row) => <li key={row.id}>
            <time dateTime={row.starts_at}>{formatBookingDate(row.starts_at)}</time>
            <p><strong>{row.name}</strong> · {isBookingKind(row.kind) ? BOOKING_KINDS[row.kind] : 'Visit'}
              {' '}<span className="status" data-status={statusTone(row.status)}>{row.status === 'pending' ? 'To confirm' : row.status === 'confirmed' ? 'Confirmed' : 'Cancelled'}</span></p>
            <p className="muted">{row.email}{row.phone ? ` · ${row.phone}` : ''}</p>
            {row.notes && <p className="prose">{row.notes}</p>}
            {row.reschedule_status === 'requested' && row.requested_starts_at && <p className="notice" role="status">
              Reschedule requested: {formatBookingDate(row.requested_starts_at)}. The client is waiting for the studio.
            </p>}
            {row.reschedule_status === 'accepted' && <p className="notice" role="status">
              Reschedule accepted. The booking is at {formatBookingDate(row.starts_at)}.
            </p>}
            {row.reschedule_status === 'declined' && <p className="notice" role="alert">
              Reschedule declined. The booking stays at {formatBookingDate(row.starts_at)}.
            </p>}
            <p className="muted">
              {row.status === 'cancelled'
                ? calendarCleanupText(row)
                : calendarMoveText(Boolean(row.calendar_event_id), row.calendar_move_status)}
              {row.cancelled_via === 'client' && ' · Cancelled by the client'}
              {row.task_id && <> · <Link className="text-link" href={`/?task=${row.task_id}#review`}>Open the studio task</Link></>}
            </p>
            {owner && row.status !== 'cancelled' && <div className="project-buttons">
              {row.reschedule_status === 'requested' && row.requested_starts_at && <>
                <form action={decideReschedule}>
                  <input type="hidden" name="booking" value={row.id} />
                  <input type="hidden" name="decision" value="accept" />
                  <input type="hidden" name="requested" value={row.requested_starts_at} />
                  <button className="button secondary">Accept new time</button>
                </form>
                <form action={decideReschedule}>
                  <input type="hidden" name="booking" value={row.id} />
                  <input type="hidden" name="decision" value="decline" />
                  <input type="hidden" name="requested" value={row.requested_starts_at} />
                  <button className="button secondary">Decline</button>
                </form>
              </>}
              {row.status === 'pending' && <form action={updateBooking}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary" name="operation" value="confirm">Confirm</button>
              </form>}
              {row.status === 'confirmed' && !row.calendar_event_id && <form action={createBookingCalendarEvent}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary">Create calendar event</button>
              </form>}
              <form action={updateBooking}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary" name="operation" value="cancel">Cancel</button>
              </form>
            </div>}
          </li>)}
        </ul>
      </div> : <p className="empty">No bookings yet. The public page is at <Link className="text-link" href="/book">/book</Link>.</p>}
    </section>
  </Shell>;
}
