import { createHash } from 'node:crypto';
import { ACCESS_FAILURE_KINDS, ACCESS_FAILURE_LABELS, type AccessFailureKind } from './accounts.ts';

export { ACCESS_FAILURE_KINDS, ACCESS_FAILURE_LABELS };
export type { AccessFailureKind };

/**
 * Stable email bucket for failure counts. The raw address is never stored in
 * the failure table, only this 40-character SHA-256 prefix of the trimmed,
 * lower-case address. Empty input returns null so nothing is stored.
 */
export function emailHash(email: string | null | undefined): string | null {
  const value = (email ?? '').trim().toLowerCase();
  if (!value) return null;
  return createHash('sha256').update(value).digest('hex').slice(0, 40);
}

export function ipHash(ip: string | null | undefined): string | null {
  const value = (ip ?? '').trim();
  if (!value || value === 'unknown') return null;
  return createHash('sha256').update(`ip:${value}`).digest('hex').slice(0, 40);
}

/**
 * Record one failed access attempt through the service-only RPC. It never
 * throws and never blocks the sign-in response. Safe to call from server
 * actions and the member gate only.
 */
export async function recordAccessFailure(input: {
  email?: string | null;
  userId?: string | null;
  kind: AccessFailureKind;
  ip?: string | null;
}): Promise<boolean> {
  try {
    const hash = emailHash(input.email);
    if (!hash) return false;
    const { systemClient } = await import('./supabase');
    const { error } = await systemClient().rpc('studio_access_failure_record', {
      p_email_hash: hash,
      p_kind: input.kind,
      p_ip_hash: ipHash(input.ip),
      p_user: input.userId ?? null
    });
    return !error;
  } catch {
    return false;
  }
}
