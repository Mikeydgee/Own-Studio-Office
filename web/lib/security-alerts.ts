import { createHash } from 'node:crypto';

export const SECURITY_ALERT_THRESHOLD = 5;
export const SECURITY_ALERT_WINDOW_SECONDS = 600;

/** Failure bucket hash. No addresses, tokens or raw user agents are stored. */
export function failureBucket(source: string, action: string) {
  return createHash('sha256').update(`${source}:${action}`).digest('hex').slice(0, 48);
}

export function errorClass(error: unknown) {
  if (error instanceof Error) return error.name.slice(0, 60);
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return String((error as { code: string }).code).replace(/[^a-z0-9_]/gi, '').slice(0, 60) || 'Error';
  }
  return typeof error;
}

export function alertEventKey(bucket: string, now = Date.now()) {
  const window = Math.floor(now / (SECURITY_ALERT_WINDOW_SECONDS * 1000));
  return `security-alert:${bucket}:${window}`;
}

/**
 * Count a security failure and raise one in-app owner alert once the threshold
 * is reached in the window. Failures never throw to the caller.
 */
export async function recordSecurityFailure(
  source: 'session' | 'passkey' | 'auth',
  action: string,
  error?: unknown
): Promise<boolean> {
  try {
    const { systemClient } = await import('./supabase');
    const db = systemClient();
    const bucket = failureBucket(source, action);
    const { data, error: rpcError } = await db.rpc('studio_security_failure_record', {
      p_bucket: bucket,
      p_threshold: SECURITY_ALERT_THRESHOLD,
      p_window_seconds: SECURITY_ALERT_WINDOW_SECONDS
    });
    if (rpcError || !data) return false;
    const { error: insertError } = await db.from('studio_notifications').insert({
      event_key: alertEventKey(bucket),
      kind: 'security_alert',
      payload: { source, action: action.slice(0, 80), error: errorClass(error) }
    });
    return !insertError;
  } catch {
    return false;
  }
}
