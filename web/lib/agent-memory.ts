import type { SupabaseClient } from '@supabase/supabase-js';

export interface MemoryNote { id: string; body: string }
export interface MemoryState { facts: MemoryNote[]; questions: MemoryNote[] }
export interface MemoryReply {
  reply: string;
  fact: string | null;
  question: string | null;
  answered: string | null;
}

export const emptyMemory: MemoryState = { facts: [], questions: [] };
export const memoryFactLimit = 12;
export const memoryQuestionLimit = 6;
const noteLimit = 500;

const clean = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, noteLimit);
const empty = (value: string) => value.length < 3 || /^(?:none|nothing|n\/a|-+)$/i.test(value);

/**
 * Michael ends his reply with two short lines. They are removed before the
 * owner sees the reply. A missing line is not an error.
 */
export function parseMemoryReply(text: string): MemoryReply {
  let fact: string | null = null;
  let question: string | null = null;
  let answered: string | null = null;
  const kept: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^\s*(?:[-*•]\s*)?(memory|question|answered)\s*:\s*(.*)$/i.exec(line);
    if (!match) { kept.push(line); continue; }
    const value = clean(match[2]);
    const key = match[1].toLowerCase();
    if (key === 'memory') fact = empty(value) ? null : value;
    else if (key === 'question') question = empty(value) ? null : value;
    else answered = empty(value) ? null : value;
  }
  return { reply: kept.join('\n').replace(/[ \t]+$/gm, '').trim(), fact, question, answered };
}

const readNotes = (data: unknown) => Array.isArray(data)
  ? (data as { id?: unknown; body?: unknown }[]).flatMap((row) =>
    typeof row.id === 'string' && typeof row.body === 'string' ? [{ id: row.id, body: row.body }] : [])
  : [];

/** The newest facts and the questions that still wait for an answer. */
export async function readMemory(db: Pick<SupabaseClient, 'from'>): Promise<MemoryState> {
  const factsQuery = db.from('studio_agent_memory').select('id,body').eq('kind', 'fact')
    .order('created_at', { ascending: false }).limit(memoryFactLimit);
  const questionsQuery = db.from('studio_agent_memory').select('id,body').eq('kind', 'question')
    .is('answered_at', null).order('created_at', { ascending: false }).limit(memoryQuestionLimit);
  const [facts, questions] = await Promise.all([factsQuery, questionsQuery]);
  if (facts.error || questions.error) return emptyMemory;
  return { facts: readNotes(facts.data), questions: readNotes(questions.data) };
}

/** Facts the journal holds that Mem0 has not accepted yet. */
export async function readPendingFacts(
  db: Pick<SupabaseClient, 'from'>, limit = 3
): Promise<MemoryNote[]> {
  const { data, error } = await db.from('studio_agent_memory').select('id,body')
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

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Saves one fact, closes the question John answered, and keeps one open
 * question. The reply is already saved, so a memory error never loses it.
 */
export async function remember(
  db: Pick<SupabaseClient, 'from'>, messageId: string, memory: MemoryState, reply: MemoryReply
): Promise<{ error: boolean }> {
  let failed = false;
  const fact = reply.fact;
  if (fact && !memory.facts.some((note) => same(note.body, fact))) {
    const { error } = await db.from('studio_agent_memory').insert({
      kind: 'fact', body: fact, source_message_id: messageId
    });
    // The unique index can stop a second copy. That is not a failure.
    if (error && error.code !== '23505') failed = true;
  }

  const answeredText = reply.answered;
  const answered = answeredText ? memory.questions.find((note) => same(note.body, answeredText)) : null;
  if (answered) {
    const { error } = await db.from('studio_agent_memory')
      .update({ answered_at: new Date().toISOString() })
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
