import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import {
  bookingCancellationPreview, bookingConfirmationPreview, bookingGroupKey, bookingMailRecordView,
  bookingMailState, bookingReschedulePreview, bookingSyncPanel, buildBookingDiary,
  parseBookingMailEvent, parseBookingRescheduleTask, repairActionLabel,
  bookingDiaryHref, bookingDiaryPageSize, readBookingDiary,
  type BookingDiaryRow, type BookingMailRecord
} from '../lib/booking-diary.ts';
import { bookingCalendarSync } from '../lib/booking.ts';

const NOW = Date.parse('2026-12-15T09:00:00.000Z');
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const baseRow: BookingDiaryRow = {
  id: id(1), name: 'Ada Sample', email: 'ada@example.com', phone: '01632 960123', kind: 'consultation',
  starts_at: '2026-12-18T10:00:00.000Z', notes: 'Bring samples.', status: 'confirmed',
  calendar_event_id: 'evt_1', task_id: '20000000-0000-4000-8000-000000000001',
  requested_starts_at: null, reschedule_status: null, reschedule_request_id: null,
  cancelled_via: null, calendar_cleanup_status: null, calendar_move_status: 'updated',
  calendar_sync_reason: null, calendar_sync_at: '2026-12-14T10:00:00.000Z', calendar_move_at: null,
  calendar_sync_attempt_at: null
};

const row = (overrides: Partial<BookingDiaryRow>): BookingDiaryRow => ({ ...baseRow, ...overrides });

const mailRecord = (overrides: Partial<BookingMailRecord> & { source_event: string }): BookingMailRecord => ({
  task_id: '30000000-0000-4000-8000-000000000001',
  outbox_status: 'queued', failure_reason: null, delivery_status: null, delivery_event_at: null,
  sent_at: null, ...overrides
});

const confirmedMailKey = (bookingId: string) => `booking-mail:${bookingId}:confirmed`;
const cancelledMailKey = (bookingId: string) => `booking-mail:${bookingId}:cancelled`;

test('booking mail keys parse only booking email and reschedule task keys', () => {
  assert.deepEqual(parseBookingMailEvent(confirmedMailKey(id(1))), {
    bookingId: id(1), kind: 'confirmed', requestId: null
  });
  assert.deepEqual(parseBookingMailEvent(cancelledMailKey(id(2))), {
    bookingId: id(2), kind: 'cancelled', requestId: null
  });
  assert.deepEqual(parseBookingMailEvent(`booking-reschedule-accepted:${id(3)}:${id(4)}`), {
    bookingId: id(3), kind: 'reschedule-accepted', requestId: id(4)
  });
  assert.deepEqual(parseBookingMailEvent(`booking-reschedule-declined:${id(5)}:${id(6)}`), {
    bookingId: id(5), kind: 'reschedule-declined', requestId: id(6)
  });
  assert.equal(parseBookingMailEvent(`booking-reschedule-accepted:${id(3)}`), null);
  assert.equal(parseBookingMailEvent(`booking-mail:${id(1)}:refund`), null);
  assert.equal(parseBookingMailEvent(`booking:${id(1)}`), null);
  assert.equal(parseBookingRescheduleTask(`booking-reschedule:${id(7)}`), id(7));
  assert.equal(parseBookingRescheduleTask(`booking-reschedule-accepted:${id(7)}:${id(8)}`), null);
});

test('pending and reschedule requests explain that the next decision queues the email', () => {
  const pending = row({ status: 'pending', calendar_event_id: null, calendar_move_status: null });
  const waiting = bookingMailState({ row: pending, mail: [], emailReady: true });
  assert.equal(waiting.label, 'Confirmation email not queued yet');
  assert.equal(waiting.tone, 'attention');
  assert.equal(waiting.missing, true);
  assert.equal(waiting.needsAction, true);
  assert.equal(waiting.queued, false);
  assert.match(waiting.detail, /Confirming the booking queues the confirmation email/);

  const noEmail = bookingMailState({ row: pending, mail: [], emailReady: false });
  assert.equal(noEmail.label, 'Email not configured');
  assert.match(noEmail.detail, /Confirming still changes the booking, but no client email will be queued/);

  const requested = row({
    requested_starts_at: '2026-12-21T14:00:00.000Z', reschedule_status: 'requested', reschedule_request_id: id(9)
  });
  const decision = bookingMailState({ row: requested, mail: [], emailReady: true });
  assert.equal(decision.kind, 'reschedule-requested');
  assert.equal(decision.label, 'Reschedule decision email not queued yet');
  assert.match(decision.detail, /Accepting or declining queues one client email/);
  assert.equal(decision.needsAction, true);

  const declinedPending = bookingMailState({ row: pending, mail: [], emailReady: false });
  assert.match(declinedPending.detail, /Confirming still changes the booking/);
});

