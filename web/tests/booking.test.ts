import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availableBookingSlots, bookingCalendarAction, bookingEmailBody, bookingEmailSubject, bookingIcs,
  bookingProblem, bookingRescheduleEmailBody, bookingRescheduleEmailSubject, bookingSlots,
  calendarMoveText, clientCancelNotice, formatBookingDate, rescheduleDecisionNotice, slotIsAllowed,
  type BookingInput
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
