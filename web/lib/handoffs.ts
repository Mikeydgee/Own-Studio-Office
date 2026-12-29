import { team, type Agent } from './studio.ts';

export const handoffMaxHops = 8;
export const handoffPayloadLimit = 10_000;
export const handoffReasonMin = 8;
export const handoffReasonMax = 400;

export type HandoffStatus = 'queued' | 'accepted' | 'completed';

export interface Handoff {
  id: string;
  chain_id: string;
  parent_id: string | null;
  source_task_id: string | null;
  task_id: string | null;
  hop: number;
  from_agent: Agent;
  to_agent: Agent;
  subject: string;
  message: string;
  payload: Record<string, unknown>;
  exception_reason: string | null;
  sensitive: boolean;
  status: HandoffStatus;
  created_by: string | null;
  created_at: string;
  accepted_at: string | null;
  completed_at: string | null;
}

export interface HandoffRequest {
  to: Agent;
  subject: string;
  message: string;
  data: Record<string, unknown>;
  reason: string | null;
}

export type HandoffValidation =
  | { ok: true; value: HandoffRequest }
  | { ok: false; error: string };

export interface HandoffDraftInput {
  from: Agent;
  to: string;
  subject: string;
  message: string;
  payload: unknown;
  reason: string | null;
  fallbackSubject?: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isAgent(value: unknown): value is Agent {
  return typeof value === 'string' && Object.hasOwn(team, value);
}

export function handoffNeedsReason(from: Agent, to: Agent) {
  return from !== 'michael' && to !== 'michael';
}

function hasControl(value: string, allowLineBreaks = false) {
  return allowLineBreaks
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    : /[\u0000-\u001f\u007f]/.test(value);
}

/** Validate one handoff before the database or worker can create a task. */
export function validateHandoff(input: HandoffDraftInput): HandoffValidation {
  if (!isAgent(input.from)) return { ok: false, error: 'The sending agent is not recognised.' };
  const to = input.to.trim().toLowerCase();
  if (!isAgent(to)) return { ok: false, error: 'Choose a valid receiving agent.' };
  if (to === input.from) return { ok: false, error: 'An agent cannot hand work to itself.' };

  const subject = (input.subject.trim() || input.fallbackSubject?.trim() || '').slice(0, 160);
  if (!subject) return { ok: false, error: 'Add a subject for the next agent.' };
  if (hasControl(subject)) return { ok: false, error: 'The subject contains characters that are not allowed.' };

  const message = input.message.trim().slice(0, 8000);
  if (!message) return { ok: false, error: 'Add the message or instructions for the next agent.' };
  if (hasControl(message, true)) return { ok: false, error: 'The message contains characters that are not allowed.' };

  const data = input.payload === undefined || input.payload === null ? {} : record(input.payload);
  if (!data) return { ok: false, error: 'Shared data must be a JSON object.' };
  const serialised = JSON.stringify(data);
  if (new TextEncoder().encode(serialised).length > handoffPayloadLimit) {
    return { ok: false, error: 'Shared data is too large. Send only the facts the next agent needs.' };
  }

  const reason = input.reason?.trim() || null;
  if (reason && (reason.length < handoffReasonMin || reason.length > handoffReasonMax || hasControl(reason))) {
    return { ok: false, error: `Give a one-line exception reason of ${handoffReasonMin} to ${handoffReasonMax} characters.` };
  }
  if (handoffNeedsReason(input.from, to) && !reason) {
    return { ok: false, error: 'A direct handoff needs a specific exception reason. The default route is Michael.' };
  }

  return {
    ok: true,
    value: { to, subject, message, data, reason }
  };
}

/** Read the optional handoff recommendation in a model draft. */
export function parseHandoff(text: string, from: Agent, fallbackSubject: string): HandoffRequest | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    return null;
  }
  const root = record(raw);
  const handoff = record(root?.handoff);
  if (!root || !handoff) return null;
  const to = typeof handoff.to === 'string' ? handoff.to : '';
  const subject = typeof handoff.subject === 'string' ? handoff.subject : fallbackSubject;
  const message = typeof handoff.message === 'string' ? handoff.message : '';
  const payload = handoff.data ?? handoff.payload ?? {};
  const reason = typeof handoff.reason === 'string' ? handoff.reason
    : typeof handoff.exceptionReason === 'string' ? handoff.exceptionReason : null;
  const result = validateHandoff({ from, to, subject, message, payload, reason, fallbackSubject });
  return result.ok ? result.value : null;
}

