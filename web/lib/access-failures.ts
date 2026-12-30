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

/** Repeated identical failures inside this window are counted once. */
export const FAILURE_DEDUPE_MS = 60_000;
const MAX_DEDUPE_KEYS = 5_000;
const recent = new Map<string, number>();

export type FailureInput = {
  email?: string | null;
  userId?: string | null;
  kind: AccessFailureKind;
  ip?: string | null;
  /** Stable bucket when no email is known, for example a passkey credential id. */
  subject?: string | null;
};

/** The failure bucket hash for one attempt. Uses the email when known, else the subject. */
export function failureHash(input: Pick<FailureInput, 'email' | 'subject'>) {
  return emailHash(input.email) ?? emailHash(input.subject);
}

/** A stable bucket for a failed passkey verification with no email address. */
export function passkeyFailureSubject(credential: unknown, challengeId: string) {
  const id = credential && typeof credential === 'object'
    ? String((credential as { id?: unknown }).id ?? '').trim().slice(0, 512)
    : '';
  return `passkey:${id || challengeId.slice(0, 128) || 'unknown'}`;
}

/**
 * Reserve the recording slot for this failure bucket. A burst of identical
 * failures (for example a disabled member reloading, or an anonymous caller
 * repeating a malformed code) records at most one row per minute, so the
 * failure table cannot be used for write amplification. Bounded memory.
 */
export function claimFailureSlot(input: FailureInput, now = Date.now()): string | null {
  const hash = failureHash(input);
  if (!hash) return null;
  const key = `${hash}:${input.kind}:${input.userId ?? ''}`;
  const last = recent.get(key);
  if (last !== undefined && now - last < FAILURE_DEDUPE_MS) return null;
  recent.delete(key);
  recent.set(key, now);
  if (recent.size > MAX_DEDUPE_KEYS) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
  return key;
}

export function releaseFailureSlot(key: string | null) {
  if (key) recent.delete(key);
}

/** Test hook: clear the in-memory dedupe window. */
export function resetAccessFailureThrottle() {
  recent.clear();
}

type FailureSender = (args: {
  p_email_hash: string;
  p_kind: AccessFailureKind;
  p_ip_hash: string | null;
  p_user: string | null;
}) => PromiseLike<{ error: unknown }> | { error: unknown };

/**
 * Record one failed access attempt through the service-only RPC. It never
 * throws and never blocks the sign-in response. Safe to call from server
 * actions and the member gate only.
 */
export async function recordAccessFailure(
  input: FailureInput,
  send?: FailureSender
): Promise<boolean> {
  const key = claimFailureSlot(input);
  if (!key) return false;
  try {
    const hash = failureHash(input);
    if (!hash) return false;
    const args = {
      p_email_hash: hash,
      p_kind: input.kind,
      p_ip_hash: ipHash(input.ip),
      p_user: input.userId ?? null
    };
    if (send) {
      const { error } = await send(args);
      if (error) { releaseFailureSlot(key); return false; }
      return true;
    }
    const { systemClient } = await import('./supabase');
    const { error } = await systemClient().rpc('studio_access_failure_record', args);
    if (error) { releaseFailureSlot(key); return false; }
    return true;
  } catch {
    releaseFailureSlot(key);
    return false;
  }
}
