import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BOOKING_KINDS, bookingCalendarSync, bookingEmailBody, bookingEmailSubject,
  bookingExportOffer, bookingRescheduleEmailBody, bookingRescheduleEmailSubject,
  formatBookingDate, isBookingKind,
  type BookingEmailKind, type BookingExportOffer, type BookingRescheduleDecision,
  type CalendarSyncView
} from './booking.ts';

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled';

export const bookingDiaryViews = {
  requests: 'Requests',
  upcoming: 'Upcoming',
  history: 'Past and cancelled',
  sync: 'Calendar repairs'
} as const;
export type BookingDiaryView = keyof typeof bookingDiaryViews;
export const bookingDiaryPageSize = 25;

/** The fields the studio diary needs from one booking row. */
export interface BookingDiaryRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
  status: BookingStatus;
  calendar_event_id: string | null;
  task_id: string | null;
  requested_starts_at: string | null;
  reschedule_status: string | null;
  reschedule_request_id?: string | null;
  cancelled_via: string | null;
  calendar_cleanup_status: string | null;
  calendar_move_status: string | null;
  calendar_sync_reason: string | null;
  calendar_sync_at: string | null;
  calendar_move_at: string | null;
  calendar_sync_attempt_at: string | null;
}

export type BookingMailKind = 'confirmed' | 'cancelled' | 'reschedule-accepted' | 'reschedule-declined';
export type BookingTargetKind = BookingMailKind | 'reschedule-requested';

export interface BookingMailRecord {
  source_event: string;
  task_id: string;
  outbox_status: string | null;
  failure_reason: string | null;
  delivery_status: string | null;
  delivery_event_at: string | null;
  sent_at: string | null;
}

export type StatusTone = 'done' | 'running' | 'attention' | 'failed';

export interface BookingMailView {
  kind: BookingTargetKind;
  name: string;
  label: string;
  detail: string;
  tone: StatusTone;
  /** true when a queue row is recorded, false when none exists, null when the state could not be read. */
  queued: boolean | null;
  missing: boolean;
  needsAction: boolean;
  recipient: string;
  sourceEvent: string | null;
  taskId: string | null;
  failureReason: string | null;
}

export interface BookingMailInput {
  row: BookingDiaryRow;
  mail: BookingMailRecord[];
  emailReady: boolean;
  mailUnavailable?: boolean;
}

const mailNames: Record<BookingTargetKind, string> = {
  confirmed: 'Confirmation email',
  cancelled: 'Cancellation email',
  'reschedule-accepted': 'Reschedule update email',
  'reschedule-declined': 'Reschedule reply email',
  'reschedule-requested': 'Reschedule decision email'
};

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const directMailPattern = new RegExp(`^booking-mail:(${uuid}):(confirmed|cancelled)$`, 'i');
const rescheduleMailPattern = new RegExp(`^booking-reschedule-(accepted|declined):(${uuid}):(${uuid})$`, 'i');
const rescheduleTaskPattern = new RegExp(`^booking-reschedule:(${uuid})$`, 'i');

/** Read a booking mail task key. Other studio task keys return null. */
export function parseBookingMailEvent(sourceEvent: string): {
  bookingId: string; kind: BookingMailKind; requestId: string | null;
} | null {
  const direct = directMailPattern.exec(sourceEvent);
  if (direct) {
    return { bookingId: direct[1].toLowerCase(), kind: direct[2].toLowerCase() as BookingMailKind, requestId: null };
  }
  const reschedule = rescheduleMailPattern.exec(sourceEvent);
  if (reschedule) {
    return {
      bookingId: reschedule[2].toLowerCase(),
      kind: `reschedule-${reschedule[1].toLowerCase()}` as BookingMailKind,
      requestId: reschedule[3].toLowerCase()
    };
  }
  return null;
}

/** Read the reschedule-request task key created by studio_booking_request_reschedule. */
export function parseBookingRescheduleTask(sourceEvent: string): string | null {
  return rescheduleTaskPattern.exec(sourceEvent)?.[1].toLowerCase() ?? null;
}

