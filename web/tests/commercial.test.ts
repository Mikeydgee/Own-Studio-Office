import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bookingMailEvidence, calendarCreateIdentity, confirmCalendarCreate, matchesCalendarReceipt, matchesCalendarSlot, remainingSupplierCommitment
} from '../lib/commercial.ts';

const booking = '12345678-1234-4000-8000-000000000001';

test('calendar retry accepts only the exact booking identity acknowledged by the provider', () => {
  const identity = calendarCreateIdentity(booking)!;
  assert.deepEqual(calendarCreateIdentity(booking), identity);
  assert.equal(calendarCreateIdentity('bad'), null);
  assert.equal(matchesCalendarReceipt({ id: identity.id }, identity), false);
  assert.equal(matchesCalendarReceipt({ id: 'another', extendedProperties: identity.extendedProperties }, identity), false);
  assert.equal(matchesCalendarReceipt({ ...identity, status: 'cancelled' }, identity), false);
  assert.equal(matchesCalendarReceipt(identity, identity), true);
  const event = { ...identity, start: { dateTime: '2026-08-01T11:00:00+01:00' },
    end: { dateTime: '2026-08-01T12:00:00+01:00' } };
  assert.equal(matchesCalendarSlot(event, identity.id, '2026-08-01T10:00:00Z'), true);
  assert.equal(matchesCalendarSlot(event, identity.id, '2026-08-01T11:00:00Z'), false);
});

test('signed delivery outcome is separate from acceptance, missing or failed evidence', () => {
  const mail = { status: 'sent', provider_id: 'fixture', sent_at: '2026-12-14T10:00:00Z' };
  assert.equal(bookingMailEvidence(mail), 'accepted');
  assert.equal(bookingMailEvidence({ ...mail, delivery_status: 'delivered' }), 'accepted');
  assert.equal(bookingMailEvidence({ ...mail, delivery_status: 'delivered', delivery_event_at: '2026-12-14T10:02:00Z' }), 'delivered');
  assert.equal(bookingMailEvidence({ ...mail, delivery_status: 'bounced', delivery_event_at: '2026-12-14T10:03:00Z' }), 'bounced');
  assert.equal(bookingMailEvidence({ status: 'attention', delivery_status: 'delivered' }), 'attention');
  assert.equal(bookingMailEvidence({ status: 'queued' }), 'queued');
});

test('linked invoiced costs replace committed amounts, not add to them', () => {
  assert.equal(remainingSupplierCommitment(100000, 35000, false), 65000);
  assert.equal(remainingSupplierCommitment(100000, 120000, false), 0);
  assert.equal(remainingSupplierCommitment(100000, 30000, true), 0);
});

test('calendar loss and conflict only recover provider records with the right booking marker and slot', async () => {
  const identity = calendarCreateIdentity(booking)!;
  const starts = '2026-08-01T10:00:00Z';
  const response = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
  const event = (start: string, end: string) => ({ ...identity, start: { dateTime: start }, end: { dateTime: end } });
  let reads = 0;
  let repairs = 0;
  const lost = await confirmCalendarCreate(identity, starts, {
    create: async () => { throw new Error('synthetic lost response'); },
    lookup: async () => { reads++; return response(event(starts, '2026-08-01T11:00:00Z')); },
    repair: async () => { repairs++; return true; }
  });
  assert.equal(lost, identity.id);
  assert.equal(reads, 1);
  assert.equal(repairs, 0);
  const unverified = await confirmCalendarCreate(identity, starts, {
    create: async () => response(null, 409),
    lookup: async () => response({ id: identity.id }),
    repair: async () => { repairs++; throw new Error('must not mutate a foreign event'); }
  });
  assert.equal(unverified, null);
  assert.equal(repairs, 0, 'never mutate a foreign event');
  const obsolete = await confirmCalendarCreate(identity, starts, {
    create: async () => response(null, 409),
    lookup: async () => response(event('2026-08-01T09:00:00Z', starts)),
    repair: async () => { repairs++; return false; }
  });
  assert.equal(obsolete, null, 'never confirm a receipt with an uncorrected stale slot');
  assert.equal(repairs, 1);
});
