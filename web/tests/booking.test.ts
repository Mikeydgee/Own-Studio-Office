import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availableBookingSlots, bookingCalendarAction, bookingCalendarEventId, bookingCalendarSync,
  bookingEmailBody, bookingEmailSubject, bookingExportAvailability, bookingExportFilename,
  bookingExportIcs, bookingExportOffer, bookingIcs, bookingProblem, bookingRescheduleEmailBody,
  bookingRescheduleEmailSubject, bookingSlots, bookingValuesFromForm, calendarMoveText, calendarRepairAllNotice,
  calendarRepairNotice, calendarSyncSummary, clientCancelNotice, formatBookingDate,
  rescheduleDecisionNotice, slotIsAllowed, type BookingCalendarExport, type BookingInput,
  type BookingState, type CalendarSyncInput
} from '../lib/booking.ts';
import { newBookingToken, signedBookingToken, verifyBookingToken } from '../lib/booking-token.ts';

const fridayNoon = new Date('2026-12-11T12:00:00Z');

test('slots are weekday 10:00 and 14:00 London times in winter and summer', () => {
  const winter = bookingSlots(fridayNoon);
  assert.equal(winter.length, 19);
  assert.equal(winter[0].start, '2026-12-11T14:00:00.000Z');
  assert.equal(winter[1].start, '2026-12-14T10:00:00.000Z');
  assert.ok(winter.every((slot) => !/Sat|Sun/.test(slot.label)));

  const summer = bookingSlots(new Date('2026-07-13T06:00:00Z'));
  assert.equal(summer[0].start, '2026-07-13T09:00:00.000Z');
  assert.equal(summer[1].start, '2026-07-13T13:00:00.000Z');
});

test('a failed booking keeps the typed BookingState values trimmed and capped', () => {
  const form = new Map<string, string>([
    ['name', '  Alex Sample  '],
    ['email', ' Alex@Example.com '],
    ['phone', ' 0115 000 0000 '],
    ['kind', 'site_visit'],
    ['slot', '2026-12-15T10:00:00.000Z'],
    ['notes', 'x'.repeat(2500)],
    ['consent', 'yes']
  ]);
  const values = bookingValuesFromForm((key) => form.get(key) ?? null);
  assert.equal(values.name, 'Alex Sample');
  assert.equal(values.email, 'Alex@Example.com');
  assert.equal(values.phone, '0115 000 0000');
  assert.equal(values.kind, 'site_visit');
  assert.equal(values.slot, '2026-12-15T10:00:00.000Z');
  assert.equal(values.notes?.length, 2000);
  assert.equal(values.consent, 'yes');

  const state: BookingState = { ok: false, message: 'Choose one of the available times.', values };
  assert.equal(state.values?.notes?.length, 2000);
  assert.equal(state.ok, false);

  const empty = bookingValuesFromForm(() => null);
  assert.deepEqual(empty, { name: '', email: '', phone: '', kind: '', slot: '', notes: '', consent: '' });
  const longName = bookingValuesFromForm((key) => (key === 'name' ? 'y'.repeat(300) : key === 'consent' ? 'no' : ''));
  assert.equal(longName.name?.length, 120);
  assert.equal(longName.consent, '');
});

test('slots exclude Christmas Day, the Boxing Day substitute and New Year\'s Day', () => {
  const now = new Date('2026-12-22T09:00:00Z');
  const slots = bookingSlots(now);
  for (const holiday of [
    '2026-12-25T10:00:00.000Z', '2026-12-25T14:00:00.000Z',
    '2026-12-28T10:00:00.000Z', '2026-12-28T14:00:00.000Z',
    '2027-01-01T10:00:00.000Z', '2027-01-01T14:00:00.000Z'
  ]) {
    assert.ok(!slots.some((slot) => slot.start === holiday), `${holiday} must not be offered`);
    assert.equal(slotIsAllowed(holiday, now), false, `${holiday} must not be accepted`);
  }
  assert.ok(slots.some((slot) => slot.start === '2026-12-24T10:00:00.000Z'));
  assert.ok(slots.some((slot) => slot.start === '2026-12-29T10:00:00.000Z'));
  assert.ok(slots.some((slot) => slot.start === '2027-01-04T10:00:00.000Z'));
  const input: BookingInput = {
    name: 'Alex Sample', email: 'alex@example.com', phone: '', kind: 'consultation',
    slot: '2026-12-25T10:00:00.000Z', notes: ''
  };
  assert.match(bookingProblem(input, now) ?? '', /available/i);
});

