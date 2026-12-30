import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_LIMITS, throttleBucket } from '../lib/auth-throttle.ts';
import {
  BOOKING_LIMIT_MESSAGE, bookingReference, bookingSourceColumns, bookingSourceFieldsFromSearch,
  bookingSourceFromForm, buildBookingLead, channelForReferrer, guardBooking, normaliseSourceToken,
  parseBookingSource, referrerHost
} from '../lib/booking-source.ts';

test('source tokens keep only short lower-case labels and drop separators', () => {
  assert.equal(normaliseSourceToken('  Insta Gram!! '), 'insta-gram');
  assert.equal(normaliseSourceToken('alex@example.com'), 'alex-example.com');
  assert.equal(normaliseSourceToken('a'.repeat(120)).length, 60);
  assert.equal(normaliseSourceToken('---'), '');
  assert.equal(normaliseSourceToken(undefined), '');
  assert.equal(normaliseSourceToken(42), '');
  assert.ok(!normaliseSourceToken('alex@example.com').includes('@'));
});

test('referrers are reduced to a host and never keep the path or query', () => {
  const host = referrerHost('https://www.google.co.uk/search?q=alex%40example.com&utm=secret');
  assert.equal(host, 'google.co.uk');
  assert.equal(referrerHost('not a url'), '');
  assert.equal(referrerHost('javascript:alert(1)'), '');
  assert.equal(referrerHost('https://user:pass@www.instagram.com/p/abc'), 'instagram.com');
  assert.equal(channelForReferrer(host), 'google');
  assert.equal(channelForReferrer('instagram.com'), 'instagram');
  assert.equal(channelForReferrer('own-id.co.uk'), 'website');
  assert.equal(channelForReferrer('some-partner.example'), 'referral');
});

test('source channels follow the Growth allowlist and default sanely', () => {
  assert.equal(parseBookingSource({}).channel, 'website');
  assert.equal(parseBookingSource({ utmSource: 'Instagram' }).channel, 'instagram');
  assert.equal(parseBookingSource({ utmSource: 'google_ads' }).channel, 'google');
  assert.equal(parseBookingSource({ utmSource: 'unknown-network' }).channel, 'other');
  assert.equal(parseBookingSource({ referrer: 'https://www.google.com/search?q=interior+design' }).channel, 'google');
  assert.equal(parseBookingSource({ referrer: 'https://www.pinterest.co.uk/pin/1' }).channel, 'pinterest');
  assert.equal(parseBookingSource({ referrer: 'https://www.own-id.co.uk/' }).channel, 'website');
  assert.equal(parseBookingSource({ referrer: 'https://example.org/page' }).channel, 'referral');

  const parsed = parseBookingSource({
    utmSource: 'instagram',
    utmMedium: 'social',
    utmCampaign: 'Winter Rooms!',
    campaignCode: 'c_ABC123'
  });
  assert.equal(parsed.channel, 'instagram');
  assert.equal(parsed.campaign, 'winter-rooms');
  assert.equal(parsed.ref, 'c_abc123');
  assert.equal(parsed.medium, 'social');
  assert.match(parsed.summary, /campaign winter-rooms/);
  assert.match(parsed.summary, /ref c_abc123/);
  assert.ok(parsed.summary.length <= 200);
});

test('source summaries carry no URL, query, email or phone data', () => {
  const parsed = parseBookingSource({
    utmSource: 'instagram',
    utmCampaign: 'a'.repeat(100),
    campaignCode: 'b'.repeat(100),
    utmMedium: 'c'.repeat(100),
    referrer: 'https://www.google.co.uk/search?q=alex%40example.com+07700900123'
  });
  assert.ok(parsed.summary.length <= 200);
  assert.doesNotMatch(parsed.summary, /example\.com|07700900123|google\.co\.uk\/search|\?/);
  assert.doesNotMatch(JSON.stringify(parsed), /example\.com|07700900123|search\?/);
});

test('hidden source fields from the booking URL are sanitised and bounded', () => {
  const fields = bookingSourceFieldsFromSearch({
    utm_source: 'Instagram',
    utm_medium: ['social', 'ignored'],
    utm_campaign: 'Winter Rooms',
    c_: 'c_ABC-1',
    email: 'alex@example.com'
  });
  assert.deepEqual(fields, {
    utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'winter-rooms', campaignCode: 'c_abc-1'
  });
  assert.equal(bookingSourceFieldsFromSearch({ code: 'c_Winter-26' }).campaignCode, 'c_winter-26');
  assert.equal(bookingSourceFieldsFromSearch({ c: 'c_ABC' }).campaignCode, 'c_abc');
  assert.equal(bookingSourceFieldsFromSearch({ code: '  ' }).campaignCode, '');
  const fromForm = bookingSourceFromForm({
    get: (name) => ({
      utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'spring', campaign_code: ''
    } as Record<string, string>)[name]
  }, 'https://www.google.co.uk/search?q=private');
  assert.equal(fromForm.channel, 'google');
  assert.equal(fromForm.campaign, 'spring');
  assert.equal(fromForm.referrerHost, 'google.co.uk');
  assert.deepEqual(bookingSourceColumns(fromForm), {
    source_channel: 'google', source_campaign: 'spring', source_ref: null
  });
});

