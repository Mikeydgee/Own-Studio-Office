import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteFact, saveFact, type Mem0Settings } from './mem0.ts';
import { team, type Agent } from './studio.ts';

export type MemoryArea = 'general' | 'customer' | 'document' | 'process' | 'automation';
export type MemoryApproval = 'none' | 'pending' | 'approved' | 'declined';
export type MemorySource = 'chat' | 'task' | 'handoff' | 'document' | 'approval' | 'manual';

/** What a fact applies to, and who wrote it. */
export interface MemoryContext {
  agent: Agent;
  area: MemoryArea;
  subject: string | null;
  subjectId: string | null;
  approval: MemoryApproval;
  source: MemorySource;
  sourceId: string | null;
}

export interface MemoryNote extends MemoryContext {
  id: string;
  body: string;
}

export interface MemoryState {
  facts: MemoryNote[];
  questions: MemoryNote[];
}

export interface MemoryReply {
  reply: string;
  fact: string | null;
  question: string | null;
  answered: string | null;
  /** The hidden Action line for a decision card, kept as raw JSON for the caller to parse. */
  action?: string | null;
}

export interface AgentMemoryDraft {
  body: string;
  area: MemoryArea;
  subject: string | null;
}

export const emptyMemory: MemoryState = { facts: [], questions: [] };
export const memoryFactLimit = 12;
export const memoryQuestionLimit = 6;
const noteLimit = 500;

const clean = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, noteLimit);
const empty = (value: string) => value.length < 3 || /^(?:none|nothing|n\/a|-+)$/i.test(value);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOrNull = (value: string | null | undefined) =>
  typeof value === 'string' && uuidPattern.test(value) ? value : null;

/**
 * Robin Banks ends his reply with short hidden lines. They are removed before the
 * owner sees the reply. A missing line is not an error.
 */
export function parseMemoryReply(text: string): MemoryReply {
  let fact: string | null = null;
  let question: string | null = null;
  let answered: string | null = null;
  let action: string | null = null;
  const kept: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^\s*(?:[-*•]\s*)?(memory|question|answered|action)\s*:\s*(.*)$/i.exec(line);
    if (!match) { kept.push(line); continue; }
    const value = clean(match[2]);
    const key = match[1].toLowerCase();
    if (key === 'memory') fact = empty(value) ? null : value;
    else if (key === 'question') question = empty(value) ? null : value;
    else if (key === 'action') action = empty(value) ? null : match[2].trim().slice(0, 8000) || null;
    else answered = empty(value) ? null : value;
  }
  return { reply: kept.join('\n').replace(/[ \t]+$/gm, '').trim(), fact, question, answered, action };
}

const asAgent = (value: unknown): Agent =>
  typeof value === 'string' && Object.hasOwn(team, value) ? value as Agent : 'michael';
const asArea = (value: unknown): MemoryArea =>
  value === 'customer' || value === 'document' || value === 'process' || value === 'automation'
    ? value : 'general';
const asApproval = (value: unknown): MemoryApproval =>
  value === 'pending' || value === 'approved' || value === 'declined' ? value : 'none';
const asSource = (value: unknown): MemorySource =>
  value === 'chat' || value === 'task' || value === 'handoff' || value === 'document' || value === 'approval'
    ? value : 'manual';

const readNotes = (data: unknown): MemoryNote[] => Array.isArray(data)
  ? (data as Record<string, unknown>[]).flatMap((row) => {
    if (typeof row.id !== 'string' || typeof row.body !== 'string') return [];
    return [{
      id: row.id,
      body: row.body,
      agent: asAgent(row.agent),
      area: asArea(row.area),
      subject: typeof row.subject === 'string' ? row.subject : null,
      subjectId: typeof row.subject_id === 'string' ? row.subject_id : null,
      approval: asApproval(row.approval),
      source: asSource(row.source),
      sourceId: typeof row.source_id === 'string' ? row.source_id : null
    }];
  })
  : [];

