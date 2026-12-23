import Link from 'next/link';
import { requireMember } from '../../lib/access';
import {
  BOOKING_KINDS, bookingCalendarSync, bookingExportOffer, calendarRepairAllNotice, calendarRepairNotice,
  formatBookingDate, isBookingKind, rescheduleDecisionNotice
} from '../../lib/booking';
import { bookingDiaryHref, bookingDiaryViews, readBookingDiary, type BookingDiaryRow, type BookingDiaryView } from '../../lib/booking-diary';
import { systemClient } from '../../lib/supabase';
import { bookingMailEvidence } from '../../lib/commercial';
import { featureVisible } from '../../lib/rollout/flags';
import { formatClosureDay } from '../../lib/booking-closures';
import { Shell } from '../shell';
import { ConfirmSubmit } from '../confirm-submit';
import {
  approveBrief, captureConsultation, decideReschedule, removeBookingClosure, repairAllBookingCalendarSync,
  repairBookingCalendarSync, retryBookingEmail, setBookingClosure, updateBooking
} from './actions';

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
  'calendar-sync-already': 'This booking is already in sync. No calendar change was needed.',
  'calendar-sync-busy': 'A calendar repair is already running for this booking. Refresh in a moment.',
  'calendar-sync-cancelled': 'That booking is cancelled. The repair did not create an event for it.',
  'calendar-sync-not-confirmed': 'Confirm the booking before creating a calendar event.',
  'calendar-sync-invalid': 'The booking state changed. Refresh and try again.',
  'calendar-sync-stale': 'The booking changed while the repair started. Refresh and try again.',
  'calendar-sync-failed': 'The calendar repair could not start. Try again.',
  'calendar-sync-record-failed': 'The calendar action ran, but the result could not be saved. Refresh and check Google Calendar.',
  denied: 'Only the studio owner can confirm, cancel or move bookings.',
  invalid: 'That booking cannot be changed.',
  missing: 'That booking was not found.',
  failed: 'The booking could not be updated. Try again.',
  'consultation-saved': 'Consultation notes saved as a reviewable brief draft. No unverified dimension became a survey value.',
  'consultation-failed': 'The consultation could not be saved. Check the notes, consent reference and audio permission.',
  'brief-approved': 'Brief revision approved. It can now be used for a proposal.',
  'brief-failed': 'The brief could not be approved.',
  'booking-email-queued': 'The booking email is queued. The worker will send it.',
  'booking-email-exists': 'A booking email is already queued for this booking. Check the email receipts.',
  'booking-email-setup': 'Email is not configured. Set up outbound email, then try again.',
  'booking-email-pending': 'Confirm or cancel the booking before sending an email.',
  'booking-email-failed': 'The booking email could not be queued. Try again.',
  'closure-saved': 'The closure date is saved. That day is no longer offered.',
  'closure-removed': 'The closure date was removed. The day is offered again.',
  'closure-invalid': 'Enter a valid closure date and a short note.',
  'closure-failed': 'The closure date could not be changed. Try again.',
  'feature-off': 'That feature is not enabled for this session.'
};

interface MailReceipt {
  booking_id: string;
  outbox_id: string;
  mail_kind: string;
  status: string;
  provider_accepted: boolean;
  sent_at: string | null;
  delivery_status: string | null;
  delivery_event_at: string | null;
  approved_at: string;
}

const mailKinds: Record<string, string> = {
  confirmed: 'Confirmation', cancelled: 'Cancellation',
  reschedule_accepted: 'Accepted reschedule', reschedule_declined: 'Declined reschedule'
};

const mailEvidenceLabels = {
  not_queued: 'No email queued', queued: 'Queued or sending', attention: 'Needs attention',
  accepted: 'Provider accepted, delivery unverified', delivered: 'Provider reported delivery',
  delayed: 'Provider reported a delay', bounced: 'Provider reported a bounce', complained: 'Provider reported a complaint'
};

