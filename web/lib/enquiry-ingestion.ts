import type { EnquirySummary } from './studio.ts';

export const enquiryScanLimit = 50;
export type EnquirySource = 'bridge' | 'snapshot';

interface IngestionRow {
  id: string;
  name: string;
  enquiry_type: string;
  reference: string;
  received_on: string;
  notify: boolean;
}

const clean = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');

export function planEnquiryIngestion(latest: EnquirySummary[], page: EnquirySummary[]) {
  // One extra row is only a lookahead. Dedupe overlap and prefer the most
  // recent read for rows that are also in the normal discovery window.
  const scanned = page.slice(0, enquiryScanLimit);
  const remaining = page.length > enquiryScanLimit;
  const rows = new Map<string, IngestionRow>();
  const add = (row: EnquirySummary, notify: boolean) => rows.set(row.id, {
    id: row.id,
    name: clean(row.contact_name).slice(0, 120),
    enquiry_type: clean(row.enquiry_type).slice(0, 120),
    reference: clean(row.reference).slice(0, 200),
    received_on: row.received_at?.slice(0, 10) ?? '',
    notify
  });
  for (const row of scanned) add(row, false);
  for (const row of latest.slice(0, enquiryScanLimit)) add(row, true);
  return { rows: [...rows.values()], scanned: scanned.length, remaining, next: remaining ? scanned.at(-1)!.id : null };
}
