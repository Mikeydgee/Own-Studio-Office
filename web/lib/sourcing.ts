import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';

export const sourcingStatuses = ['proposed', 'approved', 'declined', 'ordered'] as const;
export type SourcingStatus = (typeof sourcingStatuses)[number];

export interface SourcingItem {
  id: string;
  project_id: string;
  room: string;
  title: string;
  url: string;
  image_url: string | null;
  supplier: string | null;
  price_pence: number | null;
  lead_time: string | null;
  status: SourcingStatus;
  order_ref: string | null;
  client_note: string | null;
  decided_at: string | null;
  decided_by_name: string | null;
  created_at: string;
}

export interface SourcingProject {
  id: string;
  title: string;
}

export interface ProductMetadata {
  title: string;
  imageUrl: string | null;
  supplier: string | null;
  pricePence: number | null;
}

export const sourcingStatusLabel: Record<SourcingStatus, string> = {
  proposed: 'Proposed',
  approved: 'Approved',
  declined: 'Declined',
  ordered: 'Ordered'
};

export function shareToken() {
  return randomBytes(32).toString('base64url');
}

export function formatSourcingPrice(pence: number | null) {
  return pence === null
    ? 'Price to confirm'
    : new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
}

function isPrivateIpv4(host: string) {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const numbers = parts.map(Number);
  if (numbers.some((part) => part > 255)) return true;
  const [a, b] = numbers;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 203 && b === 0);
}

export function isPrivateHost(hostname: string) {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host === 'localhost.localdomain' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa') ||
      host === 'metadata.google.internal') return true;
  if (host.startsWith('::ffff:')) return isPrivateIpv4(host.slice(7));
  if (host === '::' || host === '::1') return true;
  if (host.startsWith('fc') || host.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(host)) return true;
  return isPrivateIpv4(host);
}

export function safeProductUrl(value: string) {
  const text = value.trim();
  if (!text || text.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname;
  const ipv6 = host.startsWith('[');
  if (!host || (!ipv6 && !host.includes('.')) || isPrivateHost(host)) return null;
  url.hash = '';
  return url.href;
}

function decodeEntities(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function cleanText(value: string) {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attribute(tag: string, name: string) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? decodeEntities(match[1] ?? match[2] ?? '') : null;
}

function metaContent(html: string, key: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = attribute(tag, 'property') ?? attribute(tag, 'name');
    if (name?.trim().toLowerCase() === key.toLowerCase()) return attribute(tag, 'content');
  }
  return null;
}

function productJson(html: string) {
  for (const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const found = findProduct(JSON.parse(match[1]), 0);
      if (found) return found;
    } catch {
      // Ignore a broken block and try the next one.
    }
  }
  return null;
}

function findProduct(value: unknown, depth: number): Record<string, unknown> | null {
  if (depth > 5 || !value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = findProduct(child, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const object = value as Record<string, unknown>;
  const type = object['@type'];
  const types = Array.isArray(type) ? type : [type];
  if (types.some((entry) => typeof entry === 'string' && entry.toLowerCase() === 'product')) return object;
  if (object['@graph']) return findProduct(object['@graph'], depth + 1);
  return null;
}

function jsonText(value: unknown) {
  if (typeof value === 'string') return cleanText(value);
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    if (typeof object.name === 'string') return cleanText(object.name);
    if (typeof object.url === 'string') return object.url.trim();
  }
  return null;
}

function jsonImage(value: unknown, base: string) {
  const raw = Array.isArray(value) ? value[0] : value;
  return assetUrl(typeof raw === 'string' ? raw : jsonText(raw), base);
}

function assetUrl(raw: string | null, base: string) {
  if (!raw) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' || isPrivateHost(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function jsonOffer(product: Record<string, unknown>) {
  const offers = Array.isArray(product.offers) ? product.offers[0] : product.offers;
  if (!offers || typeof offers !== 'object') return null;
  const offer = offers as Record<string, unknown>;
  const price = offer.price ?? offer.lowPrice;
  const currency = offer.priceCurrency;
  return {
    price: typeof price === 'number' ? String(price) : typeof price === 'string' ? price : null,
    currency: typeof currency === 'string' ? currency : null
  };
}

export function priceToPence(raw: string | null | undefined, currency?: string | null) {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;
  const pounds = text.includes('£');
  const code = (currency ?? '').trim().toUpperCase();
  if (code && code !== 'GBP' && code !== '£') return null;
  if (!code && !pounds) return null;
  const number = text.replace(/[£,\s]|GBP/gi, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(number)) return null;
  const [whole, fraction = ''] = number.split('.');
  const pence = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(pence) && pence <= 100_000_000 ? pence : null;
}

export function parseProductPage(html: string, pageUrl: string): ProductMetadata {
  const json = productJson(html);
  const jsonOfferValue = json ? jsonOffer(json) : null;
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const title = cleanText(
    metaContent(html, 'og:title') ?? metaContent(html, 'twitter:title') ??
    (json && typeof json.name === 'string' ? json.name : null) ?? titleTag ?? ''
  ).slice(0, 160);
  const image = assetUrl(
    metaContent(html, 'og:image') ?? metaContent(html, 'twitter:image') ??
    (json ? jsonImage(json.image, pageUrl) : null), pageUrl
  );
  const site = cleanText(metaContent(html, 'og:site_name') ?? (json ? jsonText(json.brand) ?? '' : ''));
  const host = (() => {
    try { return new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { return ''; }
  })();
  const supplier = (site || host || null)?.slice(0, 160) || null;
  const ogPrice = metaContent(html, 'product:price:amount');
  const ogCurrency = metaContent(html, 'product:price:currency');
  const pricePence = ogPrice
    ? priceToPence(ogPrice, ogCurrency)
    : jsonOfferValue
      ? priceToPence(jsonOfferValue.price, jsonOfferValue.currency)
      : null;
  return { title, imageUrl: image, supplier, pricePence };
}

export class SourcingReadError extends Error {}

async function assertPublicHost(hostname: string) {
  if (isPrivateHost(hostname)) throw new SourcingReadError('This link is not a public product page.');
  let addresses;
  try {
    addresses = await lookup(hostname.replace(/^\[|\]$/g, ''), { all: true, verbatim: true });
  } catch {
    throw new SourcingReadError('The product page could not be found.');
  }
  if (!addresses.length || addresses.some(({ address }) => isPrivateHost(address))) {
    throw new SourcingReadError('This link is not a public product page.');
  }
}

export async function readProductPage(value: string): Promise<ProductMetadata> {
  let current = safeProductUrl(value);
  if (!current) throw new SourcingReadError('Enter a public HTTPS product link.');
  for (let hop = 0; hop < 4; hop += 1) {
    const page: URL = new URL(current);
    await assertPublicHost(page.hostname);
    let response: Response;
    try {
      response = await fetch(page, {
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
        headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Own. Studio Desk sourcing/1.0' }
      });
    } catch {
      throw new SourcingReadError('The product page could not be read.');
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      let next: string | null = null;
      try {
        next = location ? safeProductUrl(new URL(location, page).href) : null;
      } catch {
        next = null;
      }
      current = next;
      if (!current) throw new SourcingReadError('The product page redirected to an unsafe link.');
      continue;
    }
    if (!response.ok) throw new SourcingReadError('The product page could not be read.');
    if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) {
      throw new SourcingReadError('That link is not a product page.');
    }
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > 600_000) throw new SourcingReadError('That page is too large to read.');
    const html = (await response.text()).slice(0, 600_000);
    return parseProductPage(html, page.href);
  }
  throw new SourcingReadError('The product page redirected too many times.');
}
