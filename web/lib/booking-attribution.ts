/**
 * J-19 / GR-06: booking source capture.
 * Store only sanitised first-touch values. Never store a raw referrer URL,
 * query string or personal data. Unknown sources fall back to `website`.
 */
export const BOOKING_CONSENT_VERSION = 'booking-consent-2026-12';

export const BOOKING_CHANNELS = [
  'website', 'instagram', 'pinterest', 'facebook', 'linkedin',
  'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other'
] as const;
export type BookingChannel = typeof BOOKING_CHANNELS[number];
export type BookingTouchKind = 'referral' | 'social' | 'search' | 'direct' | 'campaign' | 'event' | 'other';

export interface BookingSourceInput {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  referrer?: string | null;
  landingPath?: string | null;
}

export interface BookingAttribution {
  channel: BookingChannel;
  attributed: boolean;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  referrerHost: string | null;
  landingPath: string;
  touchKind: BookingTouchKind;
  sourceCode: string;
  note: string;
  stored: Record<string, string | null>;
}

export function cleanBookingValue(value: unknown, max = 80): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return clean || null;
}

export function bookingReferrerHost(value: unknown): string | null {
  const raw = cleanBookingValue(value, 500);
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/^www\./, '').replace(/\.$/, '') || null;
}

function channelFromToken(value: string | null): BookingChannel | null {
  if (!value) return null;
  const token = value.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!token) return null;
  if ((BOOKING_CHANNELS as readonly string[]).includes(token)) return token as BookingChannel;
  if (/google|adwords|adword|bing|search/.test(token)) return 'google';
  if (/instagram|^ig$/.test(token)) return 'instagram';
  if (/facebook|^fb$|meta/.test(token)) return 'facebook';
  if (/linkedin|^li$/.test(token)) return 'linkedin';
  if (/pinterest|^pin$/.test(token)) return 'pinterest';
  if (/tiktok/.test(token)) return 'tiktok';
  if (/email|newsletter|mailchimp|klaviyo|mailerlite|substack/.test(token)) return 'email';
  if (/referral|referrer|partner|recommend/.test(token)) return 'referral';
  if (/event|exhibition|fair/.test(token)) return 'event';
  if (/direct|website|organic|none/.test(token)) return 'website';
  return 'other';
}

function channelFromHost(host: string | null): BookingChannel | null {
  if (!host) return null;
  if (host === 'own-id.co.uk' || host.endsWith('.own-id.co.uk') ||
      host === 'own-studio-desk.vercel.app' || host === 'localhost') return 'website';
  if (/(^|\.)google\./.test(host) || host.endsWith('.bing.com') || host.endsWith('.search.yahoo.com')) return 'google';
  if (host.endsWith('instagram.com')) return 'instagram';
  if (host.endsWith('facebook.com') || host === 'l.facebook.com' || host === 'm.facebook.com') return 'facebook';
  if (host.endsWith('linkedin.com')) return 'linkedin';
  if (host.endsWith('pinterest.com') || host.endsWith('pin.it')) return 'pinterest';
  if (host.endsWith('tiktok.com')) return 'tiktok';
  return 'referral';
}

function channelFromMedium(medium: string | null): BookingChannel | null {
  if (!medium) return null;
  const token = medium.toLowerCase();
  if (/email|newsletter/.test(token)) return 'email';
  if (/event/.test(token)) return 'event';
  if (/referral/.test(token)) return 'referral';
  if (/cpc|ppc|paid|search/.test(token)) return 'google';
  if (/social|organic_social/.test(token)) return 'other';
  return channelFromToken(medium);
}

export function bookingTouchKindFor(channel: BookingChannel): BookingTouchKind {
  if (channel === 'google') return 'search';
  if (['instagram', 'pinterest', 'facebook', 'linkedin', 'tiktok'].includes(channel)) return 'social';
  if (channel === 'referral' || channel === 'repeat_client') return 'referral';
  if (channel === 'email') return 'campaign';
  if (channel === 'event') return 'event';
  if (channel === 'website') return 'direct';
  return 'other';
}