const alertNotices = new Set([
  'confirmed-no-calendar', 'cancelled-calendar', 'calendar-setup', 'calendar-failed',
  'reschedule-stale', 'reschedule-conflict', 'reschedule-invalid-slot', 'reschedule-expired',
  'reschedule-cancelled', 'reschedule-failed', 'calendar-sync-cancelled', 'calendar-sync-invalid',
  'calendar-sync-stale', 'calendar-sync-failed', 'calendar-sync-record-failed',
  'booking-email-setup', 'booking-email-failed', 'booking-email-pending',
  'closure-invalid', 'closure-failed',
  'denied', 'invalid', 'missing', 'failed'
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
        : 'The confirmation email was not queued. Check the email setup, then use Retry confirmation email on this booking.'}`,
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
        : 'The cancellation email was not queued. Check the email setup, then use Retry cancellation email on this booking.'}`,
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

const statusTone = (status: BookingDiaryRow['status']) =>
  status === 'confirmed' ? 'done' : status === 'cancelled' ? 'failed' : 'attention';

function countParam(value?: string) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : 0;
}

export default async function BookingsPage({ searchParams }: {
  searchParams: Promise<{
    notice?: string; calendar?: string; email?: string; result?: string;
    synced?: string; not_connected?: string; failed?: string; view?: string; page?: string;
  }>;
}) {
  const member = await requireMember();
  const { db, owner, uid, aal } = member;
  const actor = { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal: aal ?? null };
  const f11 = featureVisible('F11', actor);
  const { notice, calendar, email, result, synced, not_connected: notConnected, failed, view, page } = await searchParams;
  const outcome = outcomeNotice(notice, calendar, email)
    ?? (notice === 'calendar-repaired' ? calendarRepairNotice(result) : null)
    ?? (notice === 'calendar-synced-all'
      ? calendarRepairAllNotice({ synced: countParam(synced), not_connected: countParam(notConnected), failed: countParam(failed) })
      : null)
    ?? (notice === 'calendar-sync-none' ? { text: 'No calendar repairs were available to run.', tone: 'status' as const } : null);
  const diary = await readBookingDiary(systemClient(), { view, page });
  const { rows, error, requestCount, repairCount } = diary;
  const closuresResult = await systemClient().from('studio_booking_closures')
    .select('closed_on,note').order('closed_on', { ascending: true }).limit(200);
  const closures = (closuresResult.data ?? []) as { closed_on: string; note: string | null }[];
  const [consultationsResult, briefsResult] = await Promise.all([
    db.from('studio_consultation').select('*').order('created_at', { ascending: false }).limit(20),
    db.from('studio_brief_revision').select('*').order('created_at', { ascending: false }).limit(20)
  ]);
  const consultations = (consultationsResult.data ?? []) as Record<string, unknown>[];
  const briefs = (briefsResult.data ?? []) as Record<string, unknown>[];
  const receiptResult = owner && rows.length ? await db.rpc('studio_booking_mail_receipts', {
    p_bookings: rows.map((row) => row.id)
  }) : null;
  const receiptsByBooking = new Map<string, MailReceipt[]>();
  for (const receipt of (receiptResult?.data ?? []) as MailReceipt[]) {
    const receipts = receiptsByBooking.get(receipt.booking_id) ?? [];
    receipts.push(receipt);
    receiptsByBooking.set(receipt.booking_id, receipts);
  }
  const emptyText = {
    requests: 'No bookings or reschedules are awaiting a decision.',
    upcoming: 'There are no upcoming confirmed bookings.',
    history: 'There are no past or cancelled bookings.',
    sync: 'No bookings are recorded as needing calendar repair.'
  }[diary.view];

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

    <section className="panel calendar-sync-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Calendar sync</p>
          <h2>{repairCount === null ? 'Calendar status unavailable' : repairCount > 0
            ? `${repairCount} booking${repairCount === 1 ? '' : 's'} need${repairCount === 1 ? 's' : ''} calendar repair`
            : 'No recorded calendar repairs needed'}</h2>
        </div>
        {owner && repairCount !== null && repairCount > 0 && <form action={repairAllBookingCalendarSync}>
          <button className="button">Sync next batch</button>
        </form>}
      </div>
      <p className="calendar-sync-summary">
        {repairCount === null ? 'The Desk could not check its saved sync status. Refresh to try again. '
          : 'Status is based on the last saved result, not a live Google Calendar check. '}
        A repair never sends a client email.
      </p>
    </section>

    <section className="panel" id="booking-closures" aria-labelledby="booking-closures-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Booking diary</p><h2 id="booking-closures-title">Studio closures</h2></div>
      </div>
      <p className="muted">Closed days are not offered on the booking page or the booking API. Bank holidays are always closed.</p>
      {closuresResult.error ? <p role="alert">Closure dates could not be loaded. Refresh to try again.</p>
        : closures.length ? <ul className="quote-document-list">{closures.map((row) => <li key={row.closed_on}>
          <div><strong>{formatClosureDay(row.closed_on)}</strong>{row.note && <small>{row.note}</small>}</div>
          {owner && <form action={removeBookingClosure}>
            <input type="hidden" name="date" value={row.closed_on} />
            <button className="button secondary">Reopen this day</button>
          </form>}
        </li>)}</ul> : <p className="muted">No studio closures are set.</p>}
      {owner && <details className="growth-edit"><summary>Close a day</summary>
        <form action={setBookingClosure} className="stack">
          <div className="form-grid">
            <label>Date<input name="date" type="date" required /></label>
            <label>Note (optional)<input name="note" maxLength={120} placeholder="Holiday" /></label>
          </div>
          <p className="muted">The day is blocked in the booking page, validation and API.</p>
          <button className="button secondary">Close this day</button>
        </form>
      </details>}
    </section>

    <section className="panel" id="consultations" aria-labelledby="consultations-title">
      <div className="panel-heading"><div><p className="eyebrow">F11 · Consultation capture</p><h2 id="consultations-title">Structured brief</h2></div></div>
      {!f11 ? <p className="muted">F11 consultation capture is not enabled for this session.</p> : <>
        <p className="muted">Notes are always available. Audio needs recorded permission, purpose, retention, participant consent and an approved provider; otherwise the notes-only capture is kept. Unverified dimensions stay unverified until a confirmed survey.</p>
        {consultations.length > 0 ? <ul className="quote-document-list">{consultations.map((row) => <li key={String(row.id)}>
          <div><strong>Consultation {String(row.id).slice(0, 8)} · {String(row.state)}</strong>
            <small>Consent {String(row.consent_ref ?? '—')} · source {String(row.source_hash ?? '').slice(0, 12)}</small></div>
          <span className="status" data-status={row.state === 'approved' ? 'done' : row.state === 'failed' ? 'failed' : 'attention'}>{String(row.state)}</span>
        </li>)}</ul> : <p className="muted">No consultations captured yet.</p>}
        {briefs.length > 0 && <details><summary>Brief revisions and gaps</summary><ul className="project-activity">{briefs.map((row) => <li key={String(row.id)}>
          Brief v{String(row.version)} · {row.approved_by ? 'approved' : 'draft'} · {Array.isArray(row.gaps) ? row.gaps.length : 0} gap(s)
          {owner && !row.approved_by && <form action={approveBrief} style={{ display: 'inline' }}>
            <input type="hidden" name="brief" value={String(row.id)} />
            <input type="hidden" name="consultation" value={String(row.consultation_id)} />
            <button className="button secondary">Approve brief</button>
          </form>}
        </li>)}</ul></details>}
        <details className="growth-edit"><summary>Capture consultation notes</summary>
          <form action={captureConsultation} className="stack">
            <div className="form-grid">
              <label>Booking<select name="booking" defaultValue=""><option value="">No booking linked</option>{rows.map((row) => <option key={row.id} value={row.id}>{row.name} · {formatBookingDate(row.starts_at)}</option>)}</select></label>
              <label>Consent reference<input name="consent_ref" required maxLength={160} placeholder="Signed consent or email reference" /></label>
            </div>
            <label>Meeting notes<textarea name="notes" rows={5} maxLength={20000} required placeholder="Kitchen: client wants dark green cabinets, excludes brass handles. Budget £12,000. Survey needed." /></label>
            <div className="form-grid">
              <label>Survey room<input name="survey_room" maxLength={80} placeholder="Kitchen" /></label>
              <label>Verified dimensions<input name="survey_dimensions" maxLength={120} placeholder="3.2m x 4.1m" /></label>
            </div>
            <label className="checkbox"><input type="checkbox" name="survey_confirmed" value="yes" /> Confirmed survey evidence for that room</label>
            <label className="checkbox"><input type="checkbox" name="permission_recorded" value="yes" /> Audio recording permission recorded</label>
            <label className="checkbox"><input type="checkbox" name="participants_consented" value="yes" /> All participants consented</label>
            <label className="checkbox"><input type="checkbox" name="provider_approved" value="yes" /> Approved transcription provider</label>
            <div className="form-grid">
              <label>Retention days<input name="retention_days" type="number" min="1" max="3650" defaultValue="7" /></label>
              <label>Audio transcript (optional)<textarea name="transcript" rows={2} maxLength={20000} placeholder="Only used when audio permission is complete" /></label>
            </div>
            <p className="muted">Raw audio is not passed to the text model. A failed transcript is never treated as an empty meeting.</p>
            <button className="button secondary">Save consultation brief</button>
          </form>
        </details>
      </>}
    </section>

    <section className="panel" id="booking-diary">
      <div className="panel-heading">
        <div><p className="eyebrow">Diary</p><h2>{bookingDiaryViews[diary.view]}</h2></div>
        {diary.total !== null && <span className="status">{diary.total} {diary.total === 1 ? 'booking' : 'bookings'}</span>}
      </div>
      <nav className="project-buttons" aria-label="Booking diary views">
        {(Object.entries(bookingDiaryViews) as [BookingDiaryView, string][]).map(([value, label]) => (
          <Link key={value} prefetch={false} href={bookingDiaryHref(value)} aria-current={diary.view === value ? 'page' : undefined}
            className={diary.view === value ? 'button' : 'button secondary'}>
            {label}{value === 'requests' && requestCount !== null ? ` (${requestCount})` : ''}
          </Link>
        ))}
      </nav>
      {!error && (rows.length ? <div className="project-card-body">
        <ul className="project-activity">
          {rows.map((row) => {
            const sync = bookingCalendarSync(row);
            const kindLabel = isBookingKind(row.kind) ? BOOKING_KINDS[row.kind] : 'Visit';
            const mailKind = row.status === 'confirmed' ? 'confirmed' : row.status === 'cancelled' ? 'cancelled' : null;
            const hasMail = mailKind
              ? (receiptsByBooking.get(row.id) ?? []).some((receipt) => receipt.mail_kind === mailKind)
              : true;
            const calendarExport = bookingExportOffer({
              id: row.id, status: row.status, starts_at: row.starts_at, kind: row.kind
            });
            return <li key={row.id}>
            <time dateTime={row.starts_at}>{formatBookingDate(row.starts_at)}</time>
            <p><strong>{row.name}</strong> · {kindLabel}
              {' '}<span className="status" data-status={statusTone(row.status)}>{row.status === 'pending' ? 'To confirm' : row.status === 'confirmed' ? 'Confirmed' : 'Cancelled'}</span></p>
            <p className="muted">{row.email}{row.phone ? ` · ${row.phone}` : ''}</p>
            {row.notes && <p className="prose">{row.notes}</p>}
            {owner && (receiptResult?.error ? <p role="status">Email receipt could not be checked.</p>
              : <details><summary>Booking email receipts</summary>
                {(receiptsByBooking.get(row.id) ?? []).length === 0
                  ? <p>No booking email found for this entry.</p>
                  : <ul>{(receiptsByBooking.get(row.id) ?? []).map((receipt) => {
                    const evidence = bookingMailEvidence({ ...receipt, provider_id: receipt.provider_accepted ? 'recorded' : null });
                    const at = evidence === 'accepted' ? receipt.sent_at : receipt.delivery_event_at;
                    return <li key={receipt.outbox_id}>
                      {mailKinds[receipt.mail_kind] ?? 'Booking email'} · {mailEvidenceLabels[evidence]}
                      {at && <> · <time dateTime={at}>{formatBookingDate(at)}</time></>}
                    </li>;
                  })}</ul>}
              </details>)}
            {row.reschedule_status === 'requested' && row.requested_starts_at && <p className="notice" role="status">
              Reschedule requested: {formatBookingDate(row.requested_starts_at)}. The client is waiting for the studio.
            </p>}
            {row.reschedule_status === 'accepted' && <p className="notice" role="status">
              Reschedule accepted. The booking is at {formatBookingDate(row.starts_at)}.
            </p>}
            {row.reschedule_status === 'declined' && <p className="notice" role="alert">
              Reschedule declined. The booking stays at {formatBookingDate(row.starts_at)}.
            </p>}
            <div className="booking-calendar-sync" data-state={sync.state}>
              <span className="status" data-status={sync.state === 'healthy' ? 'done' : sync.state === 'not_needed' ? 'attention' : 'failed'}>
                {sync.label}
              </span>
              <span className="calendar-sync-detail">{sync.detail}</span>
              {sync.at && <span className="calendar-sync-at">Last attempt {formatBookingDate(sync.at)}</span>}
            </div>
            {calendarExport.available && calendarExport.links
              ? <div className="booking-calendar-export">
                <p className="eyebrow">Add to calendar</p>
                <div className="booking-export-links">
                  <a className="text-link" href={calendarExport.links.ics_path} download={calendarExport.links.ics_filename}>Download .ics</a>
                  <a className="text-link" href={calendarExport.links.google_url} target="_blank" rel="noreferrer">Google Calendar</a>
                  <a className="text-link" href={calendarExport.links.outlook_url} target="_blank" rel="noreferrer">Outlook</a>
                </div>
              </div>
              : <p className="booking-export-unavailable">{calendarExport.reason}</p>}
            {(row.cancelled_via === 'client' || row.task_id) && <p className="muted">
              {row.cancelled_via === 'client' && 'Cancelled by the client'}
              {row.cancelled_via === 'client' && row.task_id && ' · '}
              {row.task_id && <Link className="text-link" href={`/?task=${row.task_id}#review`}>Open the studio task</Link>}
            </p>}
            {owner && <div className="project-buttons">
              {sync.action && <form action={repairBookingCalendarSync}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary">
                  {sync.action === 'create' ? 'Create calendar event' : sync.action === 'remove' ? 'Remove calendar event' : 'Repair calendar event'}
                </button>
              </form>}
              {row.status !== 'cancelled' && <>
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
                <form action={updateBooking}>
                  <input type="hidden" name="booking" value={row.id} />
                  <ConfirmSubmit
                    label="Cancel"
                    question={`Cancel ${row.name}'s ${kindLabel.toLowerCase()} on ${formatBookingDate(row.starts_at)}? The client will be told.`}
                    confirmLabel="Yes, cancel booking"
                    keepLabel="Keep booking"
                    submitName="operation"
                    submitValue="cancel"
                  />
                </form>
              </>}
              {mailKind && !hasMail && receiptResult && !receiptResult.error && <form action={retryBookingEmail}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary">
                  {row.status === 'confirmed' ? 'Retry confirmation email' : 'Retry cancellation email'}
                </button>
              </form>}
            </div>}
          </li>;
          })}
        </ul>
      </div> : <p className="empty">{diary.page > 1 ? 'There are no bookings on this page.' : emptyText}</p>)}
      {(diary.page > 1 || diary.hasNext) && <nav className="project-buttons" aria-label="Booking pages">
        {diary.page > 1 && <Link prefetch={false} className="button secondary" href={bookingDiaryHref(diary.view, diary.page - 1)}>Previous page</Link>}
        <span className="muted">Page {diary.page}</span>
        {diary.hasNext && <Link prefetch={false} className="button secondary" href={bookingDiaryHref(diary.view, diary.page + 1)}>Next page</Link>}
      </nav>}
    </section>
  </Shell>;
}