/** A useful starting payload for the manual form. Keeps the handoff small. */
export function defaultHandoffPayload(task: {
  id: string;
  source_ref?: string | null;
  result?: string | null;
  draft_sections?: { summary: string } | null;
}) {
  const summary = (task.draft_sections?.summary || task.result || '').trim().slice(0, 2000);
  return {
    task_id: task.id,
    ...(task.source_ref ? { reference: task.source_ref } : {}),
    ...(summary ? { summary } : {})
  };
}

export function handoffSummary(rows: Handoff[]) {
  return {
    messages: rows.length,
    open: rows.filter((row) => row.status === 'queued' || row.status === 'accepted').length,
    throughMichael: rows.filter((row) => row.to_agent === 'michael').length,
    direct: rows.filter((row) => row.from_agent !== 'michael' && row.to_agent !== 'michael').length,
    longestChain: rows.reduce((max, row) => Math.max(max, row.hop), 0)
  };
}

/** Group a task's handoffs into one chronological chain, newest chain first. */
export function groupHandoffs(rows: Handoff[]) {
  const chains = new Map<string, Handoff[]>();
  for (const row of rows) {
    const chain = chains.get(row.chain_id) ?? [];
    chain.push(row);
    chains.set(row.chain_id, chain);
  }
  return [...chains.entries()].map(([chainId, chain]) => ({
    chainId,
    rows: [...chain].sort((a, b) => a.hop - b.hop || a.created_at.localeCompare(b.created_at))
  })).sort((a, b) => {
    const latest = (chain: Handoff[]) => chain[chain.length - 1]?.created_at ?? '';
    return latest(b.rows).localeCompare(latest(a.rows));
  });
}

export interface HandoffRouteInfo {
  kind: 'through-michael' | 'from-michael' | 'direct-exception';
  label: string;
  rule: string;
  exceptionReason: string | null;
  ruleBroken: boolean;
}

/** Say which routing rule applied to a hop, in plain words. */
export function handoffRoute(row: Pick<Handoff, 'from_agent' | 'to_agent' | 'exception_reason'>): HandoffRouteInfo {
  const from = team[row.from_agent]?.name ?? row.from_agent;
  const to = team[row.to_agent]?.name ?? row.to_agent;
  const exceptionReason = row.exception_reason?.trim() || null;
  if (row.to_agent === 'michael') {
    return {
      kind: 'through-michael', label: 'Through Michael',
      rule: `${from} sent this to Michael, the default route. Michael decides who acts next.`,
      exceptionReason, ruleBroken: false
    };
  }
  if (row.from_agent === 'michael') {
    return {
      kind: 'from-michael', label: 'From Michael',
      rule: `Michael sent this directly to ${to}. A handoff from Michael needs no exception reason.`,
      exceptionReason, ruleBroken: false
    };
  }
  return {
    kind: 'direct-exception', label: 'Direct exception',
    rule: exceptionReason
      ? `${from} sent this directly to ${to}. Recorded reason: ${exceptionReason}`
      : `${from} sent this directly to ${to}, but no exception reason is recorded.`,
    exceptionReason, ruleBroken: !exceptionReason
  };
}

export interface HandoffReasonCheck {
  ok: boolean;
  state: 'optional' | 'ok' | 'missing' | 'short' | 'long' | 'control';
  message: string;
  length: number;
}

