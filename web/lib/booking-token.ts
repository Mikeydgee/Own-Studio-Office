import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// The raw token is stored on the booking and used by the token-scoped RPCs.
// The public link adds a server-only HMAC signature, so a modified token is
// refused before any database lookup.
export function bookingLinkSecret() {
  return (process.env.STUDIO_BOOKING_LINK_SECRET || process.env.SUPABASE_SECRET_KEY || '').trim();
}

export function newBookingToken() {
  return randomBytes(32).toString('hex');
}

export function bookingTokenSignature(raw: string, secret = bookingLinkSecret()) {
  if (!secret || !raw) return '';
  return createHmac('sha256', secret).update(raw).digest('base64url');
}

export function signedBookingToken(raw: string, secret = bookingLinkSecret()) {
  const signature = bookingTokenSignature(raw, secret);
  return signature ? `${raw}.${signature}` : '';
}

export function verifyBookingToken(token: string, secret = bookingLinkSecret()): string | null {
  if (!secret || !token) return null;
  const clean = token.trim();
  const split = clean.lastIndexOf('.');
  if (split < 1) return null;
  const raw = clean.slice(0, split);
  const signature = clean.slice(split + 1);
  if (!/^[a-f0-9]{64}$/i.test(raw) || !signature) return null;
  const expected = bookingTokenSignature(raw, secret);
  if (!expected) return null;
  const provided = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  return provided.length === wanted.length && timingSafeEqual(provided, wanted) ? raw : null;
}

export function bookingManagePath(raw: string) {
  const token = signedBookingToken(raw);
  return token ? `/booking/${token}` : null;
}
