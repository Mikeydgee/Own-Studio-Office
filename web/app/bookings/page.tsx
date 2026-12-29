import { requireMember } from '../../lib/access';
import {
  calendarRepairAllNotice, calendarRepairNotice, rescheduleDecisionNotice
} from '../../lib/booking';
import { outboundConfigured } from '../../lib/config';
import {
  bookingCancellationPreview, bookingConfirmationPreview, bookingReschedulePreview,
  buildBookingDiary, parseBookingMailEvent, parseBookingRescheduleTask,
  type BookingDiaryRow, type BookingMailRecord, type BookingPreviews
} from '../../lib/booking-diary';
import { bookingManageUrl, requestOrigin } from '../../lib/booking-server';
import { systemClient } from '../../lib/supabase';
import { Shell } from '../shell';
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
  failed: 'The booking could not be updated. Try again.'
};

const alertNotices = new Set([
  'confirmed-no-calendar', 'cancelled-calendar', 'calendar-setup', 'calendar-failed',
  'reschedule-stale', 'reschedule-conflict', 'reschedule-invalid-slot', 'reschedule-expired',
  'reschedule-cancelled', 'reschedule-failed', 'calendar-sync-cancelled', 'calendar-sync-invalid',
  'calendar-sync-stale', 'calendar-sync-failed', 'calendar-sync-record-failed',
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

interface BookingDbRow extends BookingDiaryRow {
  manage_token: string | null;
  manage_token_expires_at: string | null;
}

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

function countParam(value?: string) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : 0;
}

const bookingColumns = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,task_id,requested_starts_at,reschedule_status,reschedule_request_id,cancelled_via,calendar_cleanup_status,calendar_move_status,calendar_sync_reason,calendar_sync_at,calendar_move_at,calendar_sync_attempt_at,manage_token,manage_token_expires_at' as const;

const dialogPanels: readonly BookingDialogPanel[] = ['details', 'confirm', 'cancel', 'accept', 'decline', 'repair'];

export default async function BookingsPage({ searchParams }: {
  searchParams: Promise<{
    notice?: string; calendar?: string; email?: string; result?: string;
    synced?: string; not_connected?: string; failed?: string;
    booking?: string; panel?: string;
  }>;
}) {
  const { owner } = await requireMember();
  const params = await searchParams;
  const {
    notice, calendar, email, result, synced, not_connected: notConnected, failed, booking, panel
  } = params;
  const outcome = outcomeNotice(notice, calendar, email)
    ?? (notice === 'calendar-repaired' ? calendarRepairNotice(result) : null)
    ?? (notice === 'calendar-synced-all'
      ? calendarRepairAllNotice({ synced: countParam(synced), not_connected: countParam(notConnected), failed: countParam(failed) })
      : null)
    ?? (notice === 'calendar-sync-none' ? { text: 'All bookings are already in sync.', tone: 'status' as const } : null);
  const noticeView = outcome ?? (notice && Object.hasOwn(notices, notice)
    ? { text: notices[notice], tone: alertNotices.has(notice) ? 'alert' as const : 'status' as const }
    : null);

  const db = systemClient();
  const [bookingsResult, tasksResult] = await Promise.all([
    db.from('studio_bookings').select(bookingColumns).order('starts_at', { ascending: true }).limit(100),
    db.from('studio_tasks').select('id,source_event,status').like('source_event', 'booking-%')
      .order('created_at', { ascending: false }).limit(500)
  ]);
  const unavailable = Boolean(bookingsResult.error);
  const rows = (bookingsResult.data ?? []) as unknown as BookingDbRow[];
  const tasks = (tasksResult.data ?? []) as TaskRow[];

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

  // Exact email previews are prepared for the owner only. The manage token is
  // generated here for bookings that can queue an email next, so the preview
  // matches the message the action will queue.
  const previews: Record<string, BookingPreviews> = {};
  if (owner) {
    const origin = await requestOrigin();
    for (const row of rows) {
      const rescheduleRequested = row.status !== 'cancelled' && row.reschedule_status === 'requested'
        && Boolean(row.requested_starts_at);
      const manageUrl = (row.status === 'pending' || rescheduleRequested) && origin
        ? await bookingManageUrl(row, origin)
        : null;
      const preview: BookingPreviews = {};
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
    <BookingsView
      groups={diary.groups} counts={diary.counts} syncPanel={diary.syncPanel} total={rows.length}
      mail={mail} previews={previews} owner={owner} emailReady={emailReady}
      unavailable={unavailable} mailUnavailable={mailUnavailable} notice={noticeView}
      openBooking={openBooking} openPanel={openPanel} />
  </Shell>;
}