function shortReason(value: string | null) {
  const reason = value?.replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  return reason || null;
}

interface RecordView {
  label: string;
  detail: string;
  tone: StatusTone;
  missing: boolean;
  needsAction: boolean;
}

function classifyRecord(record: BookingMailRecord, kind: BookingMailKind, recipient: string): RecordView {
  const name = mailNames[kind];
  if (!record.outbox_status) {
    return {
      label: `${name} not queued`,
      detail: 'An email task exists, but no queue row was found. Open the email task on Today to check it.',
      tone: 'attention', missing: true, needsAction: true
    };
  }
  if (record.outbox_status === 'queued') {
    return {
      label: `${name} queued`,
      detail: `Queued for ${recipient}. The worker sends it with the next batch.`,
      tone: 'running', missing: false, needsAction: false
    };
  }
  if (record.outbox_status === 'sending') {
    return {
      label: `${name} sending`,
      detail: `Sending to ${recipient} now.`,
      tone: 'running', missing: false, needsAction: false
    };
  }
  if (record.outbox_status === 'sent') {
    if (record.delivery_status === 'delivered') {
      return {
        label: `${name} delivered`,
        detail: `Sent to ${recipient}. The provider reports it was delivered.`,
        tone: 'done', missing: false, needsAction: false
      };
    }
    if (record.delivery_status === 'bounced') {
      return {
        label: `${name} bounced`,
        detail: `The provider reports a bounce for ${recipient}. Check the address before sending again.`,
        tone: 'failed', missing: false, needsAction: true
      };
    }
    if (record.delivery_status === 'complained') {
      return {
        label: `${name} marked as spam`,
        detail: 'The recipient marked the email as spam. Check the address before sending again.',
        tone: 'failed', missing: false, needsAction: true
      };
    }
    if (record.delivery_status === 'delayed') {
      return {
        label: `${name} delivery delayed`,
        detail: `Sent to ${recipient}. The provider reports a delivery delay.`,
        tone: 'attention', missing: false, needsAction: false
      };
    }
    return {
      label: `${name} sent`,
      detail: `Sent to ${recipient}.`,
      tone: 'done', missing: false, needsAction: false
    };
  }
  if (record.outbox_status === 'attention') {
    const reason = shortReason(record.failure_reason);
    return {
      label: `${name} needs attention`,
      detail: reason
        ? `Not sent: ${reason}. Open the email task on Today to check or retry it.`
        : 'The email was not sent. Open the email task on Today to check or retry it.',
      tone: 'failed', missing: false, needsAction: true
    };
  }
  return {
    label: `${name} needs attention`,
    detail: 'The email has an unexpected queue state. Open the email task on Today to check it.',
    tone: 'attention', missing: false, needsAction: true
  };
}

/** Describe one recorded booking email for the email history list. */
export function bookingMailRecordView(record: BookingMailRecord, recipient: string): {
  sourceEvent: string; taskId: string; kind: BookingMailKind; name: string; requestId: string | null;
  label: string; detail: string; tone: StatusTone; missing: boolean; needsAction: boolean;
} | null {
  const parsed = parseBookingMailEvent(record.source_event);
  if (!parsed) return null;
  const view = classifyRecord(record, parsed.kind, recipient);
  return {
    sourceEvent: record.source_event, taskId: record.task_id, kind: parsed.kind,
    name: mailNames[parsed.kind], requestId: parsed.requestId, ...view
  };
}

interface MailTarget {
  kind: BookingTargetKind;
  key: string | null;
  prefix: string;
}

