import { describeSecurityEvent, type SecurityEventKind } from './security-events.ts';

/** Mirrors web/lib/security-alerts.ts without pulling node:crypto into client bundles. */
export const FAILURE_BURST_THRESHOLD = 5;
export const FAILURE_BURST_WINDOW_SECONDS = 600;

export const ACCESS_FAILURE_KINDS = [
  'email_code', 'email_request', 'verify_throttle', 'request_throttle',
  'mfa_code', 'passkey', 'not_member', 'disabled', 'client_code'
] as const;
export type AccessFailureKind = (typeof ACCESS_FAILURE_KINDS)[number];

export const ACCESS_FAILURE_LABELS: Record<AccessFailureKind, string> = {
  email_code: 'Wrong email sign-in code',
  email_request: 'Sign-in code request',
  verify_throttle: 'Code verification limit reached',
  request_throttle: 'Code request limit reached',
  mfa_code: 'Wrong authenticator code',
  passkey: 'Passkey check failed',
  not_member: 'Sign-in by a non-member account',
  disabled: 'Sign-in by a parked or disabled account',
  client_code: 'Wrong client sign-in code'
};

export interface DirectoryAccountRow {
  user_id: string;
  email: string;
  role: string;
  enabled: boolean;
}

export interface OwnerAccountRow extends DirectoryAccountRow {
  parked_at: string | null;
  park_reason: string | null;
  last_sign_in_at: string | null;
  session_count: number;
  last_active_at: string | null;
  client_access_count: number;
  project_count: number;
}

export interface ClientAccessRow {
  project_id: string;
  project_title: string;
  user_id: string;
  email: string;
  display_name: string;
  active: boolean;
  expires_at: string;
  granted_at: string;
  revoked_at: string | null;
}

export interface ClientProjectRow {
  project_id: string;
  title: string;
  published: boolean;
}

export interface AccessFailureRow {
  email_hash: string;
  kind: string;
  created_at: string;
}

export interface OwnerSecurityEventRow {
  id: string;
  user_id: string;
  email: string;
  actor_id: string | null;
  event: SecurityEventKind;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface AccountPermissionGroup {
  title: string;
  items: string[];
}

export function accountRoleLabel(role: string) {
  if (role === 'owner') return 'Owner';
  if (role === 'staff') return 'Staff';
  return 'Account';
}

export function permissionSummary(role: string) {
  return role === 'owner'
    ? 'Owner: full access, including Finance, email approval, settings and account management.'
    : 'Staff: workspace access. No Finance ledger, email approval, owner settings or account management.';
}

/** Plain-English capability list shown in the permissions dialog and legend. */
export function accountPermissions(role: string): AccountPermissionGroup[] {
  const workspace = [
    'Today, tasks, Office, Handoffs and the work queue',
    'Bookings, Enquiries, Projects and Procurement',
    'Knowledge and Templates (view only; the owner approves changes)',
    'Search, records and Ask Robin'
  ];
  if (role === 'owner') {
    return [
      { title: 'Workspace', items: workspace },
      {
        title: 'Money and growth',
        items: [
          'Finance ledger, invoices, payments, totals and CSV export',
          'Growth, Clients, Questions, Follow-ups and the Weekly brief',
          'own.site website improvements'
        ]
      },
      {
        title: 'Control and security',
        items: [
          'Approve and queue outbound email and book confirmations',
          'Integrations, mailboxes, API tokens and Vercel settings',
          'Accounts: add members, park or delete access, client access and alerts',
          'Access review, passkeys and all member sessions',
          'AI controls and Services & pricing'
        ]
      }
    ];
  }
  return [
    { title: 'Workspace', items: workspace },
    {
      title: 'Money and growth',
      items: [
        'Expenses: submit expenses and see only your own rows',
        'No Finance ledger, totals, CSV export, Growth, Clients, Questions or Follow-ups'
      ]
    },
    {
      title: 'Control and security',
      items: [
        'No outbound email approval, no Integrations settings and no account management',
        'Your own passkeys and sessions on Security',
        'Accounts shows this directory and the summary above only'
      ]
    }
  ];
}

export type ClientAccessState = 'active' | 'expired' | 'revoked' | 'inactive';

export function clientAccessState(
  row: { active?: boolean | null; revoked_at?: string | null; expires_at?: string | null },
  now = new Date()
): ClientAccessState {
  if (row.revoked_at) return 'revoked';
  const expires = row.expires_at ? Date.parse(row.expires_at) : Number.NaN;
  if (Number.isFinite(expires) && expires <= now.getTime()) return 'expired';
  return row.active === true ? 'active' : 'inactive';
}

export const clientAccessStateLabels: Record<ClientAccessState, string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Revoked',
  inactive: 'Not active yet'
};