test('recorded booking emails separate queued, sent, delivered, bounced and failed states', () => {
  const queued = bookingMailState({
    row: row({}), emailReady: true, mail: [mailRecord({ source_event: confirmedMailKey(id(1)) })]
  });
  assert.equal(queued.label, 'Confirmation email queued');
  assert.equal(queued.tone, 'running');
  assert.equal(queued.queued, true);
  assert.equal(queued.taskId, '30000000-0000-4000-8000-000000000001');
  assert.match(queued.detail, /Queued for ada@example\.com/);

  const sending = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'sending' })]
  });
  assert.equal(sending.label, 'Confirmation email sending');

  const sent = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'sent', sent_at: '2026-12-14T11:00:00.000Z' })]
  });
  assert.equal(sent.label, 'Confirmation email sent');
  assert.equal(sent.tone, 'done');
  assert.equal(sent.needsAction, false);

  const delivered = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({
      source_event: confirmedMailKey(id(1)), outbox_status: 'sent', delivery_status: 'delivered',
      delivery_event_at: '2026-12-14T11:01:00.000Z'
    })]
  });
  assert.equal(delivered.label, 'Confirmation email delivered');
  assert.equal(delivered.tone, 'done');

  const bounced = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'sent', delivery_status: 'bounced' })]
  });
  assert.equal(bounced.label, 'Confirmation email bounced');
  assert.equal(bounced.tone, 'failed');
  assert.equal(bounced.needsAction, true);
  assert.match(bounced.detail, /bounce/);

  const delayed = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'sent', delivery_status: 'delayed' })]
  });
  assert.equal(delayed.tone, 'attention');
  assert.equal(delayed.needsAction, false);

  const failed = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({
      source_event: confirmedMailKey(id(1)), outbox_status: 'attention', failure_reason: 'Resend refused the message.'
    })]
  });
  assert.equal(failed.label, 'Confirmation email needs attention');
  assert.equal(failed.tone, 'failed');
  assert.equal(failed.needsAction, true);
  assert.match(failed.detail, /Resend refused the message\. Open the email task on Today/);

  const failedNoReason = bookingMailState({
    row: row({}), emailReady: true,
    mail: [mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'attention' })]
  });
  assert.match(failedNoReason.detail, /not sent/);

  const unavailable = bookingMailState({ row: row({}), mail: [], emailReady: true, mailUnavailable: true });
  assert.equal(unavailable.label, 'Email state unavailable');
  assert.equal(unavailable.queued, null);
  assert.equal(unavailable.needsAction, false);
  assert.match(unavailable.detail, /could not be loaded/);
});

