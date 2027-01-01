import 'server-only';
import { headers } from 'next/headers';
import { bookingManagePath, newBookingToken } from './booking-token.ts';
import { ensureBookingManageToken, issueBookingManageToken, type BookingWorkflowRow } from './booking-workflow.ts';

function configuredOrigin() {
  const value = process.env.STUDIO_DESK_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {
    // Fall back to the request headers.
  }
  return null;
}

/** The public origin used in secure client links. */
export async function requestOrigin() {
  const configured = configuredOrigin();
  if (configured) return configured;
  const values = await headers();
  // A browser action carries the public page origin. The proxy host can be an
  // internal address, so prefer the origin or referer before the host header.
  for (const key of ['referer', 'origin']) {
    const value = values.get(key);
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
    } catch {
      // Try the next header.
    }
  }
  const host = (values.get('x-forwarded-host') ?? values.get('host') ?? '').split(',')[0].trim().toLowerCase();
  const proto = (values.get('x-forwarded-proto') ?? 'http').split(',')[0].trim().toLowerCase();
  if (!/^[a-z0-9.-]+(?::\d+)?$/.test(host)) return null;
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

/**
 * A client manage link for a preview. It does not touch the database. The raw
 * token travels with the approved form so the queued email carries the exact
 * link that was approved.
 */
export function bookingPreviewManageUrl(origin: string, token = newBookingToken()) {
  const path = bookingManagePath(token);
  return path ? { url: `${origin}${path}`, token } : null;
}

/** A secure client manage link for this booking, storing the approved token when supplied. */
export async function bookingManageUrl(
  row: Pick<BookingWorkflowRow, 'id' | 'manage_token' | 'manage_token_expires_at'>,
  origin?: string | null,
  rawToken?: string | null
) {
  const resolved = origin ?? await requestOrigin();
  if (!resolved) return null;
  const token = rawToken ? await issueBookingManageToken(row.id, rawToken) : await ensureBookingManageToken(row);
  if (!token) return null;
  const path = bookingManagePath(token);
  return path ? `${resolved}${path}` : null;
}
