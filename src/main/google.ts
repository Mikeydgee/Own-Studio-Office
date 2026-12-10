/**
 * Google Calendar and Drive for members (docs/designs/google-workspace.md,
 * sections 6 and 7). Main process only.
 *
 * `handleGoogleRequest` serves md-google tool calls the broker already
 * authenticated (so `agentId` is trusted): it checks `googleAccess`, then calls
 * Google with the account's access token. Text that came from outside the
 * business (event descriptions, invite notes, file text) is labelled untrusted
 * and screened; high confidence lines go to Michael.
 *
 * The admin half adds, removes and grants accounts for Settings.
 */
import type { AgentCapabilities } from '../shared/mailboxes';
import {
  GOOGLE_SERVICES, GOOGLE_TOOLS, googleAccess, googleToolsJustAttached, secretRefForGoogle, servicesFromScopes, withoutAccount,
  type GoogleAccessConfig, type GoogleAccount, type GoogleLevel, type GoogleService
} from '../shared/google';
import { FLAGGED_NOTE, UNTRUSTED_NOTE, flagInstructionLike } from '../shared/untrustedText';
import { GoogleAuthError, type GoogleTokens } from './googleAuth';
import { randomUUID } from 'node:crypto';

export const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

const CALL_TIMEOUT_MS = 30_000;
const LIST_MAX = 100;
const FILE_TEXT_MAX = 200_000;
const UPLOAD_MAX = 5 * 1024 * 1024;

export interface GoogleRequestDeps {
  getConfig: () => GoogleAccessConfig;
  tokens: Pick<GoogleTokens, 'get' | 'forget'>;
  fetchImpl?: typeof fetch;
  /** Lines aimed at an AI in what a member read: Michael decides. */
  tellMichael?: (subject: string, body: string) => void;
  audit?: (event: Record<string, unknown>) => void;
  /** API bases, for tests. */
  calendarApi?: string;
  driveApi?: string;
  driveUploadApi?: string;
  sleep?: (ms: number) => Promise<void>;
}

export interface GoogleRequestResult { status: number; body: Record<string, unknown> }

class GoogleApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Plain words for a Google API failure, read by the member. */
function apiWords(status: number): string {
  if (status === 404) return 'Google found nothing with that id on this account.';
  if (status === 403) return 'Google refused this for this account (no permission on that calendar or file, or the owner did not allow it).';
  if (status === 429) return 'Google is limiting requests right now. Try again in a minute.';
  if (status >= 500) return 'Google had a problem. Try again shortly.';
  return `Google refused the request (${status}). Check the values and try again.`;
}

/** One Google API call with the account's token: one retry on 429 or 5xx, and
 *  one fresh token on 401. */
async function api(deps: GoogleRequestDeps, accountId: string, url: string, init: RequestInit & { raw?: boolean } = {}): Promise<unknown> {
  const f = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    const token = await deps.tokens.get(accountId);
    let res: Response;
    try {
      res = await f(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    } catch {
      if (attempt === 0) { await sleep(500); continue; }
      throw new GoogleApiError(503, 'Google could not be reached. Check the internet and try again.');
    }
    if (res.status === 401 && attempt === 0) { deps.tokens.forget(accountId); continue; }
    if ((res.status === 429 || res.status >= 500) && attempt === 0) { await sleep(1000); continue; }
    if (!res.ok) throw new GoogleApiError(res.status, apiWords(res.status));
    if (res.status === 204) return null;
    if (init.raw) return res.text();
    try { return await res.json(); } catch { return null; }
  }
}

const str = (v: unknown, max = 2000): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown, dflt: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(1, Math.min(max, Math.floor(v))) : dflt);
const enc = encodeURIComponent;

/** Outside text with the untrusted label, and its flagged lines. */
function screened(text: string): { note: string; instruction_like?: string[] } {
  const flags = flagInstructionLike(text);
  return flags.length ? { note: `${UNTRUSTED_NOTE} ${FLAGGED_NOTE}`, instruction_like: flags } : { note: UNTRUSTED_NOTE };
}