test('cancelled and decided reschedules read the matching email record', () => {
  const cancelledMissing = bookingMailState({ row: row({ status: 'cancelled', calendar_event_id: null }), mail: [], emailReady: true });
  assert.equal(cancelledMissing.label, 'Cancellation email not queued');
  assert.equal(cancelledMissing.missing, true);
  assert.equal(cancelledMissing.needsAction, false);

  const cancelledConfiguredOff = bookingMailState({
    row: row({ status: 'cancelled', calendar_event_id: null }), mail: [], emailReady: false
  });
  assert.equal(cancelledConfiguredOff.label, 'Email not configured');
  assert.match(cancelledConfiguredOff.detail, /cancellation email was not queued/);

  const cancelledSent = bookingMailState({
    row: row({ status: 'cancelled', calendar_event_id: null }), emailReady: true,
    mail: [mailRecord({ source_event: cancelledMailKey(id(1)), outbox_status: 'sent', delivery_status: 'delivered' })]
  });
  assert.equal(cancelledSent.label, 'Cancellation email delivered');

  const accepted = row({
    starts_at: '2026-12-21T14:00:00.000Z', reschedule_status: 'accepted',
    reschedule_request_id: id(10), calendar_move_status: 'updated'
  });
  const acceptedKey = `booking-reschedule-accepted:${id(1)}:${id(10)}`;
  const acceptedMail = bookingMailState({
    row: accepted, emailReady: true,
    mail: [
      mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'sent' }),
      mailRecord({ source_event: acceptedKey, outbox_status: 'queued' })
    ]
  });
  assert.equal(acceptedMail.kind, 'reschedule-accepted');
  assert.equal(acceptedMail.label, 'Reschedule update email queued');
  assert.equal(acceptedMail.sourceEvent, acceptedKey);

  const acceptedMissing = bookingMailState({ row: accepted, mail: [], emailReady: true });
  assert.equal(acceptedMissing.label, 'Reschedule update email not queued');

  const declined = row({ reschedule_status: 'declined', reschedule_request_id: id(11) });
  const declinedKey = `booking-reschedule-declined:${id(1)}:${id(11)}`;
  const declinedMail = bookingMailState({
    row: declined, emailReady: true,
    mail: [mailRecord({ source_event: declinedKey, outbox_status: 'attention', failure_reason: 'No key' })]
  });
  assert.equal(declinedMail.kind, 'reschedule-declined');
  assert.equal(declinedMail.label, 'Reschedule reply email needs attention');
});

test('email history views name each recorded email', () => {
  const history = bookingMailRecordView(
    mailRecord({ source_event: `booking-reschedule-declined:${id(1)}:${id(2)}`, outbox_status: 'sent' }), 'ada@example.com'
  );
  assert.ok(history);
  assert.equal(history.name, 'Reschedule reply email');
  assert.equal(history.label, 'Reschedule reply email sent');
  assert.equal(history.requestId, id(2));
  assert.equal(bookingMailRecordView(mailRecord({ source_event: `booking-reschedule:${id(1)}` }), 'ada@example.com'), null);
});

test('a confirmed booking with no queued email yet shows it as not queued', () => {
  const ready = bookingMailState({ row: row({}), mail: [], emailReady: true });
  assert.equal(ready.label, 'Confirmation email not queued');
  assert.equal(ready.missing, true);
  assert.equal(ready.needsAction, false);

  const off = bookingMailState({ row: row({}), mail: [], emailReady: false });
  assert.equal(off.label, 'Email not configured');
  assert.match(off.detail, /Email is not configured/);
});