/** The email that matters most for a booking's current state. */
function primaryMailTarget(row: BookingDiaryRow): MailTarget {
  if (row.status === 'cancelled') {
    return { kind: 'cancelled', key: `booking-mail:${row.id}:cancelled`, prefix: `booking-mail:${row.id}:cancelled` };
  }
  if (row.status === 'pending') {
    return { kind: 'confirmed', key: `booking-mail:${row.id}:confirmed`, prefix: `booking-mail:${row.id}:confirmed` };
  }
  if (row.reschedule_status === 'requested') {
    return { kind: 'reschedule-requested', key: null, prefix: '' };
  }
  if (row.reschedule_status === 'accepted' || row.reschedule_status === 'declined') {
    const decision = row.reschedule_status === 'accepted' ? 'accepted' : 'declined';
    const prefix = `booking-reschedule-${decision}:${row.id}:`;
    const key = row.reschedule_request_id ? `${prefix}${row.reschedule_request_id}` : null;
    return { kind: `reschedule-${decision}`, key, prefix };
  }
  return { kind: 'confirmed', key: `booking-mail:${row.id}:confirmed`, prefix: `booking-mail:${row.id}:confirmed` };
}

/** The email outcome for one booking, kept separate from the calendar outcome. */
export function bookingMailState({ row, mail, emailReady, mailUnavailable = false }: BookingMailInput): BookingMailView {
  const target = primaryMailTarget(row);
  const name = mailNames[target.kind];
  const base = {
    kind: target.kind, name, recipient: row.email,
    sourceEvent: null as string | null, taskId: null as string | null, failureReason: null as string | null
  };

  if (mailUnavailable) {
    return {
      ...base, label: 'Email state unavailable',
      detail: 'Email outcomes could not be loaded. Refresh to try again.',
      tone: 'attention', queued: null, missing: false, needsAction: false
    };
  }

  const record = (target.key ? mail.find((item) => item.source_event === target.key) : undefined)
    ?? (target.prefix ? mail.find((item) => item.source_event.startsWith(target.prefix)) : undefined)
    ?? null;

  if (!record) {
    if (row.status === 'pending' || (row.status === 'confirmed' && row.reschedule_status === 'requested')) {
      const detail = !emailReady
        ? row.status === 'pending'
          ? 'Email is not configured. Confirming still changes the booking, but no client email will be queued.'
          : 'Email is not configured. Accepting or declining still changes the booking, but no client email will be queued.'
        : row.status === 'pending'
          ? 'Confirming the booking queues the confirmation email.'
          : 'Accepting or declining queues one client email.';
      return {
        ...base, label: emailReady ? `${name} not queued yet` : 'Email not configured',
        detail, tone: 'attention', queued: false, missing: true, needsAction: true
      };
    }
    const detail = !emailReady
      ? `Email is not configured, so the ${name.toLowerCase()} was not queued.`
      : `The ${name.toLowerCase()} was not queued. No queued email is on record for this booking.`;
    return {
      ...base, label: emailReady ? `${name} not queued` : 'Email not configured',
      detail, tone: 'attention', queued: false, missing: true, needsAction: false
    };
  }

  const withRecord = {
    ...base, sourceEvent: record.source_event, taskId: record.task_id,
    failureReason: record.failure_reason, queued: true
  };
  if (target.kind === 'reschedule-requested') {
    return {
      ...base, label: emailReady ? `${name} not queued yet` : 'Email not configured',
      detail: emailReady
        ? 'Accepting or declining queues one client email.'
        : 'Email is not configured. Accepting or declining still changes the booking, but no client email will be queued.',
      tone: 'attention', queued: false, missing: true, needsAction: true
    };
  }

  const classified = classifyRecord(record, target.kind, row.email);
  return {
    ...withRecord, ...classified,
    queued: record.outbox_status !== null
  };
}

export type BookingGroupKey = 'confirm' | 'reschedule' | 'calendar' | 'upcoming' | 'history';

export interface BookingGroupMeta {
  key: BookingGroupKey;
  title: string;
  description: string;
  empty: string;
}

export const bookingGroupMetas: BookingGroupMeta[] = [
  {
    key: 'confirm', title: 'Requests to confirm',
    description: 'New requests wait for the studio owner to confirm or cancel. Confirming queues the confirmation email.',
    empty: 'No new requests are waiting to be confirmed.'
  },
  {
    key: 'reschedule', title: 'Reschedules waiting for a decision',
    description: 'Clients asked for a new time. Accepting or declining queues one client email.',
    empty: 'No reschedules are waiting for a decision.'
  },
  {
    key: 'calendar', title: 'Calendar sync needs attention',
    description: 'The Google Calendar event does not match the booking. A repair never sends a client email.',
    empty: 'No calendar sync problems are waiting.'
  },
  {
    key: 'upcoming', title: 'Upcoming confirmed visits',
    description: 'Confirmed visits in time order, with the calendar and email outcome for each.',
    empty: 'No upcoming confirmed visits.'
  },
  {
    key: 'history', title: 'Cancelled and past visits',
    description: 'Reference only. No action is needed unless the calendar still needs cleanup.',
    empty: 'No cancelled or past visits yet.'
  }
];

