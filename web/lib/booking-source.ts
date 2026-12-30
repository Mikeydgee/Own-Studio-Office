// First-touch source capture for the public booking page. Everything kept here
// is a short, lower-case label: campaign names, opaque codes and a channel from
// the Growth allowlist. Names, emails, phone numbers, full URLs and query
// strings are never stored.

import { takeAuthAttempt } from './auth-throttle.ts';

type ThrottleRpc = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Hashed IP and email booking limits. Both run before any closure read, row
 * write or calendar call. A throttle outage fails open (as other limits do).
 */
export async function guardBooking(db: ThrottleRpc, ip: string, email: string): Promise<'allowed' | 'limited'> {
  const byIp = await takeAuthAttempt(db, 'booking', ip);
  if (byIp === 'limited') return 'limited';
  const byEmail = await takeAuthAttempt(db, 'bookingEmail', email.trim().toLowerCase() || 'missing');
  if (byEmail === 'limited') return 'limited';
  return 'allowed';
}

export const GROWTH_CHANNELS = [
  'website', 'instagram', 'pinterest', 'facebook', 'linkedin',
  'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other'
] as const;
export type GrowthChannel = (typeof GROWTH_CHANNELS)[number];

export const BOOKING_LIMIT_MESSAGE = 'Too many booking requests just now. Please wait a few minutes and try again, or email desk@ownsupport.co.uk.';
export const BOOKING_SOURCE_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'campaign_code'] as const;

/** Lower-case token of letters, digits, dot, underscore and hyphen, max 60 chars. */
export function normaliseSourceToken(value: unknown, max = 60): string {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, max)
    .replace(/[-.]+$/g, '');
}