test('booking groups put person actions first and keep calendar and history honest', () => {
  const rows: BookingDiaryRow[] = [
    row({ id: id(1), status: 'pending', calendar_event_id: null, calendar_move_status: null, starts_at: '2026-12-16T10:00:00.000Z' }),
    row({
      id: id(2), reschedule_status: 'requested', requested_starts_at: '2026-12-22T10:00:00.000Z',
      reschedule_request_id: id(20), starts_at: '2026-12-17T10:00:00.000Z'
    }),
    row({ id: id(3), calendar_event_id: null, calendar_move_status: 'failed', calendar_sync_reason: 'Google API failed.', starts_at: '2026-12-19T10:00:00.000Z' }),
    row({ id: id(4), starts_at: '2026-12-23T10:00:00.000Z' }),
    row({ id: id(5), status: 'cancelled', calendar_event_id: null, calendar_cleanup_status: 'removed', starts_at: '2026-12-01T10:00:00.000Z' }),
    row({ id: id(6), starts_at: '2026-12-10T10:00:00.000Z' }),
    // Both pending and reschedule requested: confirm comes first.
    row({ id: id(7), status: 'pending', reschedule_status: 'requested', requested_starts_at: '2026-12-24T10:00:00.000Z', starts_at: '2026-12-18T10:00:00.000Z' }),
    // Both reschedule requested and calendar failure: reschedule comes first.
    row({
      id: id(8), calendar_event_id: null, calendar_move_status: 'failed',
      reschedule_status: 'requested', requested_starts_at: '2026-12-25T10:00:00.000Z', starts_at: '2026-12-21T10:00:00.000Z'
    })
  ];
  const diary = buildBookingDiary(rows, [], { now: NOW, emailReady: true, owner: true });
  assert.deepEqual(diary.groups.map((group) => group.key), ['confirm', 'reschedule', 'calendar', 'upcoming', 'history']);
  assert.deepEqual(diary.groups.map((group) => group.items.map((item) => item.row.id)), [
    [id(1), id(7)], [id(2), id(8)], [id(3)], [id(4)], [id(6), id(5)]
  ]);
  assert.deepEqual(diary.counts, { toConfirm: 2, reschedules: 2, calendarIssues: 1, upcoming: 1, history: 2 });
  assert.equal(diary.groups[0].items[0].nextStep, 'Confirm or cancel. Confirming queues the confirmation email.');
  assert.equal(diary.groups[0].items[0].waiter, 'owner');
  assert.equal(diary.groups[0].items[0].ownerAction, true);
  assert.equal(diary.groups[3].items[0].exportOffer.available, true);
  assert.equal(diary.groups[4].items[1].exportOffer.available, false);
  assert.equal(bookingGroupKey(rows[0], bookingCalendarSync(rows[0], NOW), NOW), 'confirm');
});

test('staff wording waits on the studio owner and hides nothing about the state', () => {
  const pending = row({ id: id(1), status: 'pending', calendar_event_id: null, calendar_move_status: null });
  const confirmed = row({ id: id(2) });
  const diary = buildBookingDiary([pending, confirmed], [
    mailRecord({ source_event: confirmedMailKey(id(2)), outbox_status: 'sent' })
  ], { now: NOW, emailReady: true, owner: false });
  const confirmItem = diary.groups.find((group) => group.key === 'confirm')?.items[0];
  const upcomingItem = diary.groups.find((group) => group.key === 'upcoming')?.items[0];
  assert.ok(confirmItem && upcomingItem);
  assert.match(confirmItem.nextStep, /^Waits on the studio owner to confirm or cancel/);
  assert.equal(confirmItem.waiter, 'owner');
  assert.equal(upcomingItem.nextStep, 'No action needed. The booking is confirmed and the client email is handled.');
  assert.equal(upcomingItem.waiter, 'nobody');
  assert.equal(upcomingItem.ownerAction, true);
});

test('calendar blockers explain the calendar step and wait on the right person', () => {
  const notConnected = row({
    id: id(1), calendar_event_id: null, calendar_move_status: 'not_configured',
    calendar_sync_reason: null, calendar_sync_at: null
  });
  const failed = row({
    id: id(2), calendar_event_id: null, calendar_move_status: 'failed',
    calendar_sync_reason: 'Google refused the event.', calendar_sync_at: '2026-12-14T12:00:00.000Z'
  });
  const diary = buildBookingDiary([notConnected, failed], [], { now: NOW, emailReady: true, owner: true });
  const items = diary.groups.find((group) => group.key === 'calendar')?.items ?? [];
  assert.deepEqual(items.map((item) => item.row.id), [id(1), id(2)]);
  assert.equal(items[0].sync.state, 'not_connected');
  assert.equal(items[0].waiter, 'calendar');
  assert.match(items[0].nextStep, /Connect Google Calendar, then repair the event\. A repair never emails the client\./);
  assert.equal(items[0].mail.label, 'Confirmation email not queued');
  assert.equal(items[0].mail.missing, true);
  assert.equal(items[1].sync.state, 'needs_sync');
  assert.equal(items[1].waiter, 'owner');
  assert.match(items[1].sync.detail, /Google refused the event/);
  assert.equal(items[1].nextStep, 'Repair the calendar event. A repair never emails the client.');
});

