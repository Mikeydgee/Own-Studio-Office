export type SecurityEventKind =
  | 'session_revoked'
  | 'passkey_added'
  | 'passkey_renamed'
  | 'passkey_removed'
  | 'sign_in_failed'
  | 'session_denied'
  | 'account_added'
  | 'account_parked'
  | 'account_unparked'
  | 'account_deleted'
  | 'access_email_queued'
  | 'urgent_alert_queued'
  | 'client_access_granted'
  | 'client_access_revoked';

export interface SecurityEventRow {
  id: string;
  event: SecurityEventKind;
  detail: Record<string, unknown>;
  created_at: string;
}

type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

export const securityEventLabels: Record<SecurityEventKind, string> = {
  session_revoked: 'A session was signed out',
  passkey_added: 'A passkey was added',
  passkey_renamed: 'A passkey was renamed',
  passkey_removed: 'A passkey was removed',
  sign_in_failed: 'A sign-in attempt failed',
  session_denied: 'A revoked session was refused',
  account_added: 'A member account was added',
  account_parked: 'An account was parked',
  account_unparked: 'A parked account was restored',
  account_deleted: 'An account had its access deleted',
  access_email_queued: 'An account access email was queued',
  urgent_alert_queued: 'An urgent account alert was queued',
  client_access_granted: 'Client project access was granted',
  client_access_revoked: 'Client project access was revoked'
};

const detailKeys = new Set([
  'session', 'passkey_id', 'name_length', 'count', 'reason', 'target', 'surface', 'role', 'kind'
]);

/** Keep only allowed, bounded, non-sensitive detail fields. */
export function sanitizeSecurityDetail(detail: Record<string, unknown> | null | undefined) {
  const clean: Record<string, string | number | boolean> = {};
  if (!detail) return clean;
  for (const [key, value] of Object.entries(detail)) {
    if (!detailKeys.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value;
    else if (typeof value === 'boolean') clean[key] = value;
    else if (typeof value === 'string') {
      const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
      if (text) clean[key] = text;
    }
  }
  return clean;
}

export function describeSecurityEvent(row: Pick<SecurityEventRow, 'event' | 'detail'>) {
  const label = securityEventLabels[row.event] ?? 'Security event';
  const count = typeof row.detail?.count === 'number' ? row.detail.count : null;
  if (row.event === 'session_revoked' && count && count > 1) return `${count} sessions were signed out`;
  return label;
}

export async function recordSecurityEvent(
  db: RpcClient,
  event: SecurityEventKind,
  detail: Record<string, unknown> = {}
): Promise<boolean> {
  try {
    const { error } = await db.rpc('studio_security_event_record', {
      p_event: event,
      p_detail: sanitizeSecurityDetail(detail)
    });
    return !error;
  } catch {
    // The audit trail must never block the action it records.
    return false;
  }
}

/**
 * Record an owner-initiated account change against the target member with the
 * owner as actor. Uses the owner-only RPC so member histories and anomaly rule
 * E (security setting changed by another account) can fire from real writes.
 */
export async function recordOwnerSecurityEvent(
  db: RpcClient,
  target: string,
  event: SecurityEventKind,
  detail: Record<string, unknown> = {}
): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('studio_owner_record_security_event', {
      p_user: target,
      p_event: event,
      p_detail: sanitizeSecurityDetail({ ...detail, target })
    });
    return !error && data !== false;
  } catch {
    return false;
  }
}

export async function listSecurityEvents(
  db: RpcClient,
  limit = 20
): Promise<{ events: SecurityEventRow[]; error: boolean }> {
  try {
    const { data, error } = await db.rpc('studio_security_event_list', { p_limit: limit });
    if (error) return { events: [], error: true };
    return { events: (Array.isArray(data) ? data : []) as SecurityEventRow[], error: false };
  } catch {
    return { events: [], error: true };
  }
}