/** Inline check for the exception reason. Matches validateHandoff and the database rule. */
export function handoffReasonState(value: string, required: boolean): HandoffReasonCheck {
  const reason = value.trim();
  const length = reason.length;
  if (!reason) {
    return required
      ? { ok: false, state: 'missing', message: `Add a one-line exception reason of ${handoffReasonMin} to ${handoffReasonMax} characters.`, length }
      : { ok: true, state: 'optional', message: 'Optional for this route. Add a reason if it helps the audit trail.', length };
  }
  if (hasControl(reason)) {
    return { ok: false, state: 'control', message: 'The exception reason contains characters that are not allowed.', length };
  }
  if (length < handoffReasonMin) {
    const missing = handoffReasonMin - length;
    return {
      ok: false, state: 'short', length,
      message: `Add ${missing} more character${missing === 1 ? '' : 's'}. A reason needs ${handoffReasonMin} to ${handoffReasonMax} characters.`
    };
  }
  if (length > handoffReasonMax) {
    return { ok: false, state: 'long', message: `Shorten the reason to ${handoffReasonMax} characters or fewer.`, length };
  }
  return {
    ok: true, state: 'ok', length,
    message: required ? 'This reason is recorded with the direct handoff.' : 'Optional note recorded with this handoff.'
  };
}

export interface HandoffPayloadFact {
  key: string;
  value: string;
}