test('a slot is only accepted inside the offered two-week window', () => {
  const slots = bookingSlots(fridayNoon);
  assert.equal(slotIsAllowed(slots[0].start, fridayNoon), true);
  assert.equal(slotIsAllowed('2026-12-12T10:00:00.000Z', fridayNoon), false);
  assert.equal(slotIsAllowed('not-a-time', fridayNoon), false);
  assert.equal(bookingSlots(fridayNoon).length, bookingSlots(fridayNoon).length);
});

test('booked and busy slots are removed from the list', () => {
  const slots = bookingSlots(fridayNoon);
  const busy = [{ start: slots[1].start, end: new Date(Date.parse(slots[1].start) + 3_600_000).toISOString() }];
  const available = availableBookingSlots(slots, [slots[0].start], busy);
  assert.equal(available.length, slots.length - 2);
  assert.ok(!available.some((slot) => slot.start === slots[0].start));
  assert.ok(!available.some((slot) => slot.start === slots[1].start));
});

test('booking input needs a name, a real email and an offered time', () => {
  const slots = bookingSlots(fridayNoon);
  const input: BookingInput = {
    name: 'Alex Sample', email: 'alex@example.com', phone: '', kind: 'consultation', slot: slots[0].start, notes: ''
  };
  assert.equal(bookingProblem(input, fridayNoon), null);
  assert.match(bookingProblem({ ...input, email: 'not-an-email' }, fridayNoon) ?? '', /email/i);
  assert.match(bookingProblem({ ...input, kind: 'party' }, fridayNoon) ?? '', /consultation|site visit/i);
  assert.match(bookingProblem({ ...input, slot: '2026-12-13T10:00:00.000Z' }, fridayNoon) ?? '', /available/i);
  assert.match(bookingProblem({ ...input, notes: 'x'.repeat(2001) }, fridayNoon) ?? '', /2,000/);
});

test('booking emails give the client the confirmed time and a clear next step', () => {
  const confirmed = bookingEmailBody({
    name: 'Alex Sample', kind: 'consultation', starts_at: '2026-12-15T10:00:00.000Z', status: 'confirmed'
  });
  assert.match(confirmed, /Hello Alex/);
  assert.match(confirmed, /consultation is confirmed for Tue, 15 Dec 2026, 10:00/);
  assert.match(confirmed, /Europe\/London/);
  assert.match(confirmed, /change the time/);
  const linked = bookingEmailBody({
    name: 'Alex Sample', kind: 'consultation', starts_at: '2026-12-15T10:00:00.000Z', status: 'confirmed',
    manage_url: 'https://desk.example/booking/abc.def'
  });
  assert.match(linked, /change or cancel this booking here/i);
  assert.match(linked, /https:\/\/desk\.example\/booking\/abc\.def/);
  assert.equal(bookingEmailSubject({ kind: 'site_visit', status: 'confirmed' }),
    'Your site visit is confirmed — Own. Interior Design');

  const cancelled = bookingEmailBody({
    name: 'Alex Sample', kind: 'site_visit', starts_at: '2026-12-15T10:00:00.000Z', status: 'cancelled'
  });
  assert.match(cancelled, /site visit on Tue, 15 Dec 2026, 10:00 \(Europe\/London\) has been cancelled/);
  assert.match(cancelled, /arrange another time/);
  assert.equal(bookingEmailSubject({ kind: 'consultation', status: 'cancelled' }),
    'Booking update — Own. Interior Design');
});