export type BookingWaiter = 'owner' | 'email-setup' | 'calendar' | 'nobody';

export interface BookingDiaryItem {
  row: BookingDiaryRow;
  group: BookingGroupKey;
  sync: CalendarSyncView;
  mail: BookingMailView;
  exportOffer: BookingExportOffer;
  kindLabel: string;
  when: string;
  requestedWhen: string | null;
  nextStep: string;
  waiter: BookingWaiter;
  ownerAction: boolean;
  rescheduleTaskId: string | null;
  past: boolean;
}

export interface BookingDiaryGroup extends BookingGroupMeta {
  items: BookingDiaryItem[];
}

export interface BookingCounts {
  toConfirm: number;
  reschedules: number;
  calendarIssues: number;
  upcoming: number;
  history: number;
}

export interface BookingSyncIssue {
  id: string;
  name: string;
  action: 'create' | 'update' | 'remove' | null;
  label: string;
  detail: string;
  at: string | null;
}

export interface BookingSyncPanel {
  needsSync: number;
  notConnected: number;
  failed: number;
  healthy: number;
  pending: number;
  headline: string;
  whatNeedsFixing: string[];
  whatRepairWillDo: string;
  issues: BookingSyncIssue[];
}

export const repairWillDoText = 'A repair creates a missing calendar event, updates an event that no longer '
  + 'matches the booking, or removes an event left behind by a cancelled booking. It never sends a client email.';

const actionLabels = {
  create: 'Create calendar event',
  update: 'Repair calendar event',
  remove: 'Remove calendar event'
} as const;

export function repairActionLabel(action: 'create' | 'update' | 'remove' | null) {
  return action ? actionLabels[action] : 'Repair already running';
}

function issueLabel(action: 'create' | 'update' | 'remove' | null) {
  return action === 'create' ? 'Missing calendar event'
    : action === 'remove' ? 'Event left after cancellation'
      : action === 'update' ? 'Event out of date'
        : 'Repair already running';
}

/** Group a booking by what needs a person first. */
export function bookingGroupKey(row: BookingDiaryRow, sync: CalendarSyncView, now = Date.now()): BookingGroupKey {
  if (row.status === 'pending') return 'confirm';
  if (row.status !== 'cancelled' && row.reschedule_status === 'requested' && row.requested_starts_at) return 'reschedule';
  if (sync.needsRepair) return 'calendar';
  const start = Date.parse(row.starts_at);
  if (row.status === 'confirmed' && Number.isFinite(start) && start >= now) return 'upcoming';
  return 'history';
}