function factValue(value: unknown): string {
  if (typeof value === 'string') {
    const clean = value.replace(/\s+/g, ' ').trim();
    if (!clean) return 'empty';
    return clean.length > 72 ? `${clean.slice(0, 71)}…` : clean;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return 'empty';
  if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? '' : 's'}`;
  if (typeof value === 'object') {
    const count = Object.keys(value as Record<string, unknown>).length;
    return `${count} field${count === 1 ? '' : 's'}`;
  }
  return String(value);
}

/** Short facts for a payload so the shared data is readable at a glance. */
export function handoffPayloadFacts(payload: unknown, limit = 4) {
  const data = record(payload) ?? {};
  const entries = Object.entries(data);
  const facts = entries.slice(0, limit).map(([key, value]) => ({ key, value: factValue(value) }));
  return { facts, total: entries.length, more: Math.max(0, entries.length - facts.length), empty: entries.length === 0 };
}

/** One line that says what a hop carries, without the JSON wall. */
export function handoffCarries(payload: unknown, limit = 3): string {
  const { facts, more, empty } = handoffPayloadFacts(payload, limit);
  if (empty) return 'No shared data';
  const text = facts.map((fact) => `${fact.key}: ${fact.value}`).join(' · ');
  return more > 0 ? `${text} · +${more} more` : text;
}

export type HandoffTaskLookup = 'found' | 'missing' | 'unavailable' | 'none';

export interface HandoffTaskPreview {
  id: string;
  title: string;
  status: string;
  agent: Agent;
  due_at: string | null;
}

export interface HandoffTaskPreviewLookup {
  tasks?: Record<string, HandoffTaskPreview>;
  unavailable?: boolean;
}

/** Whether the receiving task can be previewed. `none` means the link was removed. */
export function handoffTaskLookup(
  row: Pick<Handoff, 'task_id'>, lookup?: HandoffTaskPreviewLookup
): HandoffTaskLookup {
  if (!row.task_id) return 'none';
  if (!lookup) return 'found';
  if (lookup.unavailable) return 'unavailable';
  if (!lookup.tasks) return 'found';
  return Object.hasOwn(lookup.tasks, row.task_id) ? 'found' : 'missing';
}

export interface HandoffHopState {
  status: 'queued' | 'accepted' | 'completed' | 'blocked';
  statusLabel: string;
  holder: Agent | null;
  nextStep: string;
  blockedReason: string | null;
}

/** One hop in plain words: its state, who must act next and what happens now. */
export function handoffHopState(
  row: Pick<Handoff, 'to_agent' | 'status' | 'task_id'>, lookup?: HandoffTaskLookup
): HandoffHopState {
  const resolved = lookup ?? handoffTaskLookup(row);
  const name = team[row.to_agent]?.name ?? row.to_agent;
  if (resolved === 'none' || resolved === 'missing') {
    const removed = resolved === 'none'
      ? 'The receiving task was removed.'
      : 'The receiving task is not available. It may have been removed.';
    if (row.status === 'completed') {
      return {
        status: 'completed', statusLabel: 'Complete', holder: null,
        nextStep: `${name} finished this task. ${removed}`, blockedReason: null
      };
    }
    return {
      status: 'blocked', statusLabel: 'Blocked', holder: null, blockedReason: removed,
      nextStep: resolved === 'none'
        ? 'Send the handoff again from the source task so the work can continue.'
        : 'Check the receiving task on Today, or send the handoff again from the source task.'
    };
  }
  if (row.status === 'completed') {
    return {
      status: 'completed', statusLabel: 'Complete', holder: null,
      nextStep: `No one is waiting. ${name} finished this task.`, blockedReason: null
    };
  }
  if (row.status === 'accepted') {
    return {
      status: 'accepted', statusLabel: 'With the agent', holder: row.to_agent,
      nextStep: `${name} is working on this task. It moves to Complete when the task is finished.`, blockedReason: null
    };
  }
  return {
    status: 'queued', statusLabel: 'Queued', holder: row.to_agent,
    nextStep: `${name} must start this task on Today. It is queued for them.`, blockedReason: null
  };
}

export interface HandoffChainState {
  chainId: string;
  subject: string;
  hops: number;
  from: Agent;
  to: Agent;
  route: Agent[];
  first: Handoff;
  latest: Handoff;
  status: HandoffHopState['status'];
  statusLabel: string;
  holder: Agent | null;
  waitingOn: string;
  nextStep: string;
  blockedReason: string | null;
  carries: string;
  payload: Record<string, unknown>;
  payloadKeys: number;
  open: boolean;
  ownerOnly: boolean;
  finance: boolean;
  hasException: boolean;
  direct: boolean;
  startedAt: string;
  updatedAt: string;
}

/** The whole chain as one short, readable route card. */
export function handoffChainState(rows: Handoff[], lookup?: HandoffTaskPreviewLookup): HandoffChainState {
  if (!rows.length) throw new Error('A handoff chain needs at least one hop.');
  const ordered = [...rows].sort((a, b) => a.hop - b.hop || a.created_at.localeCompare(b.created_at));
  const first = ordered[0];
  const latest = ordered[ordered.length - 1];
  const route: Agent[] = [first.from_agent];
  for (const row of ordered) {
    if (route[route.length - 1] !== row.to_agent) route.push(row.to_agent);
  }
  const hop = handoffHopState(latest, handoffTaskLookup(latest, lookup));
  const finance = ordered.some((row) => row.from_agent === 'oscar' || row.to_agent === 'oscar');
  const payload = record(latest.payload) ?? {};
  const holder = hop.holder;
  return {
    chainId: latest.chain_id,
    subject: latest.subject,
    hops: ordered.length,
    from: first.from_agent,
    to: latest.to_agent,
    route, first, latest,
    status: hop.status,
    statusLabel: hop.statusLabel,
    holder,
    waitingOn: hop.status === 'completed' ? 'Nobody' : hop.status === 'blocked' ? 'Blocked' : holder ? (team[holder]?.name ?? holder) : 'Nobody',
    nextStep: hop.nextStep,
    blockedReason: hop.blockedReason,
    carries: handoffCarries(latest.payload),
    payload,
    payloadKeys: Object.keys(payload).length,
    open: hop.status === 'queued' || hop.status === 'accepted',
    ownerOnly: finance || ordered.some((row) => row.sensitive),
    finance,
    hasException: ordered.some((row) => Boolean(row.exception_reason?.trim())),
    direct: ordered.some((row) => row.from_agent !== 'michael' && row.to_agent !== 'michael'),
    startedAt: first.created_at,
    updatedAt: latest.created_at
  };
}

const handoffDateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric'
});
const handoffClockFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

/** A hop time on the studio clock, in Europe/London. */
export function handoffWhen(value: string | null | undefined): string {
  if (!value) return 'Time not recorded';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Time not recorded';
  return `${handoffDateFormat.format(date)}, ${handoffClockFormat.format(date)}`;
}

export interface HandoffTaskLink {
  href: string;
  label: string;
  kind: 'receiving' | 'source';
}

/** Links to the tasks on Today, leaving out the task already on screen. */
export function handoffTaskLinks(row: Pick<Handoff, 'source_task_id' | 'task_id'>, currentTaskId?: string): HandoffTaskLink[] {
  const links: HandoffTaskLink[] = [];
  if (row.task_id && row.task_id !== currentTaskId) {
    links.push({ href: `/?task=${row.task_id}#review`, label: 'Open receiving task in Today', kind: 'receiving' });
  }
  if (row.source_task_id && row.source_task_id !== currentTaskId) {
    links.push({ href: `/?task=${row.source_task_id}#review`, label: 'Open source task in Today', kind: 'source' });
  }
  return links;
}