test('booking links carry a server signature and refuse a changed token', () => {
  const secret = 'booking-link-test-secret';
  const raw = newBookingToken();
  assert.match(raw, /^[a-f0-9]{64}$/);
  const signed = signedBookingToken(raw, secret);
  assert.ok(signed.startsWith(`${raw}.`));
  assert.equal(verifyBookingToken(signed, secret), raw);
  assert.equal(verifyBookingToken(signed, 'other-secret'), null);
  assert.equal(verifyBookingToken(signed.slice(0, -1) + (signed.endsWith('A') ? 'B' : 'A'), secret), null);
  assert.equal(verifyBookingToken(signed.replace(raw, raw.slice(0, -1) + (raw.endsWith('a') ? 'b' : 'a')), secret), null);
  assert.equal(verifyBookingToken(signed, ''), null);
  assert.equal(signedBookingToken(raw, ''), '');
});

test('client cancellation messages report the calendar and email outcome honestly', () => {
  const removed = clientCancelNotice('removed', '1');
  assert.match(removed.text, /calendar event was removed/i);
  assert.match(removed.text, /cancellation email is queued/i);
  assert.equal(removed.tone, 'status');

  const setup = clientCancelNotice('not_configured', '0');
  assert.match(setup.text, /not connected/i);
  assert.match(setup.text, /was not queued/i);
  assert.equal(setup.tone, 'alert');

  const none = clientCancelNotice('none', '1');
  assert.match(none.text, /no calendar event/i);
  assert.equal(none.tone, 'status');
});

test('reschedule emails explain the moved time or the unchanged original time', () => {
  const accepted = bookingRescheduleEmailBody({
    name: 'Nadia Hart', kind: 'consultation', decision: 'accepted',
    original_starts_at: '2026-12-15T10:00:00.000Z', requested_starts_at: '2026-12-17T14:00:00.000Z',
    manage_url: 'https://desk.example/booking/abc.def'
  });
  assert.match(accepted, /has moved to Thu, 17 Dec 2026, 14:00/);
  assert.match(accepted, /change or cancel this booking here/i);
  assert.match(accepted, /https:\/\/desk\.example\/booking\/abc\.def/);
  assert.equal(bookingRescheduleEmailSubject('consultation', 'accepted'),
    'Your consultation has moved — Own. Interior Design');

  const declined = bookingRescheduleEmailBody({
    name: 'Sam Reed', kind: 'site_visit', decision: 'declined',
    original_starts_at: '2026-12-15T10:00:00.000Z', requested_starts_at: '2026-12-17T14:00:00.000Z',
    manage_url: 'https://desk.example/booking/abc.def'
  });
  assert.match(declined, /could not move your site visit to Thu, 17 Dec 2026, 14:00/);
  assert.match(declined, /original time, Tue, 15 Dec 2026, 10:00/);
  assert.match(declined, /ask for another time or cancel/i);
  assert.equal(bookingRescheduleEmailSubject('site_visit', 'declined'),
    'Your booking time could not be changed — Own. Interior Design');
});

test('reschedule notices report calendar and mail failures honestly', () => {
  const moved = rescheduleDecisionNotice('accepted', 'updated', '1');
  assert.match(moved.text, /booking moved/i);
  assert.match(moved.text, /calendar event was moved/i);
  assert.match(moved.text, /update email is queued/i);
  assert.equal(moved.tone, 'status');

  const setup = rescheduleDecisionNotice('accepted', 'not_configured', '0');
  assert.match(setup.text, /not connected/i);
  assert.match(setup.text, /was not queued/i);
  assert.equal(setup.tone, 'alert');

  const declined = rescheduleDecisionNotice('declined', undefined, '1');
  assert.match(declined.text, /original time/i);
  assert.match(declined.text, /calendar event was not changed/i);
  assert.equal(declined.tone, 'status');

  assert.equal(calendarMoveText(true, 'updated'), 'Calendar event moved.');
  assert.match(calendarMoveText(true, 'not_configured'), /not connected/i);
  assert.equal(calendarMoveText(false, 'none'), 'No calendar event.');
});

