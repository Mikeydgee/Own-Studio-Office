import { lookup } from 'node:dns/promises';
import { webhookEndpointProblem } from './webhook-events.ts';

export type WebhookResolver = (hostname: string) => Promise<string[]>;

export const systemWebhookResolver: WebhookResolver = async (hostname) => {
  const rows = await lookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => row.address);
};

function parseIpv4(value: string): number[] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const number = Number(part);
    if (number > 255) return null;
    numbers.push(number);
  }
  return numbers;
}

function ipv4Public(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function parseIpv6(value: string): number[] | null {
  if (!value.includes(':')) return null;
  let text = value;
  const embedded = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (embedded) {
    const octets = parseIpv4(embedded[1]);
    if (!octets) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, -embedded[1].length)}${high}:${low}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string) => part
    ? part.split(':').map((group) => /^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN)
    : [];
  const left = parsePart(halves[0] ?? '');
  const right = halves.length === 2 ? parsePart(halves[1] ?? '') : [];
  if ([...left, ...right].some((group) => !Number.isFinite(group))) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function ipv6Public(groups: number[]): boolean {
  if (groups.every((group) => group === 0)) return false;
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return false;
  if ((groups[0] & 0xfe00) === 0xfc00) return false;
  if ((groups[0] & 0xffc0) === 0xfe80) return false;
  if ((groups[0] & 0xff00) === 0xff00) return false;
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return false;
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) return false;
  if (groups[0] === 0x2002) return false;
  if (groups[0] === 0x2001 && groups[1] === 0x0000) return false;
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) addresses.
  if (groups.slice(0, 5).every((group) => group === 0) && (groups[5] === 0xffff || groups[5] === 0)) {
    if (groups[5] === 0 && groups[6] === 0 && groups[7] <= 1) return false;
    return ipv4Public([groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]);
  }
  return true;
}

/** True only for globally routable IPv4 and IPv6 addresses. */
export function isPublicAddress(value: string): boolean {
  const host = value.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const v4 = parseIpv4(host);
  if (v4) return ipv4Public(v4);
  const v6 = parseIpv6(host);
  if (v6) return ipv6Public(v6);
  return false;
}

function blockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
    || host.endsWith('.internal') || host.endsWith('.home.arpa') || host === 'metadata.google.internal';
}

export type WebhookTargetResult =
  | { ok: true; url: URL; addresses: string[]; allowLocal: boolean }
  | { ok: false; problem: string };

/**
 * SEC-01: check the endpoint again at send time, including every address the
 * hostname resolves to. Static URL checks on save are not enough. The checked
 * addresses are returned so the sender can pin the connection to them.
 */
export async function resolveWebhookTarget(
  value: string,
  allowLocal: boolean,
  resolver: WebhookResolver = systemWebhookResolver
): Promise<WebhookTargetResult> {
  const problem = webhookEndpointProblem(value, allowLocal);
  if (problem) return { ok: false, problem };
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, problem: 'Enter a complete http:// or https:// webhook URL.' };
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const literalV4 = parseIpv4(host);
  const literalV6 = parseIpv6(host);
  const localNameAllowed = allowLocal && (host === 'localhost' || host.endsWith('.localhost'));
  const localLiteralAllowed = allowLocal && ((literalV4 !== null && !ipv4Public(literalV4))
    || (literalV6 !== null && !ipv6Public(literalV6)));
  if (!localNameAllowed && !localLiteralAllowed && blockedHostname(host)) {
    return { ok: false, problem: 'Use a public webhook receiver in production.' };
  }
  let addresses: string[];
  if (literalV4 || literalV6) addresses = [host];
  else {
    try {
      addresses = await resolver(host);
    } catch {
      if (localNameAllowed) addresses = host === 'localhost' ? ['127.0.0.1', '::1'] : ['127.0.0.1'];
      else return { ok: false, problem: 'The webhook receiver address could not be checked.' };
    }
  }
  if (!Array.isArray(addresses) || !addresses.length) {
    if (localNameAllowed) addresses = ['127.0.0.1'];
    else return { ok: false, problem: 'The webhook receiver address could not be checked.' };
  }
  if (!localNameAllowed && !localLiteralAllowed && addresses.some((address) => !isPublicAddress(address))) {
    return { ok: false, problem: 'Use a public webhook receiver in production.' };
  }
  return { ok: true, url, addresses, allowLocal };
}

export async function webhookTargetProblem(
  value: string,
  allowLocal: boolean,
  resolver: WebhookResolver = systemWebhookResolver
): Promise<string | null> {
  const result = await resolveWebhookTarget(value, allowLocal, resolver);
  return result.ok ? null : result.problem;
}
