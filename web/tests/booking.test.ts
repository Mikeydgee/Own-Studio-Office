import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availableBookingSlots, bookingIcs, bookingProblem, bookingSlots, formatBookingDate,
  slotIsAllowed, type BookingInput
} from '../lib/booking.ts';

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