function nextStepFor(
  row: BookingDiaryRow, sync: CalendarSyncView, mail: BookingMailView,
  emailReady: boolean, owner: boolean, past: boolean
) {
  if (row.status === 'pending') {
    if (!owner) return 'Waits on the studio owner to confirm or cancel the request.';
    return emailReady
      ? 'Confirm or cancel. Confirming queues the confirmation email.'
      : 'Confirm or cancel. Email is not configured, so no client email will be queued.';
  }
  if (row.status !== 'cancelled' && row.reschedule_status === 'requested' && row.requested_starts_at) {
    if (!owner) return 'Waits on the studio owner to accept or decline the new time.';
    return emailReady
      ? 'Accept or decline the new time. The decision queues one client email.'
      : 'Accept or decline the new time. Email is not configured, so no client email will be queued.';
  }
  if (sync.needsRepair) {
    if (sync.action === null) return 'Calendar repair is already running. Refresh in a moment.';
    if (!owner) return 'Waits on the studio owner to repair the calendar event.';
    return sync.state === 'not_connected'
      ? 'Connect Google Calendar, then repair the event. A repair never emails the client.'
      : 'Repair the calendar event. A repair never emails the client.';
  }
  if (mail.tone === 'failed' && mail.taskId) {
    return owner
      ? 'Open the email task on Today to check or retry it.'
      : 'Waits on the studio owner to check the failed client email.';
  }
  if (mail.missing && !emailReady) {
    return owner
      ? 'Connect email in Integrations to queue client emails.'
      : 'Waits on the studio owner to connect email in Integrations.';
  }
  if (row.status === 'cancelled') return 'No action needed. This booking is cancelled.';
  if (past) return 'This visit has passed. No action needed.';
  if (mail.missing) return 'No action needed on the booking, but the client email is not queued.';
  if (mail.tone === 'attention' || mail.tone === 'failed') return 'No action needed on the booking. Check the client email outcome above.';
  if (mail.tone === 'running') return 'No action needed. The client email is queued and the worker will send it.';
  return 'No action needed. The booking is confirmed and the client email is handled.';
}

export function bookingWaiter(
  row: BookingDiaryRow, sync: CalendarSyncView, mail: BookingMailView, emailReady: boolean
): BookingWaiter {
  if (row.status === 'pending') return 'owner';
  if (row.status !== 'cancelled' && row.reschedule_status === 'requested' && row.requested_starts_at) return 'owner';
  if (sync.needsRepair) return sync.state === 'not_connected' ? 'calendar' : 'owner';
  if (mail.tone === 'failed' && mail.taskId) return 'owner';
  if (mail.missing && !emailReady) return 'email-setup';
  return 'nobody';
}

export interface BuildBookingDiaryOptions {
  now?: number;
  emailReady: boolean;
  mailUnavailable?: boolean;
  rescheduleTasks?: Record<string, string>;
  /** Staff see owner wording on steps that wait for the studio owner. */
  owner?: boolean;
}

export interface BookingDiary {
  groups: BookingDiaryGroup[];
  counts: BookingCounts;
  syncPanel: BookingSyncPanel;
}

/** Build the grouped studio diary from booking rows and email records. */
export function buildBookingDiary(
  rows: BookingDiaryRow[], mail: BookingMailRecord[], options: BuildBookingDiaryOptions
): BookingDiary {
  const { now = Date.now(), emailReady, mailUnavailable = false, rescheduleTasks = {} } = options;
  const items: BookingDiaryItem[] = rows.map((row) => {
    const sync = bookingCalendarSync(row, now);
    const mailView = bookingMailState({ row, mail, emailReady, mailUnavailable });
    const start = Date.parse(row.starts_at);
    const past = Number.isFinite(start) && start < now;
    const requestedWhen = row.requested_starts_at ? formatBookingDate(row.requested_starts_at) : null;
    return {
      row,
      group: bookingGroupKey(row, sync, now),
      sync,
      mail: mailView,
      exportOffer: bookingExportOffer({ id: row.id, status: row.status, starts_at: row.starts_at, kind: row.kind }),
      kindLabel: isBookingKind(row.kind) ? BOOKING_KINDS[row.kind] : 'Visit',
      when: formatBookingDate(row.starts_at),
      requestedWhen,
      nextStep: nextStepFor(row, sync, mailView, emailReady, options.owner ?? true, past),
      waiter: bookingWaiter(row, sync, mailView, emailReady),
      ownerAction: row.status !== 'cancelled' || sync.needsRepair,
      rescheduleTaskId: rescheduleTasks[row.id] ?? null,
      past
    };
  });
  const ordered = (group: BookingGroupKey) => items
    .filter((item) => item.group === group)
    .sort((a, b) => group === 'history'
      ? b.row.starts_at.localeCompare(a.row.starts_at) || a.row.id.localeCompare(b.row.id)
      : a.row.starts_at.localeCompare(b.row.starts_at) || a.row.id.localeCompare(b.row.id));
  const groups = bookingGroupMetas.map((meta) => ({ ...meta, items: ordered(meta.key) }));
  return {
    groups,
    counts: {
      toConfirm: groups[0].items.length,
      reschedules: groups[1].items.length,
      calendarIssues: groups[2].items.length,
      upcoming: groups[3].items.length,
      history: groups[4].items.length
    },
    syncPanel: bookingSyncPanel(rows, now)
  };
}