test('confirmed visits with email setup gaps point at the missing setup', () => {
  const off = buildBookingDiary([row({})], [], { now: NOW, emailReady: false, owner: true });
  const item = off.groups.find((group) => group.key === 'upcoming')?.items[0];
  assert.ok(item);
  assert.equal(item.waiter, 'email-setup');
  assert.equal(item.mail.label, 'Email not configured');
  assert.equal(item.nextStep, 'Connect email in Integrations to queue client emails.');

  const missing = buildBookingDiary([row({})], [], { now: NOW, emailReady: true, owner: true });
  const missingItem = missing.groups.find((group) => group.key === 'upcoming')?.items[0];
  assert.ok(missingItem);
  assert.equal(missingItem.waiter, 'nobody');
  assert.equal(missingItem.nextStep, 'No action needed on the booking, but the client email is not queued.');

  const failedMail = buildBookingDiary([row({})], [
    mailRecord({ source_event: confirmedMailKey(id(1)), outbox_status: 'attention', failure_reason: 'Provider down' })
  ], { now: NOW, emailReady: true, owner: true });
  const failedItem = failedMail.groups.find((group) => group.key === 'upcoming')?.items[0];
  assert.ok(failedItem);
  assert.equal(failedItem.waiter, 'owner');
  assert.equal(failedItem.nextStep, 'Open the email task on Today to check or retry it.');
});

test('the calendar sync panel says what needs fixing and what a repair will do', () => {
  const rows = [
    row({ id: id(1), calendar_event_id: null, calendar_move_status: 'not_configured' }),
    row({ id: id(2), calendar_event_id: 'evt_2', calendar_move_status: 'failed', calendar_sync_reason: 'Scope missing.' }),
    row({ id: id(3) }),
    row({ id: id(4), status: 'pending', calendar_event_id: null, calendar_move_status: null })
  ];
  const panel = bookingSyncPanel(rows, NOW);
  assert.equal(panel.needsSync, 2);
  assert.equal(panel.notConnected, 1);
  assert.equal(panel.failed, 1);
  assert.equal(panel.healthy, 1);
  assert.equal(panel.pending, 1);
  assert.equal(panel.headline, '2 bookings need calendar sync');
  assert.equal(panel.whatNeedsFixing.length, 2);
  assert.match(panel.whatNeedsFixing[0], /cannot reach Google Calendar/);
  assert.match(panel.whatNeedsFixing[1], /created, updated or removed/);
  assert.match(panel.whatRepairWillDo, /never sends a client email/);
  assert.deepEqual(panel.issues.map((issue) => ({ id: issue.id, action: issue.action, label: issue.label })), [
    { id: id(1), action: 'create', label: 'Missing calendar event' },
    { id: id(2), action: 'update', label: 'Event out of date' }
  ]);
  assert.equal(repairActionLabel('create'), 'Create calendar event');
  assert.equal(repairActionLabel('update'), 'Repair calendar event');
  assert.equal(repairActionLabel('remove'), 'Remove calendar event');
  assert.equal(repairActionLabel(null), 'Repair already running');

  const clean = bookingSyncPanel([row({})], NOW);
  assert.equal(clean.headline, 'All bookings in sync');
  assert.match(clean.whatNeedsFixing[0], /^Nothing\./);
  assert.match(clean.whatRepairWillDo, /Nothing needs a repair right now/);

  const empty = bookingSyncPanel([], NOW);
  assert.equal(empty.headline, 'No bookings to sync');
  assert.equal(empty.needsSync, 0);
});

test('cancelled bookings with a leftover calendar event wait on a calendar repair', () => {
  const leftover = row({
    id: id(1), status: 'cancelled', cancelled_via: 'studio', starts_at: '2026-12-10T10:00:00.000Z',
    calendar_event_id: 'evt_left', calendar_cleanup_status: 'failed',
    calendar_sync_reason: 'The last calendar removal failed.'
  });
  const diary = buildBookingDiary([leftover], [], { now: NOW, emailReady: true, owner: true });
  const item = diary.groups.find((group) => group.key === 'calendar')?.items[0];
  assert.ok(item);
  assert.equal(item.sync.action, 'remove');
  assert.equal(item.waiter, 'owner');
  assert.match(item.sync.detail, /removal failed/);
  assert.equal(diary.groups.find((group) => group.key === 'history')?.items.length, 0);
});