export function failureKindLabel(kind: string) {
  return ACCESS_FAILURE_LABELS[kind as AccessFailureKind] ?? 'Failed access attempt';
}

const londonDateTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});
const londonDateOnly = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeZone: 'Europe/London'
});

export function formatLondonDateTime(value: string | null | undefined) {
  if (!value) return 'Never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown time' : londonDateTime.format(date);
}

export function formatLondonDate(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : londonDateOnly.format(date);
}

export function cleanAccountText(value: unknown, max: number) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export const accountEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function accessEmailCopy(input: {
  email: string;
  role?: string | null;
  resend?: boolean;
  client?: boolean;
}): { subject: string; body: string } {
  const email = input.email.trim().toLowerCase();
  if (input.client) {
    return {
      subject: 'Your client project access',
      body: `Hello,\n\nThe studio has shared a client project page with you on Studio Desk.\n\nSign in at the Studio Desk client sign-in page with ${email} and request a sign-in code. If you were not expecting this, tell the studio.`
    };
  }
  const role = input.role === 'owner' ? 'an owner' : 'a studio team member';
  if (input.resend) {
    return {
      subject: 'Your Studio Desk sign-in details',
      body: `Hello,\n\nThis is a reminder that ${email} can sign in to Studio Desk as ${role}.\n\nOpen the Studio Desk sign-in page, choose "Email me a code" and enter the code sent to this address. The first sign-in asks you to set up an authenticator. If you were not expecting this, tell the studio owner.`
    };
  }
  return {
    subject: 'You have been added to Studio Desk',
    body: `Hello,\n\n${email} has been added to Studio Desk as ${role}.\n\nOpen the Studio Desk sign-in page, choose "Email me a code" and enter the code sent to this address. The first sign-in asks you to set up an authenticator. If you were not expecting this, tell the studio owner.`
  };
}

export function urgentAlertCopy(input: { email: string; reason?: string | null }): { subject: string; body: string } {
  const email = input.email.trim().toLowerCase();
  const reason = cleanAccountText(input.reason, 300);
  return {
    subject: 'Urgent: Studio Desk account alert',
    body: `Hello,\n\nThis is an urgent alert about the Studio Desk account for ${email}.${reason ? `\n\n${reason}` : ''}\n\nSign in to Studio Desk now and open Security to review your sessions and sign-in activity. If you cannot sign in, contact the studio owner straight away. Do not share sign-in codes, passwords or authenticator codes with anyone.`
  };
}

export const ACCOUNT_PANELS = [
  'add', 'permissions', 'email', 'alert', 'park', 'delete', 'grant', 'revoke', 'preview', 'link-preview',
  'client-email', 'account-security'
] as const;
export type AccountPanel = (typeof ACCOUNT_PANELS)[number];

const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A form request id rendered with the dialog; replays of the same form share it. */
export function accountRequestId(value: unknown): string | null {
  return typeof value === 'string' && requestIdPattern.test(value.trim()) ? value.trim().toLowerCase() : null;
}

export function parseAccountPanel(value: unknown): AccountPanel | null {
  return typeof value === 'string' && (ACCOUNT_PANELS as readonly string[]).includes(value)
    ? value as AccountPanel : null;
}

/** Build an /accounts link and keep only the parameters given. */
export function accountsHref(params: Partial<Record<'panel' | 'account' | 'project' | 'notice' | 'kind', string | null | undefined>>) {
  const query = new URLSearchParams();
  for (const key of ['panel', 'account', 'project', 'notice', 'kind'] as const) {
    const value = params[key];
    if (typeof value === 'string' && value) query.set(key, value);
  }
  const text = query.toString();
  return text ? `/accounts?${text}` : '/accounts';
}

