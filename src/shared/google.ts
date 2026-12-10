/**
 * Google Workspace through the app's own Google sign-in
 * (docs/designs/google-workspace.md).
 *
 * The owner signs in to one or more Google accounts in Settings. Each account
 * keeps its refresh token in the secret store (`google:<id>`); config holds
 * only what is shown here. Each member's Capabilities give a level per account
 * and service. The broker and Claude's PreToolUse hook both check every call
 * with `googleAccess`.
 *
 * Shared by the main process and the renderer: no node or electron imports.
 */
import { RESEARCH_ID } from './research';

export type GoogleService = 'calendar' | 'drive';
export type GoogleLevel = 'read' | 'change';
export type GoogleOp = 'read' | 'change';

/** The services of the first slice, in the order screens list them. */
export const GOOGLE_SERVICES: readonly GoogleService[] = ['calendar', 'drive'];

/** The OAuth scope each service needs. Calendar is sensitive (Google verifies
 *  it, no fee); drive.file is non-sensitive and reaches only files the app made
 *  or the owner opened with it. No restricted scope is ever asked for (G6). */
export const GOOGLE_SCOPES: Record<GoogleService, string> = {
  calendar: 'https://www.googleapis.com/auth/calendar',
  drive: 'https://www.googleapis.com/auth/drive.file'
};

/** Asked with every sign-in, to learn which account signed in. */
export const GOOGLE_IDENTITY_SCOPES = ['openid', 'email'] as const;

/** A signed in Google account. Metadata only: the refresh token lives in the
 *  secret store under `google:<id>`. */
export interface GoogleAccount {
  /** Stable id; also the secret handle `google:<id>`. */
  id: string;
  email: string;
  /** The services Google granted (the owner may untick one on Google's screen). */
  services: GoogleService[];
  /** Which build key made this sign-in, so another build asks to sign in again
   *  instead of failing with Google's raw error. Never the key itself. */
  keyFingerprint: string;
  status: 'connected' | 'needs-attention';
  /** Plain words for the owner when status is needs-attention. */
  statusReason?: string;
  createdAt: number;
  updatedAt: number;
}

/** A member's Google grants: per account id, a level per service. */
export type GoogleCapability = { [accountId: string]: Partial<Record<GoogleService, GoogleLevel>> };

export interface GoogleAccessConfig {
  google?: GoogleAccount[];
  agentCapabilities?: { [agentId: string]: { google?: GoogleCapability } };
}

export interface GoogleTool { service: GoogleService | null; op: GoogleOp }

/** Each md-google tool, its service and the level it needs. The broker and
 *  the hook check tools against this one map. No prototype, so "constructor"
 *  is never a known tool. `list_accounts` has no service: it lists only what
 *  the member was given. */
export const GOOGLE_TOOLS: Record<string, GoogleTool> = Object.assign(Object.create(null) as Record<string, GoogleTool>, {
  list_accounts: { service: null, op: 'read' },
  calendar_list_calendars: { service: 'calendar', op: 'read' },
  calendar_list_events: { service: 'calendar', op: 'read' },
  calendar_get_event: { service: 'calendar', op: 'read' },
  calendar_free_busy: { service: 'calendar', op: 'read' },
  calendar_create_event: { service: 'calendar', op: 'change' },
  calendar_update_event: { service: 'calendar', op: 'change' },
  calendar_delete_event: { service: 'calendar', op: 'change' },
  calendar_respond: { service: 'calendar', op: 'change' },
  drive_list_files: { service: 'drive', op: 'read' },
  drive_read_file: { service: 'drive', op: 'read' },
  drive_create_file: { service: 'drive', op: 'change' },
  drive_update_file: { service: 'drive', op: 'change' }
});

const SERVICE_WORDS: Record<GoogleService, string> = { calendar: 'Google Calendar', drive: 'Google Drive' };

export type GoogleAccessResult =
  | { ok: true; account?: GoogleAccount; service?: GoogleService }
  | { ok: false; reason: string };

/** The accounts a member holds a service on (any level). */
export function grantedAccounts(cfg: GoogleAccessConfig, agentId: string, service: GoogleService): GoogleAccount[] {
  const caps = cfg.agentCapabilities?.[agentId]?.google ?? {};
  return (cfg.google ?? []).filter((a) => !!caps[a.id]?.[service]);
}

/**
 * The one access rule. `account` is what the call named: an account's email
 * or id; left out, the member's only account for that service is used. Fails
 * closed on an unknown tool, account or level. Reasons are read by the agent.
 */
