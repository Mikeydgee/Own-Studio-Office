import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enquiryScanLimit, planEnquiryIngestion } from '../lib/enquiry-ingestion.ts';
import type { EnquirySummary } from '../lib/studio.ts';

const row = (id: string, contact_name = 'Sample client'): EnquirySummary => ({
  id, contact_name, reference: 'SAMPLE', enquiry_type: 'House', status: null, received_at: null
});

test('enquiry scan uses a bounded lookahead, queues recent notices once, and ingests historical rows quietly', () => {
  const scan = Array.from({ length: enquiryScanLimit + 1 }, (_, i) => row(String(i)));
  const latest = [row('51'), row('0', 'Updated sample')];
  const result = planEnquiryIngestion(latest, scan);
  assert.equal(result.scanned, enquiryScanLimit);
  assert.equal(result.next, String(enquiryScanLimit - 1));
  assert.equal(result.remaining, true);
  assert.equal(result.rows.length, enquiryScanLimit + 1);
  assert.equal(result.rows.find((entry) => entry.id === '0')?.name, 'Updated sample');
  assert.equal(result.rows.find((entry) => entry.id === '1')?.notify, false);
  assert.deepEqual(result.rows.filter((entry) => entry.notify).map((entry) => entry.id).sort(), ['0', '51']);
  assert.equal(result.rows.some((entry) => entry.id === String(enquiryScanLimit)), false, 'lookahead is not processed');
});

test('the sweep wraps once the source is exhausted, without deriving positions from dates', () => {
  const result = planEnquiryIngestion([], [row('old-with-no-date')]);
  assert.deepEqual({ scanned: result.scanned, remaining: result.remaining, next: result.next },
    { scanned: 1, remaining: false, next: null });
});