export interface AccessFailureSummary {
  hash: string;
  email: string | null;
  label: string;
  total: number;
  lastAt: string;
  kinds: { kind: string; label: string; count: number }[];
}

/** Group failure rows by hashed email for the window ending at now. */
export function summariseAccessFailures(
  rows: AccessFailureRow[],
  emailByHash: Record<string, string>,
  options: { now?: Date; days?: number } = {}
): AccessFailureSummary[] {
  const now = options.now ?? new Date();
  const days = options.days ?? 14;
  const cutoff = now.getTime() - days * 86_400_000;
  const groups = new Map<string, AccessFailureRow[]>();
  for (const row of rows) {
    const at = Date.parse(row.created_at);
    if (!Number.isFinite(at) || at < cutoff) continue;
    const list = groups.get(row.email_hash) ?? [];
    list.push(row);
    groups.set(row.email_hash, list);
  }
  return [...groups.entries()].map(([hash, list]) => {
    const byKind = new Map<string, number>();
    let lastAt = '';
    let lastTime = -Infinity;
    for (const row of list) {
      byKind.set(row.kind, (byKind.get(row.kind) ?? 0) + 1);
      const at = Date.parse(row.created_at);
      if (at > lastTime) { lastTime = at; lastAt = row.created_at; }
    }
    const email = emailByHash[hash] ?? null;
    return {
      hash,
      email,
      label: email || `Unknown email (${hash.slice(0, 8)}…)`,
      total: list.length,
      lastAt,
      kinds: [...byKind.entries()]
        .map(([kind, count]) => ({ kind, label: failureKindLabel(kind), count }))
        .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind))
    };
  }).sort((a, b) => b.total - a.total || Date.parse(b.lastAt) - Date.parse(a.lastAt));
}

export interface AnomalyMember {
  email: string;
  role?: string;
  enabled: boolean;
  parked_at?: string | null;
  /** 40-character email hash computed on the server; needed to match failed attempts. */
  hash?: string | null;
}

export interface AccountAnomaly {
  severity: 'high' | 'medium';
  key: string;
  email: string;
  title: string;
  detail: string;
  evidence: string;
}

const actorChangedEvents = new Set<string>([
  'passkey_added', 'passkey_renamed', 'passkey_removed', 'session_revoked',
  'account_parked', 'account_unparked', 'account_deleted',
  'client_access_granted', 'client_access_revoked'
]);

/**
 * Deterministic anomaly rules over the loaded account data. Rules:
 *  A. High: 5+ failed attempts for one email inside a 10-minute window.
 *  B. High: any failed attempt for a parked/disabled member.
 *  C. High: 3+ failed attempts for an email that is not a studio member.
 *  D. Medium: a revoked session was refused (session_denied).
 *  E. Medium: security settings changed by a different account.
 *  F. Medium: a member's latest session country was not seen before.
 *  G. Medium: 3+ session revocations for one member inside 24 hours.
 */