/** One clear primary action for a hop: the receiving task, or the source task when it is gone. */
export function handoffPrimaryAction(row: Pick<Handoff, 'source_task_id' | 'task_id'>, currentTaskId?: string): HandoffTaskLink | null {
  const links = handoffTaskLinks(row, currentTaskId);
  return links.find((link) => link.kind === 'receiving') ?? links[0] ?? null;
}

export interface HandoffOutgoingState {
  canSend: boolean;
  reason: string | null;
  openRecipient: Agent | null;
  atHopLimit: boolean;
}

/** Why this task cannot send another handoff yet, or that it can. */
export function handoffOutgoingState(task: { id: string; status: string; agent: Agent }, rows: Handoff[]): HandoffOutgoingState {
  if (task.status === 'running') {
    return { canSend: false, reason: 'Wait for the current draft to finish before sending a handoff.', openRecipient: null, atHopLimit: false };
  }
  const open = rows.find((row) => row.source_task_id === task.id && (row.status === 'queued' || row.status === 'accepted'));
  if (open) {
    const name = team[open.to_agent]?.name ?? open.to_agent;
    return {
      canSend: false, openRecipient: open.to_agent, atHopLimit: false,
      reason: `This task already has an open handoff with ${name}. Wait for it to finish before sending another.`
    };
  }
  const chainIds = new Set(rows.filter((row) => row.task_id === task.id || row.source_task_id === task.id).map((row) => row.chain_id));
  const maxHop = rows.filter((row) => chainIds.has(row.chain_id)).reduce((max, row) => Math.max(max, row.hop), 0);
  if (maxHop >= handoffMaxHops) {
    return {
      canSend: false, reason: `This handoff chain is at its ${handoffMaxHops}-hop limit. Finish the work on this task or start a new task.`,
      openRecipient: null, atHopLimit: true
    };
  }
  return { canSend: true, reason: null, openRecipient: null, atHopLimit: false };
}

export type HandoffFilter = 'all' | 'open' | 'through-michael' | 'direct';

/** Filter chains by what the owner or staff member needs to see now. */
export function handoffFilterMatches(rows: Handoff[], filter: HandoffFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'open') return rows.some((row) => row.status === 'queued' || row.status === 'accepted');
  if (filter === 'through-michael') return rows.some((row) => row.to_agent === 'michael');
  return rows.some((row) => row.from_agent !== 'michael' && row.to_agent !== 'michael');
}
