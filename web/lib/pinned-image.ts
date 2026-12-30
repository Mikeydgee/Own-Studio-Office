import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isPublicAddress } from './client-portal.ts';

export const PHOTO_MAX_BYTES = 5_000_000;
export const PHOTO_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

export type ResolvedAddress = { address: string; family?: number };

export type PinnedResponse = {
  statusCode?: number;
  headers: Record<string, string | string[] | undefined>;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  destroy: () => void;
  complete?: boolean;
};

export type PinnedRequest = {
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  end: () => void;
};

export type FetchPublicImageDeps = {
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  request?: (
    url: URL,
    options: Record<string, unknown>,
    onResponse: (response: PinnedResponse) => void
  ) => PinnedRequest;
  timeoutMs?: number;
  maxBytes?: number;
};

/**
 * A `lookup` callback that always returns the one address that was already
 * validated, so the socket cannot be re-pointed by a second DNS answer
 * (DNS rebinding between the check and the connection).
 */
export function createPinnedLookup(address: string, family: 4 | 6) {
  return (_hostname: string, options: unknown, callback: (...args: unknown[]) => void) => {
    if (options && typeof options === 'object' && (options as { all?: boolean }).all) {
      callback(null, [{ address, family }]);
    } else {
      callback(null, address, family);
    }
  };
}

/** Read a stream up to maxBytes, aborting the response as soon as it exceeds the cap. */
export function readCappedBody(
  response: PinnedResponse,
  maxBytes: number,
  done: (bytes: Buffer | null) => void
) {
  const declared = Number(response.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    response.destroy();
    done(null);
    return;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let settled = false;
  const finish = (value: Buffer | null) => {
    if (settled) return;
    settled = true;
    done(value);
  };
  response.on('data', (...args: unknown[]) => {
    if (settled) return;
    const chunk = args[0] as Buffer | Uint8Array | string;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.byteLength;
    if (total > maxBytes) {
      response.destroy();
      finish(null);
      return;
    }
    chunks.push(buffer);
  });
  response.on('end', () => {
    if (settled) return;
    if (response.complete === false || total === 0 || total > maxBytes) finish(null);
    else finish(Buffer.concat(chunks, total));
  });
  response.on('aborted', () => finish(null));
  response.on('error', () => finish(null));
}

/**
 * Fetch an image from a public HTTPS URL. DNS is resolved once, every answer
 * must be public, and the connection is pinned to the first validated address
 * through a custom lookup. Redirects are not followed, non-image responses
 * are rejected, and bodies over maxBytes are aborted while streaming.
 */
export async function fetchPublicImage(
  rawUrl: string,
  deps: FetchPublicImageDeps = {}
): Promise<{ bytes: Buffer; type: string } | null> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;

  const resolveAddresses = deps.resolve ??
    ((hostname: string) => dnsLookup(hostname, { all: true, verbatim: true }));
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolveAddresses(url.hostname);
  } catch {
    return null;
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) return null;

  const pinned = addresses[0];
  const family: 4 | 6 = pinned.family === 6 || pinned.address.includes(':') ? 6 : 4;
  const maxBytes = deps.maxBytes ?? PHOTO_MAX_BYTES;
  const timeoutMs = deps.timeoutMs ?? 8000;
  const requester = deps.request ?? ((target, options, onResponse) =>
    httpsRequest(target, options, (response) => onResponse(response as unknown as PinnedResponse)) as unknown as PinnedRequest);

  return await new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value: { bytes: Buffer; type: string } | null) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    try {
      const req = requester(url, {
        method: 'GET',
        lookup: createPinnedLookup(pinned.address, family),
        headers: {
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif',
          'user-agent': 'OwnStudioDesk/1.0'
        },
        signal: AbortSignal.timeout(timeoutMs)
      }, (response) => {
        const status = response.statusCode ?? 0;
        const type = String(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (status < 200 || status >= 300 || !PHOTO_IMAGE_TYPES.has(type)) {
          response.destroy();
          finish(null);
          return;
        }
        readCappedBody(response, maxBytes, (bytes) => {
          finish(bytes ? { bytes, type } : null);
        });
      });
      req.on('error', () => finish(null));
      req.end();
    } catch {
      finish(null);
    }
  });
}