export function parseBookingAttribution(input: BookingSourceInput = {}, now: string | Date = new Date()): BookingAttribution {
  const source = cleanBookingValue(input.utmSource, 80);
  const medium = cleanBookingValue(input.utmMedium, 80);
  const campaign = cleanBookingValue(input.utmCampaign, 120);
  const content = cleanBookingValue(input.utmContent, 120);
  const term = cleanBookingValue(input.utmTerm, 120);
  const referrerHost = bookingReferrerHost(input.referrer);
  const landingPath = cleanBookingValue(input.landingPath, 200) ?? '/book';
  const channel = channelFromToken(source) ?? channelFromMedium(medium)
    ?? channelFromHost(referrerHost) ?? 'website';
  const attributed = Boolean(source || medium || campaign || content || term || referrerHost);
  const touchKind = bookingTouchKindFor(channel);
  const sourceCode = (source ?? referrerHost ?? channel).slice(0, 80);
  const parts = ['Booking', channel, source ?? referrerHost, medium, campaign].filter(Boolean) as string[];
  const note = parts.join(' · ').slice(0, 200);
  const nowIso = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  return {
    channel, attributed, source, medium, campaign, content, term, referrerHost, landingPath,
    touchKind, sourceCode, note,
    stored: {
      source_channel: channel,
      utm_source: source,
      utm_medium: medium,
      utm_campaign: campaign,
      utm_content: content,
      utm_term: term,
      referrer_host: referrerHost,
      landing_path: landingPath,
      first_touch_at: Number.isFinite(Date.parse(nowIso)) ? nowIso : new Date().toISOString()
    }
  };
}

/** Hidden form values for /book. Only the referrer origin is kept; the action sanitises it again. */
export function bookingAttributionFields(input: BookingSourceInput = {}) {
  const rawReferrer = cleanBookingValue(input.referrer, 500);
  let referrer = '';
  if (rawReferrer) {
    try {
      const url = new URL(rawReferrer);
      if (['http:', 'https:'].includes(url.protocol)) referrer = url.origin;
    } catch {
      referrer = '';
    }
  }
  return {
    utm_source: cleanBookingValue(input.utmSource, 80) ?? '',
    utm_medium: cleanBookingValue(input.utmMedium, 80) ?? '',
    utm_campaign: cleanBookingValue(input.utmCampaign, 120) ?? '',
    utm_content: cleanBookingValue(input.utmContent, 120) ?? '',
    utm_term: cleanBookingValue(input.utmTerm, 120) ?? '',
    referrer
  };
}

export function bookingLeadRow(input: {
  name: string;
  kind: 'consultation' | 'site_visit';
  startsAt: string;
  enquiryId: string;
  attribution: BookingAttribution;
  campaignId?: string | null;
  consentVersion?: string;
}) {
  const name = (cleanBookingValue(input.name, 120) ?? 'Booking').slice(0, 120);
  const label = input.kind === 'site_visit' ? 'site visit' : 'consultation';
  const startsAt = cleanBookingValue(input.startsAt, 40);
  const nextOn = startsAt && /^\d{4}-\d{2}-\d{2}/.test(startsAt) ? startsAt.slice(0, 10) : null;
  return {
    name,
    channel: input.attribution.channel,
    stage: 'new' as const,
    contact_name: name,
    source_note: (input.attribution.note || 'Booking · website').slice(0, 200),
    next_step: `Reply to the ${label} request`.slice(0, 300),
    next_on: nextOn,
    source_enquiry_id: input.enquiryId,
    campaign_id: input.campaignId ?? null
  };
}

export function bookingTouchRow(input: {
  enquiryId: string;
  attribution: BookingAttribution;
  campaignId?: string | null;
  observedAt: string;
}) {
  if (!input.attribution.attributed && !input.campaignId) return null;
  return {
    campaign_id: input.campaignId ?? null,
    channel: input.attribution.channel,
    enquiry_id: input.enquiryId,
    observed_at: input.observedAt,
    basis: 'first_touch' as const,
    kind: input.attribution.touchKind,
    source_code: input.attribution.sourceCode
  };
}
