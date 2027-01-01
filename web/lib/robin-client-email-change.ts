import type { SupabaseClient } from '@supabase/supabase-js';
import { readRobinChatActions } from './robin-chat-actions.ts';
import { readRobinChatRequests } from './robin-requests.ts';
import { readRobinIntake, robinIntakeFlag, splitRobinIntakeRequest } from './robin-intake.ts';
import { isEmail } from './studio.ts';

export interface RobinClientEmailChange {
  clientId: string;
  clientName: string;
  oldEmail: string | null;
  newEmail: string;
  projects: { id: string; title: string; published: boolean; expiresAt: string }[];
  legacyProjectLinks: number;
  legacySourcingLinks: number;
  applied: boolean;
}

export type RobinClientEmailChangeResult =
  | { ok: true; change: RobinClientEmailChange }
  | { ok: false; error: string };

interface ClientEmailCommand {
  clientId: string | null;
  clientName: string | null;
  oldEmail: string | null;
  newEmail: string;
  requireEmpty?: true;
}

type IntakeMessage = { id: string; author: 'owner' | 'michael'; state: 'thinking' | 'sent' | 'failed' };
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const actionHead = /^(?:(?:(?:hi|hey|hello)[\s,]+)?robin(?: banks)?(?:[,:]\s*|\s+))?(?:please[\s,]+)?(?:(?:(?:can|could|would|will) you|are you able to|i (?:want|need) (?:you )?to|i(?:'|’)d like (?:you )?to)\s+)?(?:please[\s,]+)?(change|update|correct|replace|edit|amend|set|add|switch)\s+/iu;
const emailNoun = String.raw`(?:contact\s+)?e-?mail(?:\s+address)?`;
const namedOwner = new RegExp(String.raw`^(.{1,190}?)(?:'s|’s)?\s+${emailNoun}$`, 'iu');
const emailFor = new RegExp(String.raw`^(?:(?:the|an?)\s+)?(?:(?:client|customer)\s+)?${emailNoun}\s+(?:for|of|on)\s+(.{1,190})$`, 'iu');
const bareClient = new RegExp(String.raw`^(?:the\s+)?(?:(?:client|customer)(?:'s|’s)?\s+)?${emailNoun}$`, 'iu');
const stableClient = /^\/customers\/client\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const eligibleName = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'’&()\-–]{0,159}$/u;
const unsafeIdentityWords = /\b(?:log[- ]?in|sign[- ]?in|account|password|primary inbox|my own|username)\b/iu;
const unspecifiedClient = /^(?:(?:a|the|that|this|our|my|your|existing|an existing)\s+)?(?:clients?|customers?|me|my|our|your|his|her|their|them|him|it|that|this|its|someone)$/iu;
const contactNoun = new RegExp(String.raw`(?:\b(?:client|customer)(?:s|'s|’s)?\s+${emailNoun}\b|(?:'s|’s)\s+${emailNoun}\b|\b${emailNoun}\s+(?:for|of|on|from)\b|\be-?mail\s+address(?:es)?\b)`, 'iu');

export const robinClientEmailChangeFlag = (value: string | undefined) => value === 'true';

const key = (name: string) => name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

function email(value: unknown) {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  return address.length <= 254 && isEmail(address) && !/[\s<>]/.test(address) ? address : null;
}

function ownerRequest(text: string) {
  const { ownerInstructions } = splitRobinIntakeRequest(text);
  const words = ownerInstructions.split(/\s+/u).filter((word) => !word.includes('@')).join(' ');
  // Keep new client intake and changes to message copy or sign-in separate.
  if (unsafeIdentityWords.test(words) || /\b(?:do not|don’t|don't|never)\s+(?:change|update|edit|set|add)\b/iu.test(words) ||
      /\badd\s+(?:(?:a|the|new|existing)\s+){0,2}(?:client|customer)\s+(?!e-?mail\b|contact e-?mail\b)/iu.test(words) ||
      /\b(?:subject|draft|wording|template|signature|body)\b/iu.test(words)) return '';
  return ownerInstructions;
}

/** Guidance is deliberately wider than authority to stage a preview. */
export function isRobinClientEmailChangeRequest(text: string) {
  const request = ownerRequest(text);
  const action = /\b(?:change|update|correct|replace|edit|amend|set|add|switch|changing|updating|editing)\b/iu.exec(request);
  if (!action) return false;
  const target = request.slice(action.index + action[0].length).trim();
  return contactNoun.test(target) || (actionHead.test(request) &&
    (/\be-?mail\s+(?:to|with|as)\s+\S+@/iu.test(target) || /^\S+@\S+\s+to\s+\S+@/iu.test(target) || parseEmailCommand(request) !== null));
}

/** Only one explicit instruction in this owner turn. No model, memory or forwarded instructions. */
export function parseRobinClientEmailChangeRequest(text: string): ClientEmailCommand | null {
  return parseEmailCommand(ownerRequest(text));
}

function parseEmailCommand(request: string): ClientEmailCommand | null {
  const head = actionHead.exec(request);
  if (!head) return null;
  const requireEmpty = head[1].toLowerCase() === 'add';
  const command = request.slice(head[0].length).replace(/[.!?]$/u, '').replace(/,?\s+please$/iu, '');
  const reversed = /^(.+?)\s+to\s+(\S+)\s+for\s+(.+)$/iu.exec(command);
  const normalized = reversed && bareClient.test(reversed[1])
    ? 'email for ' + reversed[3] + ' to ' + reversed[2] : command;
  const match = /^(.+?)(?:\s+from\s+(\S+))?(?:\s+(?:to|with|as)\s+|:\s*)(\S+)$/iu.exec(normalized);
  if (!match) return null;
  const [, target, from, to] = match;
  const newEmail = email(to);
  const oldEmail = from ? email(from) : null;
  if (!newEmail || (from && (!oldEmail || requireEmpty)) || oldEmail === newEmail || /[,;:"“”]/u.test(to + (from ?? ''))) return null;
  if (bareClient.test(target)) {
    return oldEmail ? { clientId: null, clientName: null, oldEmail, newEmail } : null;
  }
  const rawIdentity = (namedOwner.exec(target)?.[1] ?? emailFor.exec(target)?.[1])?.trim();
  if (!rawIdentity || unspecifiedClient.test(rawIdentity)) return null;
  const addresses = { oldEmail, newEmail, ...(requireEmpty ? { requireEmpty: true as const } : {}) };
  const clientId = stableClient.exec(rawIdentity)?.[1].toLowerCase() ?? null;
  if (clientId && uuid.test(clientId)) return { clientId, clientName: null, ...addresses };
  const clientName = rawIdentity.replace(/^(?:the\s+)?(?:existing\s+)?(?:client|customer)(?:\s+(?:named|called))?\s+/iu, '').trim();
  if (!eligibleName.test(clientName) || unspecifiedClient.test(clientName) || /\b(?:and|or|also|then)\b/iu.test(clientName)) return null;
  return { clientId: null, clientName, ...addresses };
}

const field = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);

const isoTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const validCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function parseRobinClientEmailChange(input: unknown): RobinClientEmailChange | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  const clientId = row.client_id;
  const clientName = row.client_name;
  const oldEmail = email(row.old_email);
  const newEmail = email(row.new_email);
  const appliedAt = row.applied_at;
  const applied = isoTimestamp(appliedAt);
  const legacyProjectLinks = row.legacy_project_links;
  const legacySourcingLinks = row.legacy_sourcing_links;
  if (typeof clientId !== 'string' || !uuid.test(clientId) || !field(clientName, 160) ||
    !newEmail || oldEmail !== row.old_email || newEmail !== row.new_email || oldEmail === newEmail ||
    (appliedAt !== null && !applied) || (row.applied !== undefined && row.applied !== applied) ||
    !validCount(legacyProjectLinks) || !validCount(legacySourcingLinks) || !Array.isArray(row.projects)) return null;

  if (oldEmail === null && row.projects.length) return null;

  const projects: RobinClientEmailChange['projects'] = [];
  const projectIds = new Set<string>();
  for (const value of row.projects) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { project_id: id, title, published, expires_at: expiresAt } = value as Record<string, unknown>;
    if (typeof id !== 'string' || !uuid.test(id) || projectIds.has(id.toLowerCase()) || !field(title, 160) || typeof published !== 'boolean' || !isoTimestamp(expiresAt)) return null;
    projectIds.add(id.toLowerCase());
    projects.push({ id, title, published, expiresAt });
  }
  return { clientId, clientName, oldEmail, newEmail, projects, legacyProjectLinks, legacySourcingLinks, applied };
}

function dbStatus(row: unknown) {
  return row && typeof row === 'object' && 'status' in row && typeof row.status === 'string' ? row.status : '';
}

type PrepareKind = 'draft' | 'applied' | 'missing' | 'duplicate' | 'ambiguous' | 'not-found' | 'same'
  | 'unverified' | 'shared-access' | 'stale' | 'unavailable';

function holdKind(status: string): PrepareKind {
  if (status === 'email_collision' || status === '23505') return 'duplicate';
  if (status === 'client_ambiguous' || status === '21000') return 'ambiguous';
  if (status === 'client_missing') return 'not-found';
  if (status === 'no_change') return 'same';
  if (status === 'new_email_unverified') return 'unverified';
  if (status === 'shared_access') return 'shared-access';
  if (status === 'stale' || status === '40001') return 'stale';
  return 'unavailable';
}

export const robinEmailPrepareCopy: Record<PrepareKind, string> = {
  draft: 'Check the contact details and Client Viewer access on the card below. Only the confirmation button applies the change.',
  applied: 'This exact change was already applied. No email was sent.',
  missing: 'I can prepare a client email change for review. Send the exact client name and new address in one message, like “Change the email for Alex Smith to new@example.com”. Only the confirmation button saves it.',
  duplicate: 'That email is already used by another client. Nothing changed.',
  ambiguous: 'More than one client matches. Try “Change the client email from old@example.com to new@example.com” using their actual addresses. Nothing changed.',
  'not-found': 'I couldn’t find an exact match. Check the name in Clients, or try “Change the client email from old@example.com to new@example.com” with their actual addresses. Nothing changed.',
  same: 'That client already uses this email. Nothing changed.',
  unverified: 'The new address must already be verified before these Client Viewer grants can move. Nothing changed, and no invite was sent.',
  'shared-access': 'That access overlaps with another client or cannot be safely moved. Nothing changed.',
  stale: 'The client or their access changed since review. Ask for a fresh preview. Nothing changed.',
  unavailable: 'I couldn’t prepare a verified preview. Nothing changed.'
};

/** Generate only an immutable preview; this function has no apply capability. */
export async function prepareRobinClientEmailChange(
  ownerText: string,
  stage: (input: ClientEmailCommand) => Promise<{ data?: unknown; errorCode?: string }>
): Promise<{ kind: PrepareKind }> {
  const command = parseRobinClientEmailChangeRequest(ownerText);
  if (!command) return { kind: 'missing' };
  try {
    const { data, errorCode } = await stage(command);
    const status = dbStatus(data);
    if (errorCode || (status !== 'ready' && status !== 'applied')) return { kind: holdKind(errorCode ?? status) };
    const preview = parseRobinClientEmailChange(data);
    if (!preview || preview.newEmail !== command.newEmail || (command.oldEmail && preview.oldEmail !== command.oldEmail)
      || (command.requireEmpty && preview.oldEmail !== null)
      || (command.clientId && preview.clientId !== command.clientId)
      || (command.clientName && key(preview.clientName) !== key(command.clientName)) || preview.applied !== (status === 'applied')) {
      return { kind: 'unavailable' };
    }
    return { kind: preview.applied ? 'applied' : 'draft' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function robinClientEmailChangeApplyResult(input?: unknown, errorCode?: string): RobinClientEmailChangeResult {
  const status = dbStatus(input);
  if (!errorCode && status === 'applied') {
    const change = parseRobinClientEmailChange(input);
    if (change?.applied) return { ok: true, change };
  }
  if (errorCode === '42501') return { ok: false, error: 'Only the signed-in studio owner can approve this change.' };
  const kind = holdKind(errorCode ?? status);
  return { ok: false, error: kind !== 'unavailable' ? robinEmailPrepareCopy[kind]
    : 'The change could not be confirmed. Refresh this reply to check before trying again.' };
}

export async function readRobinClientEmailChanges<T extends IntakeMessage>(
  db: Pick<SupabaseClient, 'from'>, messages: T[]
): Promise<(T & { clientEmailChange?: RobinClientEmailChange })[]> {
  const ids = new Set(messages.filter(({ author, state }) => author === 'michael' && state === 'sent').map(({ id }) => id));
  if (!ids.size) return messages;
  try {
    const { data, error } = await db.from('studio_robin_client_email_changes')
      .select('reply_id,client_id,client_name,old_email,new_email,projects,applied_at,legacy_project_links,legacy_sourcing_links').in('reply_id', [...ids]);
    if (error || !Array.isArray(data)) return messages;
    const byReply = new Map<string, RobinClientEmailChange>();
    for (const row of data) {
      const change = ids.has(row.reply_id) && parseRobinClientEmailChange(row);
      if (change) byReply.set(row.reply_id, change);
    }
    return messages.map((message) => {
      const clientEmailChange = byReply.get(message.id);
      return clientEmailChange ? { ...message, clientEmailChange } : message;
    });
  } catch {
    return messages;
  }
}

/** Neither optional feature can make the underlying conversation unavailable. */
export async function readRobinActionMetadata<T extends IntakeMessage>(
  db: Pick<SupabaseClient, 'from'>, messages: T[], options: { outbound?: boolean } = {}
) {
  const [intakes, changes] = await Promise.all([
    robinIntakeFlag(process.env.STUDIO_ROBIN_INTAKE_ENABLED) ? readRobinIntake(db, messages) : messages,
    robinClientEmailChangeFlag(process.env.STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED) ? readRobinClientEmailChanges(db, messages) : messages
  ]);
  const merged = messages.map((_message, index) => ({ ...intakes[index], ...changes[index] }));
  const [actions, requests] = await Promise.all([
    readRobinChatActions(db, merged, options),
    readRobinChatRequests(db, merged)
  ]);
  return actions.map((message, index) => requests[index]?.request
    ? { ...message, request: requests[index].request } : message);
}
