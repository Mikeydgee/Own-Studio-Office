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
  channel: string;
  source: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  referrer: string | null;
}

const clean = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');

function cleanField(value: string | null | undefined, max: number): string | null {
  const text = clean(value);
  return text ? text.slice(0, max) : null;
}

/** Keep only the referrer host. Paths and query strings can carry personal data. */
export function referrerHost(value: string | null | undefined): string | null {
  const raw = clean(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.host.toLowerCase().replace(/^www\./, '').slice(0, 200) || null;
  } catch {
    return /^[a-z0-9][a-z0-9.-]{0,198}$/i.test(raw) ? raw.toLowerCase().replace(/^www\./, '') : null;
  }
}

/**
 * Map the first-party source fields to one channel. Known sources keep a
 * stable name; any other named source becomes a short slug; unsourced rows
 * stay 'website' (GR-08).
 */
export function enquiryChannel(input: {
  source?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  referrer?: string | null;
}): string {
  const raw = [input.utm_source, input.source].map((value) => clean(value).toLowerCase()).find(Boolean) ?? '';
  const medium = clean(input.utm_medium).toLowerCase();
  const host = referrerHost(input.referrer) ?? '';
  if (!raw && !medium && !host) return 'website';
  const joined = `${raw} ${medium} ${host}`;
  if (/google|adwords|gclid/.test(joined)) return 'google';
  if (/instagram|\big\b/.test(joined)) return 'instagram';
  if (/facebook|meta\.com|\bmeta\b/.test(joined)) return 'facebook';
  if (/pinterest/.test(joined)) return 'pinterest';
  if (/houzz/.test(joined)) return 'houzz';
  if (/bing|microsoft/.test(joined)) return 'bing';
  if (/linkedin/.test(joined)) return 'linkedin';
  if (/tiktok/.test(joined)) return 'tiktok';
  if (/newsletter/.test(joined)) return 'newsletter';
  if (/email/.test(joined)) return 'email';
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (slug) return slug;
  return host ? 'referral' : 'website';
}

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
    notify,
    channel: enquiryChannel({ source: row.source, utm_source: row.utm_source, utm_medium: row.utm_medium, referrer: row.referrer }),
    source: cleanField(row.utm_source ?? row.source, 80),
    utm_source: cleanField(row.utm_source, 80),
    utm_medium: cleanField(row.utm_medium, 80),
    utm_campaign: cleanField(row.utm_campaign, 120),
    utm_content: cleanField(row.utm_content, 120),
    utm_term: cleanField(row.utm_term, 120),
    referrer: referrerHost(row.referrer)
  });
  for (const row of scanned) add(row, false);
  for (const row of latest.slice(0, enquiryScanLimit)) add(row, true);
  return { rows: [...rows.values()], scanned: scanned.length, remaining, next: remaining ? scanned.at(-1)!.id : null };
}