export function detectAccountAnomalies(input: {
  members: AnomalyMember[];
  failures: AccessFailureRow[];
  events: OwnerSecurityEventRow[];
  sessionsByEmail?: Record<string, { country?: string | null; created_at?: string | null }[]>;
  now?: Date;
  windowDays?: number;
}): AccountAnomaly[] {
  const now = input.now ?? new Date();
  const windowDays = input.windowDays ?? 14;
  const cutoff = now.getTime() - windowDays * 86_400_000;
  const windowMs = FAILURE_BURST_WINDOW_SECONDS * 1000;
  const found = new Map<string, AccountAnomaly>();
  const add = (item: AccountAnomaly) => { if (!found.has(item.key)) found.set(item.key, item); };
  const inWindow = (value: string | null | undefined) => {
    const at = value ? Date.parse(value) : Number.NaN;
    return Number.isFinite(at) && at >= cutoff && at <= now.getTime();
  };

  const memberByHash = new Map<string, AnomalyMember>();
  for (const member of input.members) {
    if (member.hash) memberByHash.set(member.hash, member);
  }

  const failuresByHash = new Map<string, { kind: string; time: number; iso: string }[]>();
  for (const row of input.failures) {
    if (!inWindow(row.created_at)) continue;
    const time = Date.parse(row.created_at);
    const list = failuresByHash.get(row.email_hash) ?? [];
    list.push({ kind: row.kind, time, iso: row.created_at });
    failuresByHash.set(row.email_hash, list);
  }

  for (const [hash, rows] of failuresByHash) {
    rows.sort((a, b) => a.time - b.time);
    const member = memberByHash.get(hash);
    const label = member?.email || `Unknown email (${hash.slice(0, 8)}…)`;
    const last = rows[rows.length - 1];

    // A. Burst inside one alert window.
    let burst = 0;
    let start = 0;
    for (let end = 0; end < rows.length; end += 1) {
      while (rows[end].time - rows[start].time > windowMs) start += 1;
      burst = Math.max(burst, end - start + 1);
    }
    const windowMinutes = Math.round(FAILURE_BURST_WINDOW_SECONDS / 60);
    if (burst >= FAILURE_BURST_THRESHOLD) {
      add({
        severity: 'high', key: `burst:${hash}`, email: label,
        title: 'Repeated failed sign-in attempts',
        detail: `${burst} failed attempts for this email inside ${windowMinutes} minutes. The alert threshold is ${FAILURE_BURST_THRESHOLD}.`,
        evidence: `Latest attempt ${formatLondonDateTime(last.iso)}`
      });
    }

    // B. Attempts on an account that cannot sign in.
    if (member && (!member.enabled || member.parked_at)) {
      add({
        severity: 'high', key: `parked:${hash}`, email: label,
        title: 'Sign-in attempts on a parked account',
        detail: `${rows.length} failed ${rows.length === 1 ? 'attempt was' : 'attempts were'} recorded for an account that cannot sign in.`,
        evidence: `Latest attempt ${formatLondonDateTime(last.iso)}`
      });
    }

    // C. Attempts for an email that is not a studio member.
    if (!member && rows.length >= 3) {
      add({
        severity: 'high', key: `unknown:${hash}`, email: label,
        title: 'Sign-in attempts for an unknown email',
        detail: `${rows.length} failed attempts were recorded for an email that is not a studio member.`,
        evidence: `Latest attempt ${formatLondonDateTime(last.iso)}`
      });
    }
  }

  const eventsInWindow = input.events.filter((event) => inWindow(event.created_at));
  const byUser = new Map<string, OwnerSecurityEventRow[]>();
  for (const event of eventsInWindow) {
    const key = event.user_id || event.email || 'unknown';
    const list = byUser.get(key) ?? [];
    list.push(event);
    byUser.set(key, list);
  }
  for (const [userId, events] of byUser) {
    const sample = events[0];
    const email = sample.email || 'Unknown account';

    // D. A revoked session was refused.
    const denied = events.filter((event) => event.event === 'session_denied');
    if (denied.length > 0) {
      add({
        severity: 'medium', key: `denied:${userId}`, email,
        title: 'A signed-out session tried to continue',
        detail: `A revoked session was refused ${denied.length} ${denied.length === 1 ? 'time' : 'times'} in the last ${windowDays} days.`,
        evidence: `Latest ${formatLondonDateTime(denied[0].created_at)}`
      });
    }

    // E. Security settings changed by a different account.
    for (const event of events) {
      if (!event.actor_id || !event.user_id || event.actor_id === event.user_id) continue;
      if (!actorChangedEvents.has(event.event)) continue;
      add({
        severity: 'medium', key: `actor:${event.user_id}:${event.actor_id}`, email,
        title: 'Security setting changed by another account',
        detail: `${describeSecurityEvent({ event: event.event, detail: event.detail ?? {} })} — recorded against this account by a different account.`,
        evidence: `${formatLondonDateTime(event.created_at)}`
      });
    }

    // G. Three or more session revocations inside 24 hours.
    const revocations = events.filter((event) => event.event === 'session_revoked')
      .map((event) => Date.parse(event.created_at)).filter(Number.isFinite).sort((a, b) => a - b);
    let revokeBurst = 0;
    let revokeStart = 0;
    for (let end = 0; end < revocations.length; end += 1) {
      while (revocations[end] - revocations[revokeStart] > 86_400_000) revokeStart += 1;
      revokeBurst = Math.max(revokeBurst, end - revokeStart + 1);
    }
    if (revokeBurst >= 3) {
      add({
        severity: 'medium', key: `revoked:${userId}`, email,
        title: 'Several sessions signed out in one day',
        detail: `${revokeBurst} session sign-outs were recorded for this account inside 24 hours.`,
        evidence: `Latest ${formatLondonDateTime(events.find((event) => event.event === 'session_revoked')?.created_at)}`
      });
    }
  }

  // F. A new country compared with the member's earlier sessions.
  for (const [email, sessions] of Object.entries(input.sessionsByEmail ?? {})) {
    const ordered = sessions
      .filter((session) => typeof session.country === 'string' && session.country.trim())
      .slice()
      .sort((a, b) => (Date.parse(a.created_at ?? '') || 0) - (Date.parse(b.created_at ?? '') || 0));
    const countries = ordered.map((session) => session.country!.trim().toUpperCase());
    if (countries.length < 2) continue;
    const latest = countries[countries.length - 1];
    const earlier = new Set(countries.slice(0, -1));
    if (latest && !earlier.has(latest)) {
      add({
        severity: 'medium', key: `country:${email}`, email,
        title: 'Activity from a new country',
        detail: `Latest session country is ${latest}. Earlier sessions used ${[...earlier].join(', ')}. Location comes from the network and can be approximate.`,
        evidence: `Compared with ${countries.length - 1} earlier ${countries.length - 1 === 1 ? 'session' : 'sessions'}`
      });
    }
  }

  const order = { high: 0, medium: 1 } as const;
  return [...found.values()].sort((a, b) => order[a.severity] - order[b.severity]
    || a.title.localeCompare(b.title) || a.email.localeCompare(b.email) || a.key.localeCompare(b.key));
}

