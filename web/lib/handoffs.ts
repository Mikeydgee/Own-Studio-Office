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