/** The newest facts from every agent, and the questions that still wait. */
export async function readMemory(db: Pick<SupabaseClient, 'from'>, factLimit = memoryFactLimit): Promise<MemoryState> {
  const fields = 'id,body,agent,area,subject,subject_id,approval,source,source_id';
  const factsQuery = db.from('studio_agent_memory').select(fields).eq('kind', 'fact')
    .order('created_at', { ascending: false }).limit(factLimit);
  const questionsQuery = db.from('studio_agent_memory').select(fields).eq('kind', 'question')
    .is('answered_at', null).order('created_at', { ascending: false }).limit(memoryQuestionLimit);
  const [facts, questions] = await Promise.all([factsQuery, questionsQuery]);
  if (facts.error || questions.error) return emptyMemory;
  return { facts: readNotes(facts.data), questions: readNotes(questions.data) };
}

/** Facts the journal holds that Mem0 has not accepted yet. */
export async function readPendingFacts(
  db: Pick<SupabaseClient, 'from'>, limit = 3
): Promise<MemoryNote[]> {
  const { data, error } = await db.from('studio_agent_memory')
    .select('id,body,agent,area,subject,subject_id,approval,source,source_id')
    .eq('kind', 'fact').is('mem0_id', null)
    .order('created_at', { ascending: true }).limit(limit);
  return error ? [] : readNotes(data);
}

/** Marks a fact as stored in Mem0, so it is not sent again. */
export async function markMem0Fact(
  db: Pick<SupabaseClient, 'from'>, id: string, mem0Id: string
) {
  const { error } = await db.from('studio_agent_memory')
    .update({ mem0_id: mem0Id }).eq('id', id);
  return { error: Boolean(error) };
}

/**
 * Saves one fact from any agent. The unique index stops a second copy, which
 * is not an error. Context defaults to a general Robin Banks chat fact.
 */
export async function saveMemory(
  db: Pick<SupabaseClient, 'from'>, body: string, context: Partial<MemoryContext> = {}
): Promise<{ error: boolean }> {
  const text = clean(body);
  if (text.length < 3) return { error: false };
  const agent = asAgent(context.agent);
  const area = asArea(context.area);
  const approval = asApproval(context.approval);
  const source = asSource(context.source);
  const subject = context.subject ? clean(context.subject).slice(0, 160) || null : null;
  // A customer or document fact without a subject cannot be applied safely.
  if (area !== 'general' && !subject) return { error: true };
  const sourceId = idOrNull(context.sourceId);
  const { error } = await db.from('studio_agent_memory').insert({
    kind: 'fact',
    body: text,
    agent,
    area,
    subject,
    subject_id: idOrNull(context.subjectId),
    approval,
    source,
    source_id: sourceId,
    source_message_id: source === 'chat' ? sourceId : null
  });
  // A duplicate fact is known, not a failure.
  return { error: Boolean(error && error.code !== '23505') };
}

export interface MemoryFlushResult {
  sent: number;
  failed: boolean;
}

/**
 * Moves pending facts into Mem0 with their writer and context. Returns how
 * many were sent and whether Mem0 refused a fact, so the worker can report it.
 */
export async function flushMemories(
  db: Pick<SupabaseClient, 'from'>, settings: Mem0Settings, ownerId: string, limit = 3,
  fetcher: MemoryFetcher = fetch
): Promise<MemoryFlushResult> {
  let sent = 0;
  for (const note of await readPendingFacts(db, limit)) {
    const added = await saveFact(settings, ownerId, note.body, note.sourceId ?? note.id, {
      agent: note.agent,
      area: note.area,
      subject: note.subject,
      subjectId: note.subjectId,
      approval: note.approval,
      source: note.source,
      sourceId: note.sourceId
    }, fetcher);
    if (!added.ok || !added.id) {
      console.error('Studio Desk Mem0 fact could not be saved');
      return { sent, failed: true };
    }
    const marked = await markMem0Fact(db, note.id, added.id);
    if (marked.error) {
      console.error('Studio Desk Mem0 fact could not be marked');
      return { sent, failed: true };
    }
    sent += 1;
  }
  return { sent, failed: false };
}