export const accountNotices: Record<string, { text: string; error?: boolean }> = {
  added: { text: 'Member added. They can sign in with an email code now, or you can queue an access email.' },
  exists: { text: 'That email already has a studio account.', error: true },
  'add-invalid': { text: 'Enter a valid email address and choose a role.', error: true },
  'add-failed': { text: 'The member could not be added. Check the Supabase Auth connection and try again.', error: true },
  queued: { text: 'Email queued for approval and sending. The worker sends it; nothing was sent directly.' },
  'email-queued': { text: 'This email is already queued for approval and sending. Nothing was queued twice.' },
  'alert-queued': { text: 'Urgent alert queued for approval and sending. The worker sends it; nothing was sent directly.' },
  'email-invalid': { text: 'Check the recipient, subject (up to 160 characters) and message (up to 8,000 characters).', error: true },
  parked: { text: 'Account parked. Sessions ended, client project grants removed and sign-in disabled.' },
  'park-reason': { text: 'Enter a reason between 3 and 300 characters for parking this account.', error: true },
  unparked: { text: 'Account restored. The member can sign in again.' },
  deleted: { text: 'Access deleted completely. Client grants, sessions and membership were removed.' },
  'deleted-kept': { text: 'Access deleted. The sign-in identity was kept because audit records refer to it.' },
  sessions: { text: 'Every session for that account is signed out.' },
  none: { text: 'There were no sessions to sign out.' },
  granted: { text: 'Client access granted. The client signs in at /client/sign-in with this email. No email was sent.' },
  'granted-new': { text: 'Client account created and access granted. The client signs in at /client/sign-in with this email. No email was sent.' },
  'grant-invalid': { text: 'Client access was not granted. Choose a published project, a valid email and a future expiry within one year.', error: true },
  'grant-unavailable': { text: 'Client access was not granted because the project list could not be checked. Refresh and try again.', error: true },
  revoked: { text: 'Client access revoked.' },
  'revoke-invalid': { text: 'That client access could not be revoked.', error: true },
  'link-revoked': { text: 'Client link revoked. The old URL stops working.' },
  'link-invalid': { text: 'That client link could not be revoked.', error: true },
  refused: { text: 'That change is not allowed for this account.', error: true },
  confirm: { text: 'Type the account email exactly to confirm deletion.', error: true },
  missing: { text: 'That account was not found.', error: true },
  denied: { text: 'Only the studio owner can change accounts.', error: true },
  unavailable: { text: 'Account management is unavailable. Apply migration 20261230160000_account_management.sql and refresh.', error: true }
};