test('calendar sync state separates healthy, failed, unconnected and cancelled rows', () => {
  const base: CalendarSyncInput = {
    status: 'confirmed', calendar_event_id: 'evt_1', calendar_move_status: 'updated',
    calendar_cleanup_status: null, calendar_sync_reason: null, calendar_sync_at: null,
    calendar_move_at: null, calendar_sync_attempt_at: null
  };
  assert.deepEqual(bookingCalendarSync(base), {
    state: 'healthy', label: 'Calendar in sync', detail: 'Event saved.', at: null,
    action: null, needsRepair: false
  });

  const failed = bookingCalendarSync({
    ...base, calendar_move_status: 'failed', calendar_sync_reason: 'Google refused the update.',
    calendar_sync_at: '2026-12-12T10:00:00.000Z'
  });
  assert.equal(failed.state, 'needs_sync');
  assert.equal(failed.action, 'update');
  assert.match(failed.detail, /Google refused/);
  assert.match(failed.at ?? '', /2026-12-12/);

  const disconnected = bookingCalendarSync({ ...base, calendar_move_status: 'not_configured' });
  assert.equal(disconnected.state, 'not_connected');
  assert.equal(disconnected.action, 'update');

  const missing = bookingCalendarSync({ ...base, calendar_event_id: null, calendar_move_status: 'not_configured' });
  assert.equal(missing.state, 'not_connected');
  assert.equal(missing.action, 'create');

  const cancelled = bookingCalendarSync({
    ...base, status: 'cancelled', calendar_cleanup_status: 'failed',
    calendar_sync_reason: 'The last calendar removal failed.'
  });
  assert.equal(cancelled.state, 'needs_sync');
  assert.equal(cancelled.action, 'remove');
  assert.match(cancelled.detail, /removal failed/);

  const cancelledClean = bookingCalendarSync({
    ...base, status: 'cancelled', calendar_event_id: null, calendar_cleanup_status: 'removed'
  });
  assert.equal(cancelledClean.state, 'healthy');
  assert.equal(cancelledClean.action, null);

  const pending = bookingCalendarSync({ ...base, status: 'pending', calendar_event_id: null, calendar_move_status: null });
  assert.equal(pending.state, 'not_needed');
  assert.equal(pending.needsRepair, false);

  const running = bookingCalendarSync({
    ...base, calendar_move_status: 'failed', calendar_sync_attempt_at: '2026-12-12T10:00:00.000Z'
  }, Date.parse('2026-12-12T10:01:00.000Z'));
  assert.equal(running.needsRepair, true);
  assert.equal(running.action, null);
  assert.match(running.detail, /repair is running/i);

  const summary = calendarSyncSummary([
    base, { ...base, calendar_event_id: null, calendar_move_status: null },
    { ...base, calendar_event_id: null, calendar_move_status: 'not_configured' },
    { ...base, status: 'cancelled', calendar_cleanup_status: 'failed' },
    { ...base, status: 'cancelled', calendar_event_id: null },
    { ...base, status: 'pending', calendar_event_id: null, calendar_move_status: null }
  ]);
  assert.deepEqual(summary, { needsSync: 3, notConnected: 1, healthy: 2, pending: 1 });
});

test('calendar repair names are stable and the summary reports honest counts', () => {
  const id = '10000000-0000-4000-8000-000000000001';
  const eventId = bookingCalendarEventId(id);
  assert.equal(eventId, 'studio10000000000040008000000000000001');
  assert.equal(bookingCalendarEventId(id), eventId);
  assert.equal(bookingCalendarEventId('not-a-booking'), null);

  assert.equal(calendarRepairNotice('created').text, 'Calendar repaired. The event was created.');
  assert.equal(calendarRepairNotice('updated').text, 'Calendar repaired. The event was updated.');
  assert.match(calendarRepairNotice('not_configured').text, /still needs sync/);
  assert.equal(calendarRepairNotice('not_configured').tone, 'alert');
  assert.match(calendarRepairNotice('failed').text, /still needs sync/);

  const mixed = calendarRepairAllNotice({ synced: 2, not_connected: 1 });
  assert.equal(mixed.text, 'Calendar sync finished. 2 synced, 1 still not connected.');
  assert.equal(mixed.tone, 'alert');
  assert.equal(calendarRepairAllNotice({ synced: 2 }).text, 'Calendar sync finished. 2 synced.');
  assert.equal(calendarRepairAllNotice({}).text, 'No calendar repairs were available to run.');
});

