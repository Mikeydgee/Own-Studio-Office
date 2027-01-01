import { isInternalTask } from './internal-message.ts';
import { team, type Agent, type Task } from './studio.ts';
import { taskQuestionBlocked, type TaskQuestion, type WaitingTaskQuestion } from './task-questions.ts';

export const handoffMaxHops = 8;
export const handoffPayloadLimit = 10_000;
export const handoffReasonMin = 8;
export const handoffReasonMax = 400;

export type HandoffStatus = 'queued' | 'accepted' | 'completed';

export const handoffStatusLabel: Record<HandoffStatus, string> = {
  queued: 'Queued', accepted: 'With the agent', completed: 'Complete'
};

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
    return { ok: false, error: 'A direct handoff needs a specific exception reason. The default route is Robin Banks.' };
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
  const hub = team.michael.name;
  const exceptionReason = row.exception_reason?.trim() || null;
  if (row.to_agent === 'michael') {
    return {
      kind: 'through-michael', label: `Through ${hub}`,
      rule: `${from} sent this to ${hub}, the default route. ${hub} decides who acts next.`,
      exceptionReason, ruleBroken: false
    };
  }
  if (row.from_agent === 'michael') {
    return {
      kind: 'from-michael', label: `From ${hub}`,
      rule: `${hub} sent this directly to ${to}. A handoff from ${hub} needs no exception reason.`,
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
  due_at?: string | null;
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

export type HandoffMapTask = Pick<Task, 'id' | 'title' | 'status' | 'agent'> & { due_at?: string | null };
export type HandoffMapTasks = Record<string, HandoffMapTask>;
export type HandoffBranchState = 'complete' | 'open';
export type HandoffGroupState = 'complete' | 'segments' | 'open';

export interface HandoffMapBranch {
  chainId: string;
  rows: Handoff[];
  state: HandoffBranchState;
  label: string;
}

export interface HandoffMapGroup {
  key: string;
  rootTaskId: string | null;
  title: string;
  rootTask: HandoffMapTask | null;
  branches: HandoffMapBranch[];
  complete: number;
  open: number;
  state: HandoffGroupState;
  label: string;
}

function lastHandoff(rows: Handoff[]) {
  return rows[rows.length - 1];
}

/** The current end of one route, in words that say whether it came back. */
export function handoffBranch(rows: Handoff[]): HandoffMapBranch {
  const ordered = [...rows].sort((a, b) => a.hop - b.hop || a.created_at.localeCompare(b.created_at));
  const last = lastHandoff(ordered);
  if (!last) return { chainId: '', rows: ordered, state: 'open', label: 'No route yet' };
  const to = team[last.to_agent].name;
  if (last.status === 'completed') {
    return {
      chainId: last.chain_id,
      rows: ordered,
      state: 'complete',
      label: last.to_agent === 'michael' ? 'Back with Robin Banks' : `Complete at ${to}`
    };
  }
  return {
    chainId: last.chain_id,
    rows: ordered,
    state: 'open',
    label: last.status === 'accepted' ? `With ${to}` : `Queued for ${to}`
  };
}

/**
 * Group handoffs by the task that started the request. A request can have more
 * than one route when work went to different desks. The group label says if it
 * came back in one piece, is still out, or has come back in parts.
 */
export function handoffMapGroups(rows: Handoff[], tasks: HandoffMapTasks = {}): HandoffMapGroup[] {
  const roots = new Map<string, { rootTaskId: string | null; chains: Handoff[][] }>();
  for (const chain of groupHandoffs(rows)) {
    const first = chain.rows[0];
    const payloadTask = typeof first?.payload?.task_id === 'string' ? first.payload.task_id : null;
    const sourceTask = first?.source_task_id ?? payloadTask;
    const key = sourceTask ?? chain.chainId;
    const entry = roots.get(key) ?? { rootTaskId: sourceTask ?? null, chains: [] };
    entry.chains.push(chain.rows);
    roots.set(key, entry);
  }

  const groups: HandoffMapGroup[] = [];
  for (const [key, entry] of roots) {
    const branches = entry.chains
      .map((chainRows) => handoffBranch(chainRows))
      .sort((a, b) => (a.rows[0]?.created_at ?? '').localeCompare(b.rows[0]?.created_at ?? ''));
    if (!branches.length) continue;
    const rootTaskId = entry.rootTaskId;
    const rootTask = rootTaskId ? tasks[rootTaskId] ?? null : null;
    const first = branches[0]?.rows[0];
    const completeBranches = branches.filter((branch) => branch.state === 'complete');
    const complete = completeBranches.length;
    const returnedComplete = completeBranches.filter((branch) =>
      lastHandoff(branch.rows)?.to_agent === 'michael').length;
    const open = branches.length - complete;
    const state: HandoffGroupState = complete === branches.length
      ? 'complete' : complete > 0 ? 'segments' : 'open';
    const endsWithMichael = branches.every((branch) => lastHandoff(branch.rows)?.to_agent === 'michael');
    const singleLast = branches[0] ? lastHandoff(branches[0].rows) : undefined;
    const singleTo = singleLast ? team[singleLast.to_agent].name : 'the last desk';
    const label = state === 'complete'
      ? branches.length > 1
        ? endsWithMichael ? `All ${branches.length} parts back` : `All ${branches.length} parts complete`
        : endsWithMichael ? 'Back in one piece' : `Complete at ${singleTo}`
      : state === 'segments'
        ? returnedComplete === complete
          ? `${complete} of ${branches.length} parts back`
          : `${complete} of ${branches.length} parts complete`
        : `${branches.length} ${branches.length === 1 ? 'route' : 'routes'} still out`;
    groups.push({
      key,
      rootTaskId,
      title: rootTask?.title || first?.subject || 'Request',
      rootTask,
      branches,
      complete,
      open,
      state,
      label
    });
  }

  return groups.sort((a, b) => {
    const latest = (group: HandoffMapGroup) => Math.max(...group.branches.map((branch) =>
      Date.parse(lastHandoff(branch.rows)?.created_at ?? '') || 0));
    return latest(b) - latest(a);
  });
}

/** Every task in one map group, including the origin and every hop task. */
export function handoffMapTaskIds(group: HandoffMapGroup) {

  const ids = new Set<string>();
  if (group.rootTaskId) ids.add(group.rootTaskId);
  for (const branch of group.branches) {
    for (const row of branch.rows) {
      if (row.source_task_id) ids.add(row.source_task_id);
      if (row.task_id) ids.add(row.task_id);
    }
  }
  return ids;
}

export interface HandoffMapSection {
  group: HandoffMapGroup;
  questions: TaskQuestion[];
}

/** A task with only a question still gets a map. */
export function handoffMapQuestionGroup(task: HandoffMapTask, questions: TaskQuestion[]): HandoffMapGroup {
  const waiting = questions.some((question) => taskQuestionBlocked(question));
  return {
    key: task.id, rootTaskId: task.id, title: task.title, rootTask: task,
    branches: [], complete: 0, open: 0,
    state: waiting ? 'open' : 'complete',
    label: waiting ? 'With Robin Banks for information' : 'Answer returned'
  };
}

/**
 * Merge the handoff task questions with every waiting one. A task with only a
 * question is not in the handoff list, so it is added with its own task row.
 */
export function mergeHandoffQuestions(
  tasks: HandoffMapTasks, latest: TaskQuestion[], waiting: WaitingTaskQuestion[]
) {
  const mergedTasks: HandoffMapTasks = { ...tasks };
  const questions = new Map<string, TaskQuestion>(latest.map((question) => [question.id, question]));
  for (const question of waiting) {
    questions.set(question.id, question);
    if (!mergedTasks[question.task_id]) {
      mergedTasks[question.task_id] = {
        id: question.task_id, title: question.task_title,
        status: question.task_status, agent: question.task_agent
      };
    }
  }
  return { tasks: mergedTasks, questions: [...questions.values()] };
}

export type HandoffTone = 'action' | 'progress' | 'waiting' | 'done' | 'alert';

/**
 * One handoff step in plain words. The receiving task decides the state, so a
 * step whose desk has drafted a reply says it is waiting for the owner.
 */
export function handoffStepView(
  row: Pick<Handoff, 'to_agent' | 'status'>, task?: Pick<Task, 'status'> | null
): { tone: HandoffTone; label: string } {
  const name = team[row.to_agent].name;
  if (task?.status === 'review') return { tone: 'action', label: 'Waiting for your review' };
  if (task?.status === 'failed') return { tone: 'alert', label: 'Needs a check' };
  if (task?.status === 'running') return { tone: 'progress', label: `${name} is working on it` };
  if (task?.status === 'queued') return { tone: 'waiting', label: `Queued for ${name}` };
  if (task?.status === 'done' || row.status === 'completed') return { tone: 'done', label: 'Complete' };
  if (row.status === 'accepted') return { tone: 'progress', label: `With ${name}` };
  return { tone: 'waiting', label: `Queued for ${name}` };
}

/** The task fields the handoff page needs to show an action or an outcome. */
export interface HandoffTask extends HandoffMapTask {
  source_ref?: string | null;
  source_email?: string | null;
  result?: string | null;
  draft_sections?: { draft?: string | null; missing?: string[] | null; summary?: string | null } | null;
  chat_message_id?: string | null;
  mail_status?: string | null;
  document?: { id: string; title: string; body: string } | null;
}

export type HandoffOutcome =
  | { kind: 'working'; taskId: string; agent: Agent }
  | { kind: 'action'; taskId: string; label: string; href: string }
  | { kind: 'internal'; taskId: string; body: string; chatMessageId: string | null }
  | { kind: 'email'; taskId: string; recipient: string; subject: string; body: string; mailStatus: string | null; canSend: boolean }
  | { kind: 'document'; taskId: string; title: string; body: string }
  | { kind: 'result'; taskId: string; body: string }
  | { kind: 'none' };

/** The task that holds the current end of a request. */
export function handoffGroupTask(group: HandoffMapGroup, tasks: HandoffMapTasks = {}): HandoffTask | null {
  const lastOf = (rows: Handoff[]) => rows[rows.length - 1];
  const newest = [...group.branches]
    .sort((a, b) => (lastOf(a.rows)?.created_at ?? '').localeCompare(lastOf(b.rows)?.created_at ?? ''))
    .pop();
  const id = lastOf(newest?.rows ?? [])?.task_id ?? group.rootTaskId;
  const task = id ? tasks[id] : undefined;
  return task ? task as HandoffTask : null;
}

/**
 * What the owner sees at the end of a request: the outcome, or the one action
 * still needed. A step in progress says it is being worked on and nothing more.
 */
export function handoffOutcome(
  task: HandoffTask | null, questions: Pick<TaskQuestion, 'status'>[] = [], owner = true
): HandoffOutcome {
  if (!task) return { kind: 'none' };
  const href = `/?task=${task.id}#review`;
  if (questions.some((question) => question.status === 'waiting')) {
    return { kind: 'action', taskId: task.id, label: 'Answer the question', href: `/?task=${task.id}#task-question` };
  }
  if (task.status === 'queued' || task.status === 'running') {
    return { kind: 'working', taskId: task.id, agent: task.agent };
  }
  if (task.status === 'failed') {
    return { kind: 'action', taskId: task.id, label: 'Needs a check', href };
  }
  const draft = (task.draft_sections?.draft ?? '').trim();
  const internal = isInternalTask({
    agent: task.agent, source_ref: task.source_ref ?? null, source_email: task.source_email ?? null
  });
  if (internal) {
    const body = draft || task.result || '';
    if (task.chat_message_id) return { kind: 'internal', taskId: task.id, body, chatMessageId: task.chat_message_id };
    if (task.status === 'review') {
      return { kind: 'action', taskId: task.id, label: 'Send the internal note to chat', href };
    }
    return { kind: 'internal', taskId: task.id, body, chatMessageId: null };
  }
  if (task.document) {
    return { kind: 'document', taskId: task.id, title: task.document.title || task.title, body: task.document.body };
  }
  if (task.agent === 'iris' && (draft || task.result)) {
    return { kind: 'document', taskId: task.id, title: task.title, body: draft || task.result || '' };
  }
  if (draft) {
    const mailStatus = task.mail_status ?? null;
    return {
      kind: 'email', taskId: task.id, recipient: task.source_email ?? '', subject: task.title,
      body: draft, mailStatus, canSend: owner && task.status === 'review' && !mailStatus
    };
  }
  if (task.status === 'review') {
    const missing = task.draft_sections?.missing ?? [];
    return {
      kind: 'action', taskId: task.id,
      label: missing.length ? 'Needs more information' : 'Waiting for your review', href
    };
  }
  if (task.result) return { kind: 'result', taskId: task.id, body: task.result };
  return { kind: 'none' };
}

/** One question leg in plain words for the simplified request list. */
export function handoffQuestionView(question: Pick<TaskQuestion, 'status'>): { tone: HandoffTone; label: string } {
  return question.status === 'waiting'
    ? { tone: 'action', label: 'Waiting on Robin Banks' }
    : { tone: 'done', label: 'Robin Banks answered' };
}

/** The people on one route, in order: ["Ella Vator", "Robin Banks", "Justin Thyme"]. */
export function handoffRouteNames(rows: Pick<Handoff, 'from_agent' | 'to_agent'>[]): string[] {
  if (!rows.length) return [];
  const names = [team[rows[0].from_agent].name];
  for (const row of rows) names.push(team[row.to_agent].name);
  return names;
}

export interface HandoffRequestSummary {
  tone: HandoffTone;
  label: string;
  route: string;
  steps: number;
  /** The newest step, short enough to scan when the row is closed. */
  title: string;
  /** The task the request started from, shown only when the row is open. */
  origin: string;
}

/**
 * A short summary for a closed request row: the route, how many steps it has
 * and what it waits on. This is the one line a collapsed request shows.
 */
export function handoffRequestSummary(
  group: HandoffMapGroup, questions: TaskQuestion[], tasks: HandoffMapTasks = {}
): HandoffRequestSummary {
  const steps = group.branches.reduce((total, branch) => total + branch.rows.length, 0);
  const first = group.branches[0];
  const names = first ? handoffRouteNames(first.rows) : [];
  const route = group.branches.length > 1
    ? `${names[0]} → ${names[names.length - 1]} · ${group.branches.length} routes`
    : names.join(' → ');
  const lastStep = group.branches.flatMap((branch) => branch.rows)
    .reduce<Handoff | null>((latest, row) => !latest || row.created_at > latest.created_at ? row : latest, null);
  const title = (lastStep?.subject ?? group.title).replace(/^handoff:\s*/i, '').trim() || group.title;
  const origin = group.rootTask?.title?.trim() || group.title;
  if (questions.some((question) => question.status === 'waiting')) {
    return { tone: 'action', label: 'Waiting on Robin Banks', route, steps, title, origin };
  }
  const views = group.branches.flatMap((branch) => {
    const last = branch.rows[branch.rows.length - 1];
    const task = last?.task_id ? tasks[last.task_id] : undefined;
    return last ? [handoffStepView(last, task)] : [];
  });
  if (!views.length) {
    return questions.some((question) => question.status === 'answered')
      ? { tone: 'done', label: 'Answered', route, steps, title, origin }
      : { tone: 'waiting', label: 'Waiting', route, steps, title, origin };
  }
  const order: HandoffTone[] = ['action', 'alert', 'progress', 'waiting', 'done'];
  const tone = order.find((candidate) => views.some((view) => view.tone === candidate)) ?? 'done';
  const label = tone === 'done' ? 'Complete' : views.find((view) => view.tone === tone)!.label;
  return { tone, label, route, steps, title, origin };
}

/**
 * Attach separate question legs to the group that owns their task. A task with
 * only a question has no handoff, so it still gets its own group.
 */
export function handoffMapSections(
  rows: Handoff[], tasks: HandoffMapTasks = {}, questions: TaskQuestion[] = [], task?: HandoffMapTask
): HandoffMapSection[] {
  const groups = handoffMapGroups(rows, tasks);
  const covered = new Set(groups.flatMap((group) => [...handoffMapTaskIds(group)]));
  for (const question of questions) {
    if (covered.has(question.task_id)) continue;
    const mapTask = tasks[question.task_id] ?? (task?.id === question.task_id ? task : undefined);
    if (!mapTask) continue;
    covered.add(question.task_id);
    groups.push(handoffMapQuestionGroup(
      mapTask, questions.filter((item) => item.task_id === question.task_id)
    ));
  }
  return groups.map((group) => ({
    group,
    questions: questions.filter((question) => handoffMapTaskIds(group).has(question.task_id))
  }));
}