/** The calendar sync panel: what needs fixing, and what a repair will do. */
export function bookingSyncPanel(rows: BookingDiaryRow[], now = Date.now()): BookingSyncPanel {
  let notConnected = 0;
  let failed = 0;
  let healthy = 0;
  let pending = 0;
  const issues: BookingSyncIssue[] = [];
  for (const row of rows) {
    const view = bookingCalendarSync(row, now);
    if (view.needsRepair) {
      if (view.state === 'not_connected') notConnected += 1;
      else failed += 1;
      issues.push({
        id: row.id, name: row.name, action: view.action,
        label: issueLabel(view.action), detail: view.detail, at: view.at
      });
    } else if (view.state === 'healthy') {
      healthy += 1;
    } else if (view.state === 'not_needed') {
      pending += 1;
    }
  }
  const needsSync = issues.length;
  const plural = (count: number) => `${count} booking${count === 1 ? '' : 's'}`;
  const headline = needsSync > 0
    ? `${plural(needsSync)} ${needsSync === 1 ? 'needs' : 'need'} calendar sync`
    : rows.length ? 'All bookings in sync' : 'No bookings to sync';
  const whatNeedsFixing: string[] = [];
  if (needsSync === 0) {
    whatNeedsFixing.push('Nothing. Every booking that needs a calendar event has one, and no cancelled booking keeps a live event.');
  } else {
    if (notConnected > 0) {
      whatNeedsFixing.push(`${plural(notConnected)} cannot reach Google Calendar because it is not connected.`);
    }
    if (failed > 0) {
      whatNeedsFixing.push(`${plural(failed)} ${failed === 1 ? 'needs' : 'need'} a calendar event created, updated or removed.`);
    }
  }
  return {
    needsSync, notConnected, failed, healthy, pending, headline, whatNeedsFixing,
    whatRepairWillDo: needsSync > 0 ? repairWillDoText
      : 'Nothing needs a repair right now. A repair creates, updates or removes a Google Calendar event and never sends a client email.',
    issues
  };
}

export interface BookingEmailPreview {
  kind: BookingEmailKind | BookingRescheduleDecision;
  recipient: string;
  subject: string;
  body: string;
  ready: boolean;
  reason: string | null;
}

function invalidPreview(kind: BookingEmailKind | BookingRescheduleDecision, recipient: string): BookingEmailPreview {
  return {
    kind, recipient, subject: '', body: '', ready: false,
    reason: 'The booking type is not valid, so no client email can be queued.'
  };
}

/** The exact confirmation email the confirm action will queue. */
export function bookingConfirmationPreview(
  row: Pick<BookingDiaryRow, 'name' | 'email' | 'kind' | 'starts_at'>, manageUrl: string | null
): BookingEmailPreview {
  if (!isBookingKind(row.kind)) return invalidPreview('confirmed', row.email);
  return {
    kind: 'confirmed',
    recipient: row.email,
    subject: bookingEmailSubject({ kind: row.kind, status: 'confirmed' }),
    body: bookingEmailBody({
      name: row.name, kind: row.kind, starts_at: row.starts_at, status: 'confirmed', manage_url: manageUrl
    }),
    ready: Boolean(manageUrl),
    reason: manageUrl ? null : 'The secure manage link could not be created, so this email cannot be queued yet.'
  };
}

/** The exact cancellation email the cancel action will queue. */
export function bookingCancellationPreview(
  row: Pick<BookingDiaryRow, 'name' | 'email' | 'kind' | 'starts_at'>
): BookingEmailPreview {
  if (!isBookingKind(row.kind)) return invalidPreview('cancelled', row.email);
  return {
    kind: 'cancelled',
    recipient: row.email,
    subject: bookingEmailSubject({ kind: row.kind, status: 'cancelled' }),
    body: bookingEmailBody({ name: row.name, kind: row.kind, starts_at: row.starts_at, status: 'cancelled' }),
    ready: true,
    reason: null
  };
}

