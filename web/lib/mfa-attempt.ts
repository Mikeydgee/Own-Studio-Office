import { takeAuthAttempt } from './auth-throttle.ts';

export const MFA_LIMIT_MESSAGE = 'Too many attempts. Wait a few minutes and try again.';

type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Gate an authenticator verify/enroll provider call behind a hashed
 * uid+IP throttle bucket. The bucket is a SHA-256 hash; the raw user id and IP
 * never reach the throttle table. Fails closed if the throttle is unavailable.
 */
export async function withMfaThrottle<T>(
  db: RpcClient,
  action: 'mfaVerify' | 'mfaEnroll',
  uid: string,
  ip: string,
  run: () => Promise<T>
): Promise<{ ran: true; value: T } | { ran: false; outcome: 'limited' | 'unavailable' }> {
  const outcome = await takeAuthAttempt(db, action, `${uid}:${ip}`);
  if (outcome !== 'allowed') return { ran: false, outcome };
  return { ran: true, value: await run() };
}
