import { createHash } from 'node:crypto';

export const BOOKING_THROTTLE = {
  ipLimit: 10,
  ipWindowSeconds: 600,
  emailLimit: 4,
  emailWindowSeconds: 3_600,
  pendingLimit: 3,
  pendingWindowHours: 24
} as const;

export interface BookingThrottleDb {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{
    data: unknown;
    error: unknown;
  }>;
}

export interface PendingCountDb {
  from: (table: string) => any;
}

/** Hash one caller value into a short throttle bucket. No raw address is kept. */
export function bookingThrottleBucket(scope: 'ip' | 'email', value: string) {
  const clean = value.trim().toLowerCase();
  const digest = createHash('sha256').update(`booking:${scope}:${clean}`).digest('hex');
  return `booking-${scope}-${digest}`.slice(0, 128);
}

/** Read the caller address from proxy headers without storing it. */
export function bookingClientIp(read: (name: string) => string | null): string {
  const forwarded = read('x-forwarded-for') ?? '';
  const first = forwarded.split(',')[0]?.trim();
  if (first && first.length <= 64) return first;
  const real = (read('x-real-ip') ?? '').trim();
  return real && real.length <= 64 ? real : 'unknown';
}

/**
 * Take one attempt from the IP and email buckets. A refused attempt or a
 * throttle error blocks the write, so abuse protection cannot fail open.
 */
export async function takeBookingAttempt(
  db: BookingThrottleDb, input: { ip: string; email: string }
): Promise<boolean> {
  const buckets = [
    {
      bucket: bookingThrottleBucket('ip', input.ip || 'unknown'),
      limit: BOOKING_THROTTLE.ipLimit,
      window: BOOKING_THROTTLE.ipWindowSeconds
    },
    {
      bucket: bookingThrottleBucket('email', input.email || 'unknown'),
      limit: BOOKING_THROTTLE.emailLimit,
      window: BOOKING_THROTTLE.emailWindowSeconds
    }
  ];
  for (const item of buckets) {
    try {
      const { data, error } = await db.rpc('studio_auth_throttle_take', {
        p_bucket: item.bucket,
        p_limit: item.limit,
        p_window_seconds: item.window
      });
      if (error || data !== true) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Result of the pending-request cap check: a full cap and a failed count stay distinct. */
export type PendingBookingRoom = 'ok' | 'limit' | 'unavailable';

/**
 * A small cap on pending requests per email stops a flood of open requests.
 * A failed count blocks the write, so abuse protection cannot fail open.
 */
export async function pendingBookingRoom(
  db: PendingCountDb, email: string, now = new Date()
): Promise<PendingBookingRoom> {
  const since = new Date(now.getTime() - BOOKING_THROTTLE.pendingWindowHours * 3_600_000).toISOString();
  try {
    const { count, error } = await db.from('studio_bookings')
      .select('id', { count: 'exact', head: true })
      .eq('email', email.trim().toLowerCase())
      .eq('status', 'pending')
      .gte('created_at', since);
    if (error || typeof count !== 'number') return 'unavailable';
    return count < BOOKING_THROTTLE.pendingLimit ? 'ok' : 'limit';
  } catch {
    return 'unavailable';
  }
}