/** The exact reschedule decision email the accept or decline action will queue. */
export function bookingReschedulePreview(
  row: Pick<BookingDiaryRow, 'name' | 'email' | 'kind' | 'starts_at'>,
  decision: BookingRescheduleDecision,
  requestedStartsAt: string,
  manageUrl: string | null
): BookingEmailPreview {
  if (!isBookingKind(row.kind)) return invalidPreview(decision, row.email);
  return {
    kind: decision,
    recipient: row.email,
    subject: bookingRescheduleEmailSubject(row.kind, decision),
    body: bookingRescheduleEmailBody({
      name: row.name, kind: row.kind, decision,
      original_starts_at: row.starts_at, requested_starts_at: requestedStartsAt,
      manage_url: manageUrl ?? ''
    }),
    ready: Boolean(manageUrl),
    reason: manageUrl ? null : 'The secure manage link could not be created, so this email cannot be queued yet.'
  };
}

export interface BookingPreviews {
  confirm?: BookingEmailPreview;
  cancel?: BookingEmailPreview;
  accept?: BookingEmailPreview;
  decline?: BookingEmailPreview;
  /** Raw token for the previewed manage link; the approved action stores its hash. */
  manage_token?: string;
}

const columns = 'id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,task_id,requested_starts_at,reschedule_status,cancelled_via,calendar_cleanup_status,calendar_move_status,calendar_sync_reason,calendar_sync_at,calendar_move_at,calendar_sync_attempt_at';
const requests = 'status.eq.pending,and(status.eq.confirmed,reschedule_status.eq.requested)';
/** Keep this in step with studio_booking_calendar_sync_claim_all and bookingCalendarSync. */
const repairs = 'and(status.eq.confirmed,or(calendar_event_id.is.null,calendar_move_status.in.(failed,not_configured,pending))),and(status.eq.cancelled,calendar_event_id.not.is.null)';

export function bookingDiaryHref(view: BookingDiaryView, page = 1) {
  return `/bookings?view=${view}${page > 1 ? `&page=${page}` : ''}#booking-diary`;
}

/** Reads the selected page and independent counts; no diary total comes from a bounded list. */
export async function readBookingDiary(
  db: SupabaseClient, input: { view?: string; page?: string }, now = new Date()
) {
  const [requestTotal, repairTotal] = await Promise.all([
    db.from('studio_bookings').select('id', { count: 'exact', head: true }).or(requests),
    db.from('studio_bookings').select('id', { count: 'exact', head: true }).or(repairs)
  ]);
  const requestCount = requestTotal.error ? null : requestTotal.count;
  const repairCount = repairTotal.error ? null : repairTotal.count;
  const view = typeof input.view === 'string' && Object.hasOwn(bookingDiaryViews, input.view)
    ? input.view as BookingDiaryView : (requestCount ?? 0) > 0 ? 'requests' : 'upcoming';
  const page = typeof input.page === 'string' && /^[1-9]\d{0,5}$/.test(input.page) ? Number(input.page) : 1;
  const first = (page - 1) * bookingDiaryPageSize;
  const cutoff = now.toISOString();
  let query = db.from('studio_bookings').select(columns, { count: 'exact' });
  if (view === 'requests') query = query.or(requests);
  else if (view === 'sync') query = query.or(repairs);
  else if (view === 'history') query = query.or(`status.eq.cancelled,and(status.eq.confirmed,starts_at.lt.${cutoff})`);
  else query = query.eq('status', 'confirmed').gte('starts_at', cutoff);

  const ascending = view !== 'history';
  const { data, count, error } = await query.order('starts_at', { ascending }).order('id', { ascending })
    .range(first, first + bookingDiaryPageSize - 1);
  return {
    view, page, requestCount, repairCount, error,
    rows: (data ?? []) as BookingDiaryRow[],
    total: error ? null : count,
    hasNext: !error && count !== null && count > first + bookingDiaryPageSize
  };
}