test('email previews show the exact recipient, subject and body for each action', () => {
  const manageUrl = 'https://desk.example/booking/abc.def';
  const confirm = bookingConfirmationPreview(row({}), manageUrl);
  assert.equal(confirm.kind, 'confirmed');
  assert.equal(confirm.recipient, 'ada@example.com');
  assert.equal(confirm.subject, 'Your consultation is confirmed — Own. Interior Design');
  assert.match(confirm.body, /Hello Ada/);
  assert.match(confirm.body, /https:\/\/desk\.example\/booking\/abc\.def/);
  assert.equal(confirm.ready, true);
  assert.equal(confirm.reason, null);

  const noLink = bookingConfirmationPreview(row({}), null);
  assert.equal(noLink.ready, false);
  assert.match(noLink.reason ?? '', /secure manage link could not be created/);

  const cancel = bookingCancellationPreview(row({}));
  assert.equal(cancel.kind, 'cancelled');
  assert.equal(cancel.subject, 'Booking update — Own. Interior Design');
  assert.match(cancel.body, /has been cancelled/);
  assert.equal(cancel.ready, true);

  const accept = bookingReschedulePreview(row({}), 'accepted', '2026-12-21T14:00:00.000Z', manageUrl);
  assert.equal(accept.kind, 'accepted');
  assert.equal(accept.subject, 'Your consultation has moved — Own. Interior Design');
  assert.match(accept.body, /has moved to/);
  assert.match(accept.body, /https:\/\/desk\.example\/booking\/abc\.def/);
  assert.equal(accept.ready, true);

  const decline = bookingReschedulePreview(row({}), 'declined', '2026-12-21T14:00:00.000Z', manageUrl);
  assert.equal(decline.kind, 'declined');
  assert.equal(decline.subject, 'Your booking time could not be changed — Own. Interior Design');
  assert.match(decline.body, /still booked/);
  assert.equal(decline.ready, true);

  const invalid = bookingConfirmationPreview(row({ kind: 'party' }), manageUrl);
  assert.equal(invalid.ready, false);
  assert.match(invalid.reason ?? '', /booking type is not valid/);
  assert.equal(invalid.body, '');
});

const now = new Date('2027-01-02T12:00:00Z');
const date = (index: number) => new Date(now.getTime() + index * 60 * 60_000).toISOString();
const apiRow = (id: number, index: number, status: 'pending' | 'confirmed' | 'cancelled' = 'confirmed'): BookingDiaryRow => row({
  id: String(id),
  starts_at: date(index),
  status,
  calendar_event_id: status === 'confirmed' ? `event-${id}` : null,
  calendar_move_status: null,
  calendar_cleanup_status: null,
  calendar_sync_reason: null,
  calendar_sync_at: null,
  calendar_move_at: null,
  calendar_sync_attempt_at: null,
  reschedule_status: null
});

const isRequest = (r: ReturnType<typeof row>) => r.status === 'pending'
  || (r.status === 'confirmed' && r.reschedule_status === 'requested');
const requestsFilter = '(status.eq.pending,and(status.eq.confirmed,reschedule_status.eq.requested))';
const repairsFilter = '(and(status.eq.confirmed,or(calendar_event_id.is.null,calendar_move_status.in.(failed,not_configured,pending))),and(status.eq.cancelled,calendar_event_id.not.is.null))';
const historyFilter = `(status.eq.cancelled,and(status.eq.confirmed,starts_at.lt.${now.toISOString()}))`;