test('calendar event recovery is only offered for confirmed bookings without an event', () => {
  assert.equal(bookingCalendarAction('confirmed', false, true), 'ready');
  assert.equal(bookingCalendarAction('confirmed', false, false), 'setup');
  assert.equal(bookingCalendarAction('confirmed', true, true), 'exists');
  assert.equal(bookingCalendarAction('pending', false, true), 'invalid');
  assert.equal(bookingCalendarAction('cancelled', false, true), 'invalid');
});

test('the invite carries the London time, one-hour end and escaped text', () => {
  const text = bookingIcs({
    id: 'booking-1', starts_at: '2026-12-15T10:00:00.000Z', kind: 'consultation',
    name: 'Alex, Sample', email: 'alex@example.com', notes: 'Line 1\nLine 2'
  }, fridayNoon);
  assert.match(text, /DTSTART:20261215T100000Z/);
  assert.match(text, /DTEND:20261215T110000Z/);
  assert.match(text, /SUMMARY:Own\. Interior Design · Consultation/);
  assert.match(text, /Alex\\, Sample/);
  assert.match(text, /Line 1\\nLine 2/);
  assert.match(text, /UID:booking-1@ownsupport\.co\.uk/);
  assert.match(formatBookingDate('2026-12-15T10:00:00.000Z'), /15 Dec 2026/);
});

const exportBooking: BookingCalendarExport = {
  booking_id: '10000000-0000-4000-8000-000000000001',
  status: 'confirmed',
  service_name: 'Consultation',
  starts_at: '2026-12-18T14:00:00.000Z',
  ends_at: '2026-12-18T15:00:00.000Z',
  timezone: 'Europe/London',
  location: 'Own. Interior Design, Studio 2',
  join_details: 'Join: https://meet.example/room, ask for Zoë; use door 3\nBring ideas',
  staff_name: 'John, Designer',
  calendar_event_id: 'evt_export',
  updated_at: '2026-12-12T10:00:00.000Z'
};

test('calendar export builds a deterministic escaped RFC 5545 event', () => {
  const text = bookingExportIcs(exportBooking);
  assert.ok(text);
  assert.match(text, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(text, /PRODID:-\/\/Own\. Studio Desk\/\/Booking Export\/\/EN/);
  assert.match(text, /UID:10000000-0000-4000-8000-000000000001@ownsupport\.co\.uk/);
  assert.match(text, /DTSTAMP:20261212T100000Z/);
  assert.match(text, /DTSTART:20261218T140000Z/);
  assert.match(text, /DTEND:20261218T150000Z/);
  assert.match(text, /STATUS:CONFIRMED/);
  assert.ok(text.endsWith('\r\n'));
  assert.equal(text.replace(/\r\n/g, '').includes('\n'), false);
  for (const line of text.split('\r\n')) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `calendar line exceeds 75 octets: ${line}`);
  }

  const unfolded = text.replace(/\r\n[ \t]/g, '');
  assert.match(unfolded, /SUMMARY:Own\. Interior Design · Consultation/);
  assert.match(unfolded, /LOCATION:Own\. Interior Design\\, Studio 2/);
  assert.match(unfolded, /DESCRIPTION:Consultation with John\\, Designer\./);
  assert.match(unfolded, /Join: https:\/\/meet\.example\/room\\, ask for Zoë\\; use door 3\\nBring ideas/);
  assert.match(unfolded, /Booked through Own\. Studio Desk\./);
  assert.equal(bookingExportIcs(exportBooking), text);
  assert.equal(bookingExportIcs({ ...exportBooking, status: 'pending' }), null);
  assert.equal(bookingExportIcs({ ...exportBooking, status: 'cancelled' }), null);
  assert.equal(bookingExportIcs({ ...exportBooking, starts_at: 'not-a-time' }), null);
});

