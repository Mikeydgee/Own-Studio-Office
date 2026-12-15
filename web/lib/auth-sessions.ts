export interface AuthSessionRow {
  session_id: string;
  created_at: string;
  last_active_at: string | null;
  aal: string | null;
  ip: string | null;
  user_agent: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  is_current: boolean;
}

export interface PasskeyItem {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
}

export interface DeviceInfo {
  device: string;
  browser: string;
  os: string;
}

// A small, dependency-free read of the user agent. It names the common
// browsers and operating systems and keeps the raw string in the session row
// for anything unusual.
export function parseUserAgent(value: string | null | undefined): DeviceInfo {
  const ua = value ?? '';
  const os = /iPhone|iPod/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
      : /Android/.test(ua) ? 'Android'
        : /CrOS/.test(ua) ? 'ChromeOS'
          : /Windows NT/.test(ua) ? 'Windows'
            : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
              : /Linux/.test(ua) ? 'Linux'
                : 'Unknown device';

  const device = /iPhone|iPod/.test(ua) ? 'Phone'
    : /iPad/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet'
      : /Android/.test(ua) && /Mobile/.test(ua) ? 'Phone'
        : os === 'Windows' || os === 'macOS' || os === 'Linux' || os === 'ChromeOS' ? 'Computer'
          : 'Device';

  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
      : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
          : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
            : /Safari\//.test(ua) ? 'Safari'
              : 'Unknown browser';

  return { device, browser, os };
}

function cleanPlacePart(value: string | null | undefined) {
  if (!value) return '';
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch { /* Keep the raw header. */ }
  return decoded.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
}

export function sessionPlace(row: Pick<AuthSessionRow, 'city' | 'region' | 'country'>) {
  const parts = [cleanPlacePart(row.city), cleanPlacePart(row.region), cleanPlacePart(row.country)].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Location not recorded';
}

export function sessionDevice(row: Pick<AuthSessionRow, 'user_agent'>) {
  const info = parseUserAgent(row.user_agent);
  if (info.os === 'Unknown device' && info.browser === 'Unknown browser') return 'Unknown device';
  const browser = info.browser === 'Unknown browser' ? 'Unknown browser' : info.browser;
  return `${browser} on ${info.os}`;
}

export type SessionRecency = 'today' | 'week' | 'older';

export function sessionRecency(
  row: Pick<AuthSessionRow, 'last_active_at' | 'created_at'>,
  now = new Date()
): SessionRecency {
  const value = row.last_active_at || row.created_at;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return 'older';
  const startToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (time >= startToday) return 'today';
  if (time >= now.getTime() - 7 * 86_400_000) return 'week';
  return 'older';
}

export function groupSessionsByRecency<T extends Pick<AuthSessionRow, 'last_active_at' | 'created_at'>>(sessions: T[], now = new Date()) {
  const labels: Record<SessionRecency, string> = { today: 'Today', week: 'This week', older: 'Older' };
  const buckets: Record<SessionRecency, T[]> = { today: [], week: [], older: [] };
  for (const session of sessions) buckets[sessionRecency(session, now)].push(session);
  return (['today', 'week', 'older'] as const)
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, label: labels[key], sessions: buckets[key] }));
}

export function passkeyName(passkey: Pick<PasskeyItem, 'friendly_name'>) {
  const name = passkey.friendly_name?.trim();
  return name ? name.slice(0, 120) : 'Passkey';
}

const passkeyErrors: Record<string, string> = {
  passkey_disabled: 'Passkeys are not switched on for this Supabase project yet. Use the email code for now.',
  too_many_passkeys: 'This account already has the maximum number of passkeys. Remove one before adding another.',
  webauthn_credential_exists: 'This device is already saved as a passkey on your account.',
  webauthn_credential_not_found: 'No saved passkey matches a Studio Desk account.',
  webauthn_challenge_expired: 'The passkey prompt timed out. Try again.',
  webauthn_challenge_not_found: 'The passkey prompt expired. Try again.',
  webauthn_verification_failed: 'The passkey could not be checked. Try again.',
  email_not_confirmed: 'This account email is not confirmed.',
  user_banned: 'This account is blocked.',
  ERROR_CEREMONY_ABORTED: 'The passkey prompt closed before it finished.',
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: 'This device is already saved as a passkey on your account.',
  ERROR_PASSTHROUGH_SEE_CAUSE: 'The passkey prompt could not finish on this device.',
  NotAllowedError: 'The passkey prompt closed or timed out.',
  AbortError: 'The passkey prompt was cancelled.'
};

export function passkeyErrorMessage(error: unknown) {
  const record = error && typeof error === 'object' ? error as { code?: unknown; name?: unknown } : {};
  const code = typeof record.code === 'string' ? record.code : '';
  const name = typeof record.name === 'string' ? record.name : '';
  return passkeyErrors[code] ?? passkeyErrors[name] ?? 'The passkey step could not finish. Try again or use the email code.';
}