/** Hostname only from a referrer; strips scheme, path, query and leading www. */
export function referrerHost(referrer: unknown): string {
  if (typeof referrer !== 'string' || !referrer.trim()) return '';
  try {
    const url = new URL(referrer.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.hostname.toLowerCase().replace(/^www\./, '').slice(0, 80);
  } catch {
    return '';
  }
}

function channelForToken(token: string): GrowthChannel | '' {
  if (!token) return '';
  const compact = token.replace(/[._-]+/g, '');
  if (GROWTH_CHANNELS.includes(token as GrowthChannel)) return token as GrowthChannel;
  if (compact === 'website' || compact === 'web' || compact === 'direct') return 'website';
  if (['instagram', 'ig'].includes(compact)) return 'instagram';
  if (compact === 'pinterest') return 'pinterest';
  if (['facebook', 'fb', 'meta'].includes(compact)) return 'facebook';
  if (compact === 'linkedin') return 'linkedin';
  if (compact === 'tiktok') return 'tiktok';
  if (['google', 'googleads', 'adwords', 'googlesearch', 'cpc', 'organic'].includes(compact)) return 'google';
  if (['referral', 'referrer', 'refer', 'partner'].includes(compact)) return 'referral';
  if (['repeatclient', 'returning', 'repeat'].includes(compact)) return 'repeat_client';
  if (['email', 'newsletter', 'mail'].includes(compact)) return 'email';
  if (compact === 'event') return 'event';
  return '';
}

export function channelForReferrer(host: string): GrowthChannel {
  if (!host) return 'website';
  if (host === 'own-id.co.uk' || host.endsWith('.own-id.co.uk')) return 'website';
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'google';
  if (/(^|\.)instagram\.com$/.test(host)) return 'instagram';
  if (/(^|\.)pinterest\.[a-z.]+$/.test(host)) return 'pinterest';
  if (/(^|\.)(facebook\.com|fb\.com)$/.test(host)) return 'facebook';
  if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
  if (/(^|\.)tiktok\.com$/.test(host)) return 'tiktok';
  return 'referral';
}

export interface BookingSourceInput {
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
  campaignCode?: unknown;
  referrer?: unknown;
}

export interface BookingSource {
  channel: GrowthChannel;
  campaign: string;
  ref: string;
  medium: string;
  referrerHost: string;
  summary: string;
}

/** Resolve the non-PII source fields sent with a booking form. */
export function parseBookingSource(input: BookingSourceInput): BookingSource {
  const utmSource = normaliseSourceToken(input.utmSource);
  const medium = normaliseSourceToken(input.utmMedium, 40);
  const campaign = normaliseSourceToken(input.utmCampaign);
  const ref = normaliseSourceToken(input.campaignCode);
  const host = referrerHost(input.referrer);
  let channel: GrowthChannel | '' = channelForToken(utmSource);
  if (!channel) channel = utmSource ? 'other' : channelForReferrer(host);
  const parts = ['Web booking', channel];
  if (campaign) parts.push(`campaign ${campaign}`);
  if (ref) parts.push(`ref ${ref}`);
  if (medium && medium !== campaign) parts.push(`via ${medium}`);
  if (!utmSource && host) parts.push(`from ${host}`);
  const summary = parts.join(' · ').slice(0, 200).replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'Web booking';
  return { channel, campaign, ref, medium, referrerHost: host, summary };
}

/** Hidden inputs embedded on /book. Values are sanitised before they reach HTML. */
export function bookingSourceFieldsFromSearch(params: Record<string, string | string[] | undefined>) {
  const pick = (name: string) => {
    const value = params[name];
    return normaliseSourceToken(Array.isArray(value) ? value[0] : value);
  };
  // Opaque campaign codes arrive as ?code=c_…, ?c=c_… or ?c_=c_….
  const code = pick('code') || pick('c') || pick('c_');
  return {
    utmSource: pick('utm_source'),
    utmMedium: pick('utm_medium'),
    utmCampaign: pick('utm_campaign'),
    campaignCode: code
  };
}

export function bookingSourceFromForm(form: {
  get: (name: string) => unknown;
}, referrer: string | null | undefined): BookingSource {
  const read = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  return parseBookingSource({
    utmSource: read('utm_source'),
    utmMedium: read('utm_medium'),
    utmCampaign: read('utm_campaign'),
    campaignCode: read('campaign_code'),
    referrer
  });
}

export function bookingSourceColumns(source: BookingSource) {
  return {
    source_channel: source.channel,
    source_campaign: source.campaign || null,
    source_ref: source.ref || null
  };
}

export interface BookingLeadInput {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: 'consultation' | 'site_visit';
  notes: string | null;
  startsAt: string;
}

export interface BookingLeadRows {
  enquiry: {
    id: string; reference: string; contact_name: string; email: string; phone: string | null;
    enquiry_type: string; brief: string | null; status: string; received_at: string; account_match: string;
  };
  opportunity: {
    source_enquiry_id: string; name: string; channel: GrowthChannel; stage: string;
    contact_name: string; source_note: string;
  };
  bookingUpdate: {
    enquiry_id: string; source_channel: GrowthChannel; source_campaign: string | null; source_ref: string | null;
  };
}

export function bookingReference(id: string) {
  return `WEB-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/**
 * Build the linked Growth lead rows for a saved booking. The enquiry snapshot
 * uses the booking id as its own id so the link is idempotent and needs no
 * second lookup; F28 then counts this booking as a consultation.
 */
export function buildBookingLead(input: BookingLeadInput, source: BookingSource, now = new Date()): BookingLeadRows {
  const id = input.id.trim();
  const name = input.name.trim().slice(0, 120);
  const kindLabel = input.kind === 'site_visit' ? 'Site visit' : 'Consultation';
  const notes = input.notes ? input.notes.trim().slice(0, 2000) : '';
  return {
    enquiry: {
      id,
      reference: bookingReference(id),
      contact_name: name,
      email: input.email.trim().toLowerCase(),
      phone: input.phone?.trim().slice(0, 40) || null,
      enquiry_type: `Booking: ${kindLabel}`,
      brief: notes || null,
      status: 'new',
      received_at: now.toISOString(),
      account_match: 'unavailable'
    },
    opportunity: {
      source_enquiry_id: id,
      name,
      channel: source.channel,
      stage: 'new',
      contact_name: name,
      source_note: source.summary.slice(0, 200)
    },
    bookingUpdate: {
      enquiry_id: id,
      source_channel: source.channel,
      source_campaign: source.campaign || null,
      source_ref: source.ref || null
    }
  };
}