test('calendar export defaults a missing end and derives a safe filename', () => {
  const noEnd = bookingExportIcs({ ...exportBooking, ends_at: null });
  assert.match(noEnd ?? '', /DTEND:20261218T150000Z/);
  const earlyEnd = bookingExportIcs({ ...exportBooking, ends_at: '2026-12-18T13:30:00.000Z' });
  assert.match(earlyEnd ?? '', /DTEND:20261218T150000Z/);
  assert.equal(bookingExportFilename(exportBooking), 'own-consultation-2026-12-18-1400.ics');
  assert.equal(bookingExportFilename({ service_name: 'Site visit', starts_at: '2026-12-18T14:00:00.000Z' }),
    'own-site-visit-2026-12-18-1400.ics');
});

test('calendar export links are offered only for a confirmed booking', () => {
  assert.deepEqual(bookingExportAvailability('confirmed'), { available: true, reason: null });
  const pending = bookingExportAvailability('pending');
  assert.equal(pending.available, false);
  assert.match(pending.reason ?? '', /confirms this booking/);
  const cancelled = bookingExportAvailability('cancelled');
  assert.equal(cancelled.available, false);
  assert.match(cancelled.reason ?? '', /cancelled/);

  const offer = bookingExportOffer({
    id: exportBooking.booking_id, status: 'confirmed', starts_at: exportBooking.starts_at, kind: 'consultation'
  });
  assert.equal(offer.available, true);
  assert.ok(offer.links);
  assert.equal(offer.links.ics_path, `/bookings/${exportBooking.booking_id}/calendar.ics`);
  assert.equal(offer.links.ics_filename, 'own-consultation-2026-12-18-1400.ics');
  const google = new URL(offer.links.google_url);
  assert.equal(google.origin, 'https://calendar.google.com');
  assert.equal(google.searchParams.get('action'), 'TEMPLATE');
  assert.equal(google.searchParams.get('text'), 'Own. Interior Design · Consultation');
  assert.equal(google.searchParams.get('dates'), '20261218T140000Z/20261218T150000Z');
  assert.equal(google.searchParams.get('location'), 'Own. Interior Design');
  const outlook = new URL(offer.links.outlook_url);
  assert.equal(outlook.origin, 'https://outlook.live.com');
  assert.equal(outlook.searchParams.get('rru'), 'addevent');
  assert.equal(outlook.searchParams.get('startdt'), '2026-12-18T14:00:00Z');
  assert.equal(outlook.searchParams.get('enddt'), '2026-12-18T15:00:00Z');

  for (const status of ['pending', 'cancelled']) {
    const unavailable = bookingExportOffer({
      id: exportBooking.booking_id, status, starts_at: exportBooking.starts_at, kind: 'consultation'
    });
    assert.equal(unavailable.available, false);
    assert.equal(unavailable.links, null);
    assert.ok(unavailable.reason);
  }
  assert.equal(bookingExportOffer({
    id: exportBooking.booking_id, status: 'confirmed', starts_at: 'not-a-time', kind: 'consultation'
  }).links, null);
});


test('booking slots exclude England and Wales bank holidays and owner closures', () => {
  const londonDay = (iso: string) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(iso));
  const xmasEve = new Date('2026-12-24T09:00:00Z');
  const open = bookingSlots(xmasEve, 10);
  const days = open.map((slot) => londonDay(slot.start));
  assert.ok(days.length > 0);
  assert.ok(!days.includes('2026-12-25'), 'Christmas Day is excluded');
  assert.ok(!days.includes('2026-12-28'), 'Boxing Day substitute is excluded');
  assert.ok(!days.includes('2026-12-26') && !days.includes('2026-12-27'), 'weekend is excluded');
  assert.ok(!days.includes('2027-01-01'), 'New Year\'s Day is excluded');
  const closure = '2026-12-29';
  const target = open.find((slot) => londonDay(slot.start) === closure);
  assert.ok(target, 'a normal weekday is open without closures');
  assert.equal(slotIsAllowed(target!.start, xmasEve), true);
  assert.equal(slotIsAllowed(target!.start, xmasEve, [closure]), false);
  const closed = bookingSlots(xmasEve, 10, [closure]);
  assert.ok(!closed.some((slot) => londonDay(slot.start) === closure), 'owner closure is excluded');
});