interface GEvent {
  id?: string; status?: string; summary?: string; description?: string; location?: string; htmlLink?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string }; end?: { dateTime?: string; date?: string; timeZone?: string };
  organizer?: { email?: string; self?: boolean }; creator?: { email?: string };
  attendees?: Array<{ email?: string; displayName?: string; responseStatus?: string; self?: boolean; organizer?: boolean }>;
  hangoutLink?: string; recurringEventId?: string;
  conferenceData?: { createRequest?: { status?: { statusCode?: string } }; entryPoints?: Array<{ entryPointType?: string; uri?: string }> };
}

/** An event as the member reads it. Title, place, notes and names may come
 *  from people outside the business, so they are screened. */
function eventView(e: GEvent): Record<string, unknown> & { instruction_like?: string[] } {
  const outside = [e.summary, e.location, e.description, ...(e.attendees ?? []).map((a) => a.displayName)].filter(Boolean).join('\n');
  const s = outside ? screened(outside) : null;
  return {
    id: e.id, status: e.status, title: e.summary, start: e.start, end: e.end,
    ...(e.location ? { location: e.location } : {}),
    ...(e.description ? { description: e.description.slice(0, 8000) } : {}),
    organizer: e.organizer?.email,
    ...(e.attendees?.length ? { attendees: e.attendees.map((a) => ({ email: a.email, name: a.displayName, response: a.responseStatus, ...(a.self ? { you: true } : {}) })) } : {}),
    ...(e.hangoutLink ? { meet: e.hangoutLink } : {}),
    ...(e.recurringEventId ? { recurring: true } : {}),
    link: e.htmlLink,
    ...(s ? { untrusted: true, ...s } : {})
  };
}

/** The event fields a create or update may set, from the member's arguments. */
function eventBody(b: Record<string, unknown>, creating: boolean): { body?: Record<string, unknown>; error?: string } {
  const out: Record<string, unknown> = {};
  const tz = str(b.time_zone, 64);
  const when = (v: unknown): Record<string, string> | null => {
    const s = str(v, 64);
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { date: s };
    if (Number.isNaN(Date.parse(s))) return null;
    return { dateTime: s, ...(tz ? { timeZone: tz } : {}) };
  };
  if (b.title !== undefined) out.summary = str(b.title, 500) ?? '';
  if (b.description !== undefined) out.description = str(b.description, 8000) ?? '';
  if (b.location !== undefined) out.location = str(b.location, 500) ?? '';
  if (b.start !== undefined) { const s = when(b.start); if (!s) return { error: 'start must be a date (2026-12-10) or a date and time (2026-12-10T15:00:00-05:00).' }; out.start = s; }
  if (b.end !== undefined) { const e = when(b.end); if (!e) return { error: 'end must be a date (2026-12-11) or a date and time (2026-12-10T16:00:00-05:00).' }; out.end = e; }
  if (b.attendees !== undefined) {
    if (!Array.isArray(b.attendees) || b.attendees.length > 50 || !b.attendees.every((a) => typeof a === 'string' && /^[^\s@]+@[^\s@]+$/.test(a))) return { error: 'attendees must be a list of email addresses (at most 50).' };
    out.attendees = (b.attendees as string[]).map((email) => ({ email }));
  }
  // Google makes the Meet link only when asked, with a request id of our own.
  if (b.add_meet_link === true) out.conferenceData = { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
  if (creating && (!out.summary || !out.start || !out.end)) return { error: 'An event needs title, start and end.' };
  if (!creating && !Object.keys(out).length) return { error: 'Nothing to change: give title, start, end, description, location, attendees or add_meet_link.' };
  return { body: out };
}

/** Google mail goes to attendees only when the member asks for it. */
const sendUpdates = (b: Record<string, unknown>): string => (b.notify_attendees === true ? 'all' : 'none');

/** The query for a create or update: who Google tells, and Meet when asked. */
const writeQuery = (b: Record<string, unknown>): string => `sendUpdates=${sendUpdates(b)}${b.add_meet_link === true ? '&conferenceDataVersion=1' : ''}`;

/** The Meet link on a written event, or why it is not there yet. */
function meetOf(r: GEvent | undefined, asked: boolean): Record<string, unknown> {
  const video = r?.hangoutLink ?? r?.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri;
  if (video) return { meet: video };
  if (!asked) return {};
  if (r?.conferenceData?.createRequest?.status?.statusCode === 'pending') return { meet_pending: 'Google is still making the Meet link. Read the event again in a moment.' };
  return { meet_missing: 'Google did not add a Meet link. This account may not have Google Meet.' };
}

const GOOGLE_EXPORT: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain'
};
const TEXTLIKE = /^(text\/|application\/(json|xml|csv|x-yaml|yaml|markdown)$)/;

