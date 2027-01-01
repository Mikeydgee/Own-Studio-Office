import { createHash } from 'node:crypto';

export const AUTH_LIMITS = {
  emailRequest: { limit: 5, windowSeconds: 600 },
  emailVerify: { limit: 10, windowSeconds: 600 },
  mfaVerify: { limit: 10, windowSeconds: 600 },
  mfaEnroll: { limit: 10, windowSeconds: 600 },
  passkeyOptions: { limit: 20, windowSeconds: 600 },
  passkeyVerify: { limit: 20, windowSeconds: 600 },
  booking: { limit: 10, windowSeconds: 600 },
  bookingEmail: { limit: 5, windowSeconds: 600 },
  webEvent: { limit: 120, windowSeconds: 600 }
} as const;

export type AuthAction = keyof typeof AUTH_LIMITS;

type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** A stable bucket id from a hash of the address and action. Never stores the raw address. */
export function throttleBucket(address: string | null | undefined, action: AuthAction) {
  const value = `${action}:${(address ?? '').trim().toLowerCase() || 'unknown'}`;
  return createHash('sha256').update(value).digest('hex').slice(0, 40);
}

export function clientAddress(get: (name: string) => string | null | undefined) {
  const forwarded = get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || get('x-real-ip')?.trim() || 'unknown';
}

/** Count one attempt. Returns limited only on a real over-limit answer; errors fail open. */
export async function takeAuthAttempt(
  db: RpcClient,
  action: AuthAction,
  address: string | null | undefined
): Promise<'allowed' | 'limited' | 'unavailable'> {
  const { limit, windowSeconds } = AUTH_LIMITS[action];
  try {
    const { data, error } = await db.rpc('studio_auth_throttle_take', {
      p_bucket: throttleBucket(address, action),
      p_limit: limit,
      p_window_seconds: windowSeconds
    });
    if (error) return 'unavailable';
    return data === false ? 'limited' : 'allowed';
  } catch {
    return 'unavailable';
  }
}

export function turnstileConfigured(secret = process.env.TURNSTILE_SECRET_KEY) {
  return Boolean(secret && secret.trim());
}

export async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp?: string
): Promise<boolean> {
  if (!token.trim()) return false;
  try {
    const form = new URLSearchParams({ secret, response: token.trim() });
    if (remoteIp && remoteIp !== 'unknown') form.set('remoteip', remoteIp);
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return false;
    const result = await response.json() as { success?: boolean };
    return result.success === true;
  } catch {
    return false;
  }
}

export const THROTTLE_MESSAGE = 'Too many attempts. Wait a few minutes and try again.';