export function googleAccess(cfg: GoogleAccessConfig, agentId: string, toolName: string, account?: unknown): GoogleAccessResult {
  const tool = GOOGLE_TOOLS[toolName];
  if (!tool) return { ok: false, reason: 'That is not a Google tool.' };
  if (agentId === RESEARCH_ID) return { ok: false, reason: 'Research holds no office data, so it has no Google access.' };
  const caps = cfg.agentCapabilities?.[agentId]?.google ?? {};
  if (!tool.service) {
    return Object.values(caps).some((c) => c && Object.values(c).some(Boolean))
      ? { ok: true }
      : { ok: false, reason: 'The owner has not given you any Google account in your Capabilities. Do not try another way; tell Michael what you need.' };
  }
  const service = tool.service;
  const words = SERVICE_WORDS[service];
  const mine = grantedAccounts(cfg, agentId, service);
  let acct: GoogleAccount | undefined;
  const named = typeof account === 'string' ? account.trim().toLowerCase() : '';
  if (named) {
    acct = (cfg.google ?? []).find((a) => a.id.toLowerCase() === named || a.email.toLowerCase() === named);
    if (!acct) return { ok: false, reason: `There is no Google account ${String(account).slice(0, 120)} in this office. Call list_accounts to see yours.` };
  } else {
    if (!mine.length) return { ok: false, reason: `The owner has not given you ${words} in your Capabilities. Do not try another way; tell Michael what you need.` };
    if (mine.length > 1) return { ok: false, reason: `You have ${words} on more than one account. Say which with "account" (an email from list_accounts).` };
    acct = mine[0];
  }
  const level = caps[acct.id]?.[service];
  if (!level) return { ok: false, reason: `The owner has not given you ${words} on ${acct.email}. Do not try another way; tell Michael what you need.` };
  if (tool.op === 'change' && level !== 'change') return { ok: false, reason: `You can read ${words} on ${acct.email} but not change it. Tell Michael if the work needs a change.` };
  if (acct.status === 'needs-attention') return { ok: false, reason: `${acct.email} needs the owner to sign in to Google again in Settings. Tell Michael.` };
  if (!acct.services.includes(service)) return { ok: false, reason: `The owner did not allow ${words} when signing in ${acct.email}. Tell Michael; the owner can allow it in Settings.` };
  return { ok: true, account: acct, service };
}

/** Whether a member gets the md-google tools at spawn. */
export function hasGoogleTools(caps: { google?: GoogleCapability } | undefined): boolean {
  return Object.values(caps?.google ?? {}).some((c) => c && Object.values(c).some(Boolean));
}

/** True when md-google goes from not attached to attached: the member needs a
 *  restart, because tool servers are attached only at spawn. */
export function googleToolsJustAttached(before: { google?: GoogleCapability } | undefined, after: { google?: GoogleCapability } | undefined): boolean {
  return !hasGoogleTools(before) && hasGoogleTools(after);
}

export function secretRefForGoogle(id: string): string {
  return `google:${id}`;
}

/** The services a granted scope string covers. */
export function servicesFromScopes(scope: string | undefined): GoogleService[] {
  const got = new Set((scope ?? '').split(/\s+/).filter(Boolean));
  return GOOGLE_SERVICES.filter((s) => got.has(GOOGLE_SCOPES[s]));
}

/** The scopes to ask for: identity plus each service's. */
export function scopesFor(services: readonly GoogleService[]): string[] {
  return [...GOOGLE_IDENTITY_SCOPES, ...services.map((s) => GOOGLE_SCOPES[s])];
}

/** Who Settings offers Google to: everyone but Research, which holds no office data. */
export function googlePickable<A extends { id: string }>(agents: readonly A[]): A[] {
  return agents.filter((a) => a.id !== RESEARCH_ID);
}

/** Every member's grants on one account dropped (the account was removed). */
export function withoutAccount<C extends { google?: GoogleCapability }>(caps: { [agentId: string]: C }, accountId: string): { caps: { [agentId: string]: C }; affected: string[] } {
  const out: { [agentId: string]: C } = {};
  const affected: string[] = [];
  for (const [id, c] of Object.entries(caps)) {
    if (c?.google?.[accountId]) {
      const rest = { ...c.google };
      delete rest[accountId];
      out[id] = { ...c, google: rest };
      affected.push(id);
    } else out[id] = c;
  }
  return { caps: out, affected };
}
