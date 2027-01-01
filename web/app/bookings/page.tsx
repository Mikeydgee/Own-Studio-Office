import { requireMember } from '../../lib/access';
import {
  calendarRepairAllNotice, calendarRepairNotice, formatBookingDate, rescheduleDecisionNotice
} from '../../lib/booking';
import { outboundConfigured } from '../../lib/config';
import {
  bookingCancellationPreview, bookingConfirmationPreview, bookingReschedulePreview,
  buildBookingDiary, parseBookingMailEvent, parseBookingRescheduleTask,
  type BookingDiaryRow, type BookingMailRecord, type BookingPreviews
} from '../../lib/booking-diary';
import { bookingPreviewManageUrl, requestOrigin } from '../../lib/booking-server';
import { formatClosureDay } from '../../lib/booking-closures';
import { featureVisible } from '../../lib/rollout/flags';
import { systemClient } from '../../lib/supabase';
import { SectionTabs } from '../daybook/SectionTabs';
import { Shell } from '../shell';
import { approveBrief, captureConsultation, removeBookingClosure, setBookingClosure } from './actions';
import { BookingsView, type BookingDialogPanel } from './view';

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

const alertNotices = new Set([
  'confirmed-no-calendar', 'cancelled-calendar', 'calendar-setup', 'calendar-failed',
  'reschedule-stale', 'reschedule-conflict', 'reschedule-invalid-slot', 'reschedule-expired',
  'reschedule-cancelled', 'reschedule-failed', 'calendar-sync-cancelled', 'calendar-sync-invalid',
  'calendar-sync-stale', 'calendar-sync-failed', 'calendar-sync-record-failed',
  'booking-email-setup', 'booking-email-failed', 'booking-email-pending',
  'closure-invalid', 'closure-failed',
  'consultation-failed', 'brief-failed', 'feature-off',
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

type BookingDbRow = BookingDiaryRow;

interface OutboxRow {
  task_id: string;
  status: string;
  failure_reason: string | null;
  delivery_status: string | null;
  delivery_event_at: string | null;
  sent_at: string | null;
}

interface TaskRow {
  id: string;
  source_event: string;
  status: string;
}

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

function countParam(value?: string) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : 0;
}

const bookingColumns = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,task_id,requested_starts_at,reschedule_status,reschedule_request_id,cancelled_via,calendar_cleanup_status,calendar_move_status,calendar_sync_reason,calendar_sync_at,calendar_move_at,calendar_sync_attempt_at' as const;

const dialogPanels: readonly BookingDialogPanel[] = ['details', 'confirm', 'cancel', 'accept', 'decline', 'repair'];

export default async function BookingsPage({ searchParams }: {
  searchParams: Promise<{
    notice?: string; calendar?: string; email?: string; result?: string;
    synced?: string; not_connected?: string; failed?: string;
    booking?: string; panel?: string;
  }>;
}) {
  const member = await requireMember();
  const { db: memberDb, owner, uid, aal } = member;
  const actor = { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal: aal ?? null };
  const f11 = featureVisible('F11', actor);
  const params = await searchParams;
  const {
    notice, calendar, email, result, synced, not_connected: notConnected, failed, booking, panel
  } = params;
  const outcome = outcomeNotice(notice, calendar, email)
    ?? (notice === 'calendar-repaired' ? calendarRepairNotice(result) : null)
    ?? (notice === 'calendar-synced-all'
      ? calendarRepairAllNotice({ synced: countParam(synced), not_connected: countParam(notConnected), failed: countParam(failed) })
      : null)
    ?? (notice === 'calendar-sync-none' ? { text: 'No calendar repairs were available to run.', tone: 'status' as const } : null);
  const noticeView = outcome ?? (notice && Object.hasOwn(notices, notice)
    ? { text: notices[notice], tone: alertNotices.has(notice) ? 'alert' as const : 'status' as const }
    : null);

  const db = systemClient();
  const [bookingsResult, tasksResult, consultationsResult, briefsResult, closuresResult] = await Promise.all([
    db.from('studio_bookings').select(bookingColumns).order('starts_at', { ascending: true }).limit(100),
    db.from('studio_tasks').select('id,source_event,status').like('source_event', 'booking-%')
      .order('created_at', { ascending: false }).limit(500),
    memberDb.from('studio_consultation').select('*').order('created_at', { ascending: false }).limit(20),
    memberDb.from('studio_brief_revision').select('*').order('created_at', { ascending: false }).limit(20),
    db.from('studio_booking_closures').select('closed_on,note').order('closed_on', { ascending: true }).limit(200)
  ]);
  const unavailable = Boolean(bookingsResult.error);
  const rows = (bookingsResult.data ?? []) as unknown as BookingDbRow[];
  const tasks = (tasksResult.data ?? []) as TaskRow[];
  const consultations = (consultationsResult.data ?? []) as Record<string, unknown>[];
  const briefs = (briefsResult.data ?? []) as Record<string, unknown>[];
  const closures = (closuresResult.data ?? []) as { closed_on: string; note: string | null }[];
  const receiptResult = owner && rows.length ? await db.rpc('studio_booking_mail_receipts', {
    p_bookings: rows.map((row) => row.id)
  }) : null;
  const receiptsUnavailable = Boolean(receiptResult?.error);
  const receipts = (receiptResult?.data ?? []) as MailReceipt[];

  let mailUnavailable = Boolean(tasksResult.error);
  let mail: BookingMailRecord[] = [];
  if (!tasksResult.error && tasks.length) {
    const { data: outbox, error: outboxError } = await db.from('studio_outbox')
      .select('task_id,status,failure_reason,delivery_status,delivery_event_at,sent_at')
      .in('task_id', tasks.map((task) => task.id));
    if (outboxError) {
      mailUnavailable = true;
    } else {
      const outboxByTask = new Map(((outbox ?? []) as OutboxRow[]).map((row) => [row.task_id, row]));
      mail = tasks.flatMap((task) => {
        if (!parseBookingMailEvent(task.source_event)) return [];
        const box = outboxByTask.get(task.id);
        return [{
          source_event: task.source_event, task_id: task.id,
          outbox_status: box?.status ?? null, failure_reason: box?.failure_reason ?? null,
          delivery_status: box?.delivery_status ?? null, delivery_event_at: box?.delivery_event_at ?? null,
          sent_at: box?.sent_at ?? null
        }];
      });
    }
  }

  const rescheduleTasks: Record<string, string> = {};
  for (const task of tasks) {
    const bookingId = parseBookingRescheduleTask(task.source_event);
    if (bookingId && task.status === 'review') rescheduleTasks[bookingId] = task.id;
  }

  const emailReady = outboundConfigured();
  const now = Date.now();
  const diary = buildBookingDiary(rows, mail, { now, emailReady, mailUnavailable, rescheduleTasks, owner });

  // Exact email previews are prepared for the owner only. A fresh manage token
  // is generated for the preview without touching the database; the approved
  // action stores its hash and queues the exact link that was previewed.
  const previews: Record<string, BookingPreviews> = {};
  if (owner) {
    const origin = await requestOrigin();
    for (const row of rows) {
      const rescheduleRequested = row.status !== 'cancelled' && row.reschedule_status === 'requested'
        && Boolean(row.requested_starts_at);
      const previewLink = (row.status === 'pending' || rescheduleRequested) && origin
        ? bookingPreviewManageUrl(origin)
        : null;
      const manageUrl = previewLink?.url ?? null;
      const preview: BookingPreviews = {};
      if (previewLink) preview.manage_token = previewLink.token;
      if (row.status !== 'cancelled') preview.cancel = bookingCancellationPreview(row);
      if (row.status === 'pending') preview.confirm = bookingConfirmationPreview(row, manageUrl);
      if (rescheduleRequested && row.requested_starts_at) {
        preview.accept = bookingReschedulePreview(row, 'accepted', row.requested_starts_at, manageUrl);
        preview.decline = bookingReschedulePreview(row, 'declined', row.requested_starts_at, manageUrl);
      }
      previews[row.id] = preview;
    }
  }

  const openBooking = booking && rows.some((row) => row.id === booking) ? booking : null;
  const requestedPanel = panel && (dialogPanels as readonly string[]).includes(panel)
    ? panel as BookingDialogPanel : null;
  const openPanel: BookingDialogPanel | null = openBooking
    ? (requestedPanel === 'confirm' || requestedPanel === 'cancel' || requestedPanel === 'accept'
      || requestedPanel === 'decline' || requestedPanel === 'repair' ? requestedPanel : 'details')
    : panel === 'sync-all' && diary.syncPanel.needsSync > 0 ? 'sync-all' : null;

  return <Shell active="bookings" owner={owner}>
    <SectionTabs section="clients" active="bookings" owner={owner} />
    <div id="booking-diary">
      <BookingsView
        groups={diary.groups} counts={diary.counts} syncPanel={diary.syncPanel} total={rows.length}
        mail={mail} previews={previews} owner={owner} emailReady={emailReady}
        receipts={receipts} receiptsUnavailable={receiptsUnavailable}
        unavailable={unavailable} mailUnavailable={mailUnavailable} notice={noticeView}
        openBooking={openBooking} openPanel={openPanel} />
    </div>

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
  </Shell>;
}