interface GFile { id?: string; name?: string; mimeType?: string; modifiedTime?: string; webViewLink?: string; size?: string }
const fileView = (f: GFile): Record<string, unknown> => ({ id: f.id, name: f.name, type: f.mimeType, modified: f.modifiedTime, link: f.webViewLink, ...(f.size ? { bytes: Number(f.size) } : {}) });
const FILE_FIELDS = 'id,name,mimeType,modifiedTime,webViewLink,size';

/**
 * One md-google tool call. Checks googleAccess, then runs it. Never throws.
 */
export async function handleGoogleRequest(deps: GoogleRequestDeps, agentId: string, op: string, body: Record<string, unknown>): Promise<GoogleRequestResult> {
  const cfg = deps.getConfig();
  const d = googleAccess(cfg, agentId, op, body.account);
  if (!d.ok) return { status: 403, body: { error: d.reason } };
  const cal = deps.calendarApi ?? CALENDAR_API;
  const drive = deps.driveApi ?? DRIVE_API;
  const upload = deps.driveUploadApi ?? DRIVE_UPLOAD_API;
  try {
    if (op === 'list_accounts') {
      const caps = cfg.agentCapabilities?.[agentId]?.google ?? {};
      const accounts = (cfg.google ?? []).filter((a) => caps[a.id] && Object.values(caps[a.id]).some(Boolean)).map((a) => ({
        account: a.email,
        ...Object.fromEntries(GOOGLE_SERVICES.filter((s) => caps[a.id]?.[s]).map((s) => [s, caps[a.id][s] === 'change' ? 'read and change' : 'read only'])),
        ...(a.status === 'needs-attention' ? { status: 'the owner must sign in again' } : {})
      }));
      return { status: 200, body: { accounts } };
    }
    const acct = d.account!;
    const calendarId = enc(str(body.calendar_id, 300) ?? 'primary');
    const result = await run();
    deps.audit?.({ type: 'google', agentId, op, account: acct.id, at: Date.now() });
    return result;

    async function run(): Promise<GoogleRequestResult> {
      switch (op) {
        case 'calendar_list_calendars': {
          const r = await api(deps, acct.id, `${cal}/users/me/calendarList?maxResults=250`) as { items?: Array<{ id?: string; summary?: string; primary?: boolean; accessRole?: string; timeZone?: string }> };
          return { status: 200, body: { account: acct.email, calendars: (r?.items ?? []).map((c) => ({ id: c.id, name: c.summary, ...(c.primary ? { primary: true } : {}), access: c.accessRole, time_zone: c.timeZone })) } };
        }
        case 'calendar_list_events': {
          const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: String(num(body.limit, 25, LIST_MAX)) });
          const from = str(body.from, 64); const to = str(body.to, 64); const text = str(body.query, 200);
          q.set('timeMin', from && !Number.isNaN(Date.parse(from)) ? new Date(from).toISOString() : new Date().toISOString());
          if (to && !Number.isNaN(Date.parse(to))) q.set('timeMax', new Date(to).toISOString());
          if (text) q.set('q', text);
          const r = await api(deps, acct.id, `${cal}/calendars/${calendarId}/events?${q}`) as { items?: GEvent[]; timeZone?: string };
          const events = (r?.items ?? []).map(eventView);
          return flagged(deps, agentId, acct, 'calendar events', { account: acct.email, time_zone: r?.timeZone, events }, events);
        }
        case 'calendar_get_event': {
          const id = str(body.event_id, 1024);
          if (!id) return { status: 400, body: { error: 'Give event_id (from calendar_list_events).' } };
          const e = eventView(await api(deps, acct.id, `${cal}/calendars/${calendarId}/events/${enc(id)}`) as GEvent);
          return flagged(deps, agentId, acct, 'a calendar event', { account: acct.email, event: e }, [e]);
        }
        case 'calendar_free_busy': {
          const from = str(body.from, 64); const to = str(body.to, 64);
          if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return { status: 400, body: { error: 'Give from and to as dates and times.' } };
          const ids = Array.isArray(body.calendar_ids) ? body.calendar_ids.filter((x): x is string => typeof x === 'string').slice(0, 20) : ['primary'];
          const r = await api(deps, acct.id, `${cal}/freeBusy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: ids.map((id) => ({ id })) }) }) as { calendars?: Record<string, { busy?: Array<{ start: string; end: string }>; errors?: unknown[] }> };
          return { status: 200, body: { account: acct.email, busy: Object.fromEntries(Object.entries(r?.calendars ?? {}).map(([k, v]) => [k, v.errors?.length ? 'not visible' : v.busy ?? []])) } };
        }
        case 'calendar_create_event': {
          const e = eventBody(body, true);
          if (e.error) return { status: 400, body: { error: e.error } };
          const r = await api(deps, acct.id, `${cal}/calendars/${calendarId}/events?${writeQuery(body)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(e.body) }) as GEvent;
          return { status: 200, body: { account: acct.email, created: { id: r?.id, link: r?.htmlLink, ...meetOf(r, body.add_meet_link === true) }, attendees_told: sendUpdates(body) === 'all' } };
        }
        case 'calendar_update_event': {
          const id = str(body.event_id, 1024);
          if (!id) return { status: 400, body: { error: 'Give event_id (from calendar_list_events).' } };
          const e = eventBody(body, false);
          if (e.error) return { status: 400, body: { error: e.error } };
          if (e.body?.conferenceData) {
            // An event with a Meet link keeps it; asking again changes nothing.
            const now = await api(deps, acct.id, `${cal}/calendars/${calendarId}/events/${enc(id)}`) as GEvent;
            const has = meetOf(now, false);
            if (has.meet) {
              delete e.body.conferenceData;
              if (!Object.keys(e.body).length) return { status: 200, body: { account: acct.email, updated: { id: now?.id, link: now?.htmlLink, ...has }, attendees_told: false } };
            }
          }
          const r = await api(deps, acct.id, `${cal}/calendars/${calendarId}/events/${enc(id)}?${writeQuery(body)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(e.body) }) as GEvent;
          return { status: 200, body: { account: acct.email, updated: { id: r?.id, link: r?.htmlLink, ...meetOf(r, body.add_meet_link === true) }, attendees_told: sendUpdates(body) === 'all' } };
        }
        case 'calendar_delete_event': {
          const id = str(body.event_id, 1024);
          if (!id) return { status: 400, body: { error: 'Give event_id (from calendar_list_events).' } };
          await api(deps, acct.id, `${cal}/calendars/${calendarId}/events/${enc(id)}?sendUpdates=${sendUpdates(body)}`, { method: 'DELETE' });
          return { status: 200, body: { account: acct.email, deleted: id, attendees_told: sendUpdates(body) === 'all' } };
        }
        case 'calendar_respond': {
          const id = str(body.event_id, 1024);
          const answer = ({ yes: 'accepted', no: 'declined', maybe: 'tentative' } as Record<string, string>)[String(body.response ?? '')];
          if (!id || !answer) return { status: 400, body: { error: 'Give event_id and response: yes, no or maybe.' } };
          const ev = await api(deps, acct.id, `${cal}/calendars/${calendarId}/events/${enc(id)}`) as GEvent;
          const attendees = ev?.attendees ?? [];
          if (!attendees.some((a) => a.self)) return { status: 400, body: { error: `${acct.email} is not invited to this event, so there is nothing to answer.` } };
          const next = attendees.map((a) => (a.self ? { ...a, responseStatus: answer } : a));
          await api(deps, acct.id, `${cal}/calendars/${calendarId}/events/${enc(id)}?sendUpdates=all`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ attendees: next }) });
          return { status: 200, body: { account: acct.email, answered: String(body.response), organizer_told: true } };
        }
        case 'drive_list_files': {
          const q = ['trashed = false'];
          const text = str(body.query, 200);
          if (text) q.push(`name contains '${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
          const params = new URLSearchParams({ q: q.join(' and '), orderBy: 'modifiedTime desc', pageSize: String(num(body.limit, 25, LIST_MAX)), fields: `files(${FILE_FIELDS})` });
          const r = await api(deps, acct.id, `${drive}/files?${params}`) as { files?: GFile[] };
          return { status: 200, body: { account: acct.email, files: (r?.files ?? []).map(fileView), note: 'Only files the office made, or files the owner shared with the office, are listed.' } };
        }
        case 'drive_read_file': {
          const id = str(body.file_id, 300);
          if (!id) return { status: 400, body: { error: 'Give file_id (from drive_list_files).' } };
          const meta = await api(deps, acct.id, `${drive}/files/${enc(id)}?fields=${FILE_FIELDS}`) as GFile;
          const type = meta?.mimeType ?? '';
          let text: string;
          if (GOOGLE_EXPORT[type]) text = String(await api(deps, acct.id, `${drive}/files/${enc(id)}/export?mimeType=${enc(GOOGLE_EXPORT[type])}`, { raw: true }));
          else if (TEXTLIKE.test(type)) {
            if (Number(meta?.size ?? 0) > UPLOAD_MAX) return { status: 400, body: { error: 'That file is too large to read here (over 5 MB).' } };
            text = String(await api(deps, acct.id, `${drive}/files/${enc(id)}?alt=media`, { raw: true }));
          } else return { status: 400, body: { error: `This file is ${type || 'not text'}; only Google Docs, Sheets, Slides and text files can be read here.` } };
          const s = screened(text.slice(0, FILE_TEXT_MAX));
          const out = { account: acct.email, file: fileView(meta), text: text.slice(0, FILE_TEXT_MAX), ...(text.length > FILE_TEXT_MAX ? { cut: true } : {}), untrusted: true, ...s };
          return flagged(deps, agentId, acct, `the file "${String(meta?.name ?? id).slice(0, 80)}"`, out, [out]);
        }
        case 'drive_create_file':
        case 'drive_update_file': {
          const creating = op === 'drive_create_file';
          const id = creating ? undefined : str(body.file_id, 300);
          if (!creating && !id) return { status: 400, body: { error: 'Give file_id (from drive_list_files).' } };
          const name = str(body.name, 300);
          if (creating && !name) return { status: 400, body: { error: 'Give the file a name.' } };
          if (typeof body.text !== 'string') return { status: 400, body: { error: 'Give the file\'s text in "text".' } };
          if (Buffer.byteLength(body.text) > UPLOAD_MAX) return { status: 400, body: { error: 'That text is too large (over 5 MB).' } };
          const asDoc = creating && body.as_google_doc === true;
          const meta: Record<string, unknown> = {
            ...(name ? { name } : {}),
            ...(creating ? { mimeType: asDoc ? 'application/vnd.google-apps.document' : (str(body.type, 100) ?? 'text/plain') } : {}),
            ...(creating && typeof body.folder_id === 'string' && body.folder_id ? { parents: [body.folder_id.slice(0, 300)] } : {})
          };
          const boundary = `md${Date.now().toString(36)}`;
          const payload = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: text/plain; charset=UTF-8\r\n\r\n${body.text}\r\n--${boundary}--`;
          const url = creating ? `${upload}/files?uploadType=multipart&fields=${FILE_FIELDS}` : `${upload}/files/${enc(id!)}?uploadType=multipart&fields=${FILE_FIELDS}`;
          const f = await api(deps, acct.id, url, { method: creating ? 'POST' : 'PATCH', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body: payload }) as GFile;
          return { status: 200, body: { account: acct.email, [creating ? 'created' : 'updated']: fileView(f) } };
        }
        default:
          return { status: 404, body: { error: `Unknown tool: ${op}` } };
      }
    }
  } catch (e) {
    if (e instanceof GoogleApiError) return { status: e.status >= 500 ? 502 : e.status, body: { error: e.message } };
    if (e instanceof GoogleAuthError) {
      if (e.kind === 'network') return { status: 503, body: { error: 'Google could not be reached. Check the internet and try again.' } };
      return { status: 403, body: { error: 'This Google account needs the owner to sign in again in Settings. Tell Michael.' } };
    }
    return { status: 500, body: { error: 'The Google call failed in the app. Try again; tell Michael if it keeps failing.' } };
  }
}

/** Sends the answer, telling Michael when any part had lines aimed at an AI. */
function flagged(deps: GoogleRequestDeps, agentId: string, acct: GoogleAccount, what: string, body: Record<string, unknown>, parts: Array<{ instruction_like?: string[] }>): GoogleRequestResult {
  const flags = [...new Set(parts.flatMap((p) => p.instruction_like ?? []))];
  if (flags.length && deps.tellMichael) {
    const lines = flags.slice(0, 5).map((l) => `- ${JSON.stringify(l.slice(0, 120))}`).join('\n');
    try { deps.tellMichael(`Google answer with lines aimed at an AI: ${acct.email}`, `${agentId} read ${what} on ${acct.email} with lines written to steer an AI. ${agentId} was told not to follow them.\n${lines}`); } catch { /* best-effort */ }
  }
  return { status: 200, body };
}

// ─── Settings: add, remove, grant ────────────────────────────────────────────

export interface GoogleAdminDeps {
  getConfig: () => { google?: GoogleAccount[]; agentCapabilities?: { [agentId: string]: AgentCapabilities } };
  saveConfig: (patch: { google?: GoogleAccount[]; agentCapabilities?: { [agentId: string]: AgentCapabilities } }) => void;
  setSecret: (ref: string, value: string) => { ok: boolean; error?: string };
  getSecret: (ref: string) => string | undefined;
  deleteSecret: (ref: string) => boolean;
  /** Revokes a refresh token at Google; false when Google could not be told. */
  revoke: (token: string) => Promise<boolean>;
  forgetToken: (accountId: string) => void;
  newId: () => string;
  now?: () => number;
}

/** Saves a finished sign-in: a new account, or a fresh sign-in for one already there (same email). */
export function saveGoogleSignIn(deps: GoogleAdminDeps, email: string, refreshToken: string, scope: string | undefined, fingerprint: string): { ok: true; account: GoogleAccount } | { ok: false; reason: string } {
  const now = (deps.now ?? Date.now)();
  const list = deps.getConfig().google ?? [];
  const cur = list.find((a) => a.email.toLowerCase() === email.toLowerCase());
  const services = servicesFromScopes(scope);
  const account: GoogleAccount = cur
    ? { ...cur, email, services, keyFingerprint: fingerprint, status: 'connected', statusReason: undefined, updatedAt: now }
    : { id: deps.newId(), email, services, keyFingerprint: fingerprint, status: 'connected', createdAt: now, updatedAt: now };
  const saved = deps.setSecret(secretRefForGoogle(account.id), refreshToken);
  if (!saved.ok) return { ok: false, reason: 'The sign in could not be stored safely on this computer, so nothing was saved.' };
  deps.forgetToken(account.id);
  deps.saveConfig({ google: cur ? list.map((a) => (a.id === cur.id ? account : a)) : [...list, account] });
  return { ok: true, account };
}

/** Marks an account as needing a new sign-in (Google refused it, or another build's key made it). */
export function markGoogleNeedsAttention(deps: Pick<GoogleAdminDeps, 'getConfig' | 'saveConfig' | 'now'>, accountId: string, reason: string): GoogleAccount | null {
  const list = deps.getConfig().google ?? [];
  const cur = list.find((a) => a.id === accountId);
  if (!cur || (cur.status === 'needs-attention' && cur.statusReason === reason)) return null;
  const next: GoogleAccount = { ...cur, status: 'needs-attention', statusReason: reason, updatedAt: (deps.now ?? Date.now)() };
  deps.saveConfig({ google: list.map((a) => (a.id === accountId ? next : a)) });
  return next;
}

/** Accounts a build with another key made: they need a new sign-in. */
export function checkKeyFingerprints(deps: Pick<GoogleAdminDeps, 'getConfig' | 'saveConfig' | 'now'>, fingerprint: string | null): string[] {
  const marked: string[] = [];
  for (const a of deps.getConfig().google ?? []) {
    if (fingerprint && a.keyFingerprint !== fingerprint && markGoogleNeedsAttention(deps, a.id, 'This sign in was made by another build of the app. Sign in again.')) marked.push(a.id);
  }
  return marked;
}

/** Removes an account: revoked at Google when possible, the secret deleted, every member's grant on it dropped. */
export async function removeGoogleAccount(deps: GoogleAdminDeps, accountId: string): Promise<{ ok: boolean; revoked: boolean; affected: string[] }> {
  const cfg = deps.getConfig();
  const list = cfg.google ?? [];
  if (!list.some((a) => a.id === accountId)) return { ok: true, revoked: true, affected: [] };
  const ref = secretRefForGoogle(accountId);
  const token = deps.getSecret(ref);
  const revoked = token ? await deps.revoke(token).catch(() => false) : true;
  const { caps, affected } = withoutAccount(cfg.agentCapabilities ?? {}, accountId);
  deps.saveConfig({ google: list.filter((a) => a.id !== accountId), agentCapabilities: caps });
  if (!deps.deleteSecret(ref)) console.error('[google] the account was removed, but its stored sign in could not be');
  deps.forgetToken(accountId);
  return { ok: true, revoked, affected };
}

/** One member's level for one account and service; null turns it off. */
export function setGoogleCapability(deps: Pick<GoogleAdminDeps, 'getConfig' | 'saveConfig'>, agentId: string, accountId: string, service: GoogleService, level: GoogleLevel | null): { ok: boolean; restartNeeded: boolean; reason?: string } {
  if (!GOOGLE_SERVICES.includes(service) || (level !== null && level !== 'read' && level !== 'change')) return { ok: false, restartNeeded: false, reason: 'invalid' };
  const cfg = deps.getConfig();
  if (level && !(cfg.google ?? []).some((a) => a.id === accountId)) return { ok: false, restartNeeded: false, reason: 'Sign in to that Google account in Settings first.' };
  const caps = { ...(cfg.agentCapabilities ?? {}) };
  const before = caps[agentId];
  const grants = { ...(before?.google ?? {}) };
  const forAcct = { ...(grants[accountId] ?? {}) };
  if (level) forAcct[service] = level; else delete forAcct[service];
  if (Object.keys(forAcct).length) grants[accountId] = forAcct; else delete grants[accountId];
  const after: AgentCapabilities = { ...(before ?? {}), google: grants };
  deps.saveConfig({ agentCapabilities: { ...caps, [agentId]: after } });
  return { ok: true, restartNeeded: googleToolsJustAttached(before, after) };
}

/** Exposed for tests: every tool name the server offers. */
export const GOOGLE_TOOL_NAMES = Object.keys(GOOGLE_TOOLS);