test('booking lead rows are idempotent, linked to the booking id and free of PII in source notes', () => {
  const id = '123e4567-e89b-12d3-a456-426614174000';
  assert.equal(bookingReference(id), 'WEB-123E4567');
  const source = parseBookingSource({ utmSource: 'instagram', utmCampaign: 'winter', campaignCode: 'c_99' });
  const lead = buildBookingLead({
    id, name: '  Alex Sample  ', email: 'ALEX@Example.com ', phone: '07700 900123',
    kind: 'site_visit', notes: 'x'.repeat(2500), startsAt: '2027-01-05T10:00:00.000Z'
  }, source, new Date('2026-12-30T10:00:00Z'));
  assert.equal(lead.enquiry.id, id);
  assert.equal(lead.enquiry.reference, 'WEB-123E4567');
  assert.equal(lead.enquiry.contact_name, 'Alex Sample');
  assert.equal(lead.enquiry.email, 'alex@example.com');
  assert.equal(lead.enquiry.enquiry_type, 'Booking: Site visit');
  assert.equal(lead.enquiry.status, 'new');
  assert.equal(lead.enquiry.account_match, 'unavailable');
  assert.equal(lead.enquiry.received_at, '2026-12-30T10:00:00.000Z');
  assert.equal(lead.enquiry.brief?.length, 2000);
  assert.equal(lead.opportunity.source_enquiry_id, id);
  assert.equal(lead.opportunity.channel, 'instagram');
  assert.equal(lead.opportunity.stage, 'new');
  assert.equal(lead.opportunity.name, 'Alex Sample');
  assert.ok(lead.opportunity.source_note.length > 0 && lead.opportunity.source_note.length <= 200);
  assert.doesNotMatch(lead.opportunity.source_note, /alex@example\.com|07700/);
  assert.deepEqual(lead.bookingUpdate, {
    enquiry_id: id, source_channel: 'instagram', source_campaign: 'winter', source_ref: 'c_99'
  });
});

type RpcCall = { name: string; args: Record<string, unknown> };

function fakeDb(results: Array<{ data: unknown; error?: unknown }>) {
  const calls: RpcCall[] = [];
  return {
    calls,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      const next = results.shift() ?? { data: true };
      return Promise.resolve({ data: next.data, error: next.error ?? null });
    }
  };
}

test('booking throttle refuses before any write using hashed IP and email buckets', async () => {
  assert.ok(AUTH_LIMITS.booking.limit > 0 && AUTH_LIMITS.booking.windowSeconds >= 60);
  assert.ok(AUTH_LIMITS.bookingEmail.limit > 0 && AUTH_LIMITS.bookingEmail.limit <= AUTH_LIMITS.booking.limit);
  assert.match(BOOKING_LIMIT_MESSAGE, /Too many booking requests/);
  assert.doesNotMatch(BOOKING_LIMIT_MESSAGE, /email address/i);

  // IP bucket refuses immediately: only one RPC call, no email bucket call.
  const ipBlocked = fakeDb([{ data: false }]);
  assert.equal(await guardBooking(ipBlocked, '203.0.113.9', 'alex@example.com'), 'limited');
  assert.equal(ipBlocked.calls.length, 1);
  assert.equal(ipBlocked.calls[0].name, 'studio_auth_throttle_take');
  const ipBucket = String(ipBlocked.calls[0].args.p_bucket);
  assert.match(ipBucket, /^[a-f0-9]{40}$/);
  assert.equal(ipBucket, throttleBucket('203.0.113.9', 'booking'));
  assert.ok(!JSON.stringify(ipBlocked.calls).includes('203.0.113.9'));
  assert.ok(!JSON.stringify(ipBlocked.calls).includes('alex@example.com'));

  // IP passes, email bucket refuses: two RPC calls, no raw email or IP.
  const emailBlocked = fakeDb([{ data: true }, { data: false }]);
  assert.equal(await guardBooking(emailBlocked, '203.0.113.9', 'Alex@Example.com'), 'limited');
  assert.equal(emailBlocked.calls.length, 2);
  assert.equal(emailBlocked.calls[1].args.p_bucket, throttleBucket('alex@example.com', 'bookingEmail'));
  assert.ok(!JSON.stringify(emailBlocked.calls).includes('Example.com'));

  // Both allowed: two calls and a clean pass.
  const allowed = fakeDb([{ data: true }, { data: true }]);
  assert.equal(await guardBooking(allowed, '203.0.113.9', 'alex@example.com'), 'allowed');
  assert.equal(allowed.calls.length, 2);

  // A throttle RPC error fails open, like the other auth limits.
  const unavailable = fakeDb([{ data: null, error: { message: 'down' } }, { data: null, error: { message: 'down' } }]);
  assert.equal(await guardBooking(unavailable, '203.0.113.9', 'alex@example.com'), 'allowed');
});