/** One optional memory object at the end of an agent's JSON review. */
export function parseAgentMemory(text: string): AgentMemoryDraft | null {
  try {
    const root = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    const memory = root && typeof root === 'object' ? (root as { memory?: unknown }).memory : null;
    if (!memory || typeof memory !== 'object') return null;
    const row = memory as Record<string, unknown>;
    const body = typeof row.text === 'string' ? clean(row.text) : '';
    if (body.length < 8) return null;
    const area = asArea(row.area);
    const subject = typeof row.subject === 'string' ? clean(row.subject).slice(0, 160) || null : null;
    // A customer or document fact without a subject cannot be applied safely.
    if (area !== 'general' && !subject) return null;
    return { body: body.slice(0, 400), area, subject };
  } catch {
    return null;
  }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Saves Robin Banks's one fact, closes the question the owner answered, and keeps
 * one open question. The reply is already saved, so an error never loses it.
 */
export async function remember(
  db: Pick<SupabaseClient, 'from'>, messageId: string, memory: MemoryState, reply: MemoryReply
): Promise<{ error: boolean }> {
  let failed = false;
  const fact = reply.fact;
  if (fact && !memory.facts.some((note) => same(note.body, fact))) {
    const saved = await saveMemory(db, fact, {
      agent: 'michael', area: 'general', source: 'chat', sourceId: messageId
    });
    failed ||= saved.error;
  }

  const answeredText = reply.answered;
  const answered = answeredText ? memory.questions.find((note) => same(note.body, answeredText)) : null;
  if (answered) {
    const { error } = await db.from('studio_agent_memory')
      .update({ answered_at: new Date().toISOString(), answered_by_message_id: messageId })
      .eq('id', answered.id).is('answered_at', null);
    failed ||= Boolean(error);
  }

  const question = reply.question;
  if (question && !memory.questions.some((note) => same(note.body, question))) {
    const { error } = await db.from('studio_agent_memory').insert({
      kind: 'question', body: question, source_message_id: messageId
    });
    failed ||= Boolean(error);
  }
  return { error: failed };
}

type MemoryFetcher = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Reverses what one Robin Banks reply did to memory when John undoes the reply.
 * Removes the fact or open question the reply saved, removes its fact from
 * Mem0, and opens again any question the reply closed. A Mem0 failure stops
 * the undo before the journal changes, so the same undo can be tried again.
 */
export async function undoMemory(
  db: Pick<SupabaseClient, 'from'>, messageId: string,
  options: { settings?: Mem0Settings | null; fetcher?: MemoryFetcher } = {}
): Promise<{ error: boolean }> {
  const table = () => db.from('studio_agent_memory');
  const { data: facts, error: factRead } = await table().select('mem0_id')
    .eq('kind', 'fact').eq('source_message_id', messageId);
  if (factRead) return { error: true };
  const settings = options.settings ?? null;
  if (settings) {
    for (const row of (Array.isArray(facts) ? facts : []) as { mem0_id?: unknown }[]) {
      if (typeof row.mem0_id !== 'string' || !row.mem0_id) continue;
      const removed = await deleteFact(settings, row.mem0_id, options.fetcher);
      if (!removed.ok) return { error: true };
    }
  }
  const [fact, question, reopened] = await Promise.all([
    table().delete().eq('kind', 'fact').eq('source_message_id', messageId),
    table().delete().eq('kind', 'question').eq('source_message_id', messageId).is('answered_at', null),
    table().update({ answered_at: null, answered_by_message_id: null }).eq('answered_by_message_id', messageId)
  ]);
  return { error: Boolean(fact.error || question.error || reopened.error) };
}