function database(bookings: ReturnType<typeof row>[], failRepairCount = false, failList = false) {
  return createClient('https://db.example.test', 'fake-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/rest/v1/studio_bookings');
      assert.match(new Headers(init?.headers).get('Prefer') ?? '', /count=exact/);
      const filter = url.searchParams.get('or');
      const isHead = init?.method === 'HEAD';
      let matches;
      if (filter === requestsFilter) matches = bookings.filter(isRequest);
      else if (filter === repairsFilter) {
        if (failRepairCount && isHead) return new Response(null, { status: 400 });
        matches = bookings.filter((r) => bookingCalendarSync(r, now.getTime()).needsRepair);
      } else if (filter === historyFilter) {
        matches = bookings.filter((r) => r.status === 'cancelled' || (r.status === 'confirmed' && Date.parse(r.starts_at) < now.getTime()));
      } else {
        assert.equal(filter, null);
        assert.equal(url.searchParams.get('status'), 'eq.confirmed');
        assert.equal(url.searchParams.get('starts_at'), `gte.${now.toISOString()}`);
        matches = bookings.filter((r) => r.status === 'confirmed' && Date.parse(r.starts_at) >= now.getTime());
      }

      if (isHead) {
        assert.equal(url.searchParams.get('select'), 'id');
        assert.equal(url.searchParams.get('limit'), null);
        return new Response(null, { headers: { 'content-range': `*/${matches.length}` } });
      }
      if (failList) return Response.json({ message: 'Unavailable' }, { status: 400 });
      const order = url.searchParams.get('order');
      const ascending = filter !== historyFilter;
      assert.equal(order, ascending ? 'starts_at.asc,id.asc' : 'starts_at.desc,id.desc');
      matches.sort((a, b) => ((Date.parse(a.starts_at) - Date.parse(b.starts_at))
        || a.id.localeCompare(b.id)) * (ascending ? 1 : -1));
      const from = Number(url.searchParams.get('offset'));
      const size = Number(url.searchParams.get('limit'));
      assert.equal(size, bookingDiaryPageSize);
      const page = matches.slice(from, from + size);
      return Response.json(page, { headers: { 'content-range': `*/${matches.length}` } });
    } }
  });
}

test('old history cannot hide new requests, upcoming appointments or global calendar repairs', async () => {
  const history = Array.from({ length: 130 }, (_, i) => apiRow(i + 1, -(i + 1)));
  const newRequest = apiRow(200, 1, 'pending');
  const upcoming = apiRow(201, 2);
  const reschedule = { ...apiRow(202, 3), reschedule_status: 'requested' };
  const missedSync = { ...apiRow(203, -300, 'cancelled'), calendar_event_id: 'orphan-event' };
  const db = database([...history, newRequest, upcoming, reschedule, missedSync]);

  const initial = await readBookingDiary(db, {}, now);
  assert.equal(initial.view, 'requests');
  assert.equal(initial.requestCount, 2);
  assert.equal(initial.repairCount, 1);
  assert.deepEqual(initial.rows.map(r => r.id), ['200', '202']);

  const future = await readBookingDiary(db, { view: 'upcoming' }, now);
  assert.deepEqual(future.rows.map(r => r.id), ['201', '202']);
  assert.equal(future.repairCount, 1);
  const repairs = await readBookingDiary(db, { view: 'sync' }, now);
  assert.deepEqual(repairs.rows.map(r => r.id), ['203']);

  const [first, second] = await Promise.all([
    readBookingDiary(db, { view: 'history' }, now),
    readBookingDiary(db, { view: 'history', page: '2' }, now)
  ]);
  assert.equal(first.total, 131);
  assert.equal(first.hasNext, true);
  assert.deepEqual(first.rows.map(r => r.id), Array.from({ length: 25 }, (_, i) => String(i + 1)));
  assert.deepEqual(second.rows.map(r => r.id), Array.from({ length: 25 }, (_, i) => String(i + 26)));
  assert.equal(bookingDiaryHref('history', 2), '/bookings?view=history&page=2#booking-diary');
});

test('a failed calendar count is unknown and does not erase the visible diary', async () => {
  const db = database([apiRow(200, 1, 'pending')], true);
  const diary = await readBookingDiary(db, { view: '__proto__', page: '-1' }, now);
  assert.equal(diary.repairCount, null);
  assert.equal(diary.error, null);
  assert.equal(diary.view, 'requests');
  assert.equal(diary.page, 1);
  assert.equal(diary.rows[0].id, '200');
  const failed = await readBookingDiary(database([], false, true), {}, now);
  assert.ok(failed.error);
  assert.equal(failed.total, null);
});
