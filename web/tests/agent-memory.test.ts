import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  emptyMemory, markMem0Fact, memoryFactLimit, memoryQuestionLimit, parseMemoryReply, readMemory,
  readPendingFacts, remember, type MemoryState
} from '../lib/agent-memory.ts';

type MemoryDb = Parameters<typeof readMemory>[0];

test('the hidden memory lines are removed from Michael\'s message', () => {
  const parsed = parseMemoryReply([
    'I checked the snug. The oak sample is the right one.',
    '',
    'Memory: John wants oak, not painted',
    'Question: What day suits the fitting?',
    'Answered: Which wood for the snug?'
  ].join('\n'));
  assert.equal(parsed.reply, 'I checked the snug. The oak sample is the right one.');
  assert.equal(parsed.fact, 'John wants oak, not painted');
  assert.equal(parsed.question, 'What day suits the fitting?');
  assert.equal(parsed.answered, 'Which wood for the snug?');
});

test('a plain reply and a "none" line both work', () => {
  assert.deepEqual(parseMemoryReply('All quiet today.'), {
    reply: 'All quiet today.', fact: null, question: null, answered: null
  });
  const parsed = parseMemoryReply('All quiet today.\nMemory: none\nquestion: NONE');
  assert.equal(parsed.reply, 'All quiet today.');
  assert.equal(parsed.fact, null);
  assert.equal(parsed.question, null);
});

test('a hidden line with a bullet still stays out of the message', () => {
  const parsed = parseMemoryReply('Noted.\n- Memory: The fitting is on Friday\n* Question: Which paint finish?');
  assert.equal(parsed.reply, 'Noted.');
  assert.equal(parsed.fact, 'The fitting is on Friday');
  assert.equal(parsed.question, 'Which paint finish?');
});

test('a missing memory line never hides the reply', () => {
  const parsed = parseMemoryReply('\n\n  The quote is ready.  \n\n');
  assert.equal(parsed.reply, 'The quote is ready.');
  assert.equal(parsed.fact, null);
});

function readDb(facts: { id: string; body: string }[], questions: { id: string; body: string }[], error: unknown = null) {
  const chain = (rows: { id: string; body: string }[]) => {
    const builder = {
      eq: () => builder,
      is: () => builder,
      order: () => builder,
      limit: async (count: number) => ({ data: rows.slice(0, count), error })
    };
    return builder;
  };
  let call = 0;
  return { from: () => { call += 1; return { select: () => chain(call === 1 ? facts : questions) }; } } as unknown as MemoryDb;
}

test('memory reads the newest facts and only the questions still open', async () => {
  const facts = Array.from({ length: 14 }, (_, index) => ({ id: `fact-${index}`, body: `Fact ${index}` }));
  const questions = Array.from({ length: 8 }, (_, index) => ({ id: `question-${index}`, body: `Question ${index}` }));
  const memory = await readMemory(readDb(facts, questions));
  assert.equal(memory.facts.length, memoryFactLimit);
  assert.equal(memory.questions.length, memoryQuestionLimit);
  assert.equal(memory.facts[0].body, 'Fact 0');
  assert.equal(memory.questions[0].body, 'Question 0');
});

test('a memory read failure leaves Michael with no memory', async () => {
  assert.deepEqual(await readMemory(readDb([], [], { message: 'down' })), emptyMemory);
});

test('a very short note is not worth keeping', () => {
  assert.equal(parseMemoryReply('Noted.\nMemory: ok\nQuestion: hi').fact, null);
  assert.equal(parseMemoryReply('Noted.\nMemory: ok\nQuestion: hi').question, null);
});

function memoryDb(options: { factError?: boolean } = {}) {
  const calls: { inserted: Record<string, unknown>[]; updated: { values: Record<string, unknown>; id: string }[] } = {
    inserted: [], updated: []
  };
  const builder: Record<string, unknown> = {};
  builder.insert = async (row: Record<string, unknown>) => {
    calls.inserted.push(row);
    return { error: options.factError && row.kind === 'fact' ? { message: 'no' } : null };
  };
  builder.update = (values: Record<string, unknown>) => ({
    eq: (_column: string, id: string) => {
      calls.updated.push({ values, id });
      return { error: null, is: async () => ({ error: null }) };
    }
  });
  const db = { from: () => builder } as unknown as MemoryDb;
  return { db, calls };
}

const state: MemoryState = {
  facts: [{ id: 'fact-1', body: 'John wants oak' }],
  questions: [{ id: 'question-1', body: 'Which day suits the fitting?' }]
};

test('a new fact and a new question are saved once', async () => {
  const { db, calls } = memoryDb();
  const result = await remember(db, 'reply-1', state, {
    reply: 'Noted.', fact: 'The budget is £40,000', question: 'Which room comes first?', answered: null
  });
  assert.deepEqual(result, { error: false });
  assert.deepEqual(calls.inserted, [
    { kind: 'fact', body: 'The budget is £40,000', source_message_id: 'reply-1' },
    { kind: 'question', body: 'Which room comes first?', source_message_id: 'reply-1' }
  ]);
});

test('a fact or question Michael already has is not saved again', async () => {
  const { db, calls } = memoryDb();
  const result = await remember(db, 'reply-2', state, {
    reply: 'Noted.', fact: 'john wants OAK', question: 'Which day suits the fitting?', answered: null
  });
  assert.deepEqual(result, { error: false });
  assert.deepEqual(calls.inserted, []);
});

test('the question John answered is closed', async () => {
  const { db, calls } = memoryDb();
  const result = await remember(db, 'reply-3', state, {
    reply: 'Good.', fact: null, question: null, answered: 'which day suits the FITTING?'
  });
  assert.deepEqual(result, { error: false });
  assert.equal(calls.updated.length, 1);
  assert.equal(calls.updated[0].id, 'question-1');
  assert.ok(typeof calls.updated[0].values.answered_at === 'string');
});

test('a memory save failure is reported but does not throw', async () => {
  const { db } = memoryDb({ factError: true });
  const result = await remember(db, 'reply-4', emptyMemory, {
    reply: 'Noted.', fact: 'A new fact', question: null, answered: null
  });
  assert.deepEqual(result, { error: true });
});

test('a fact Mem0 has not taken is read back and can be marked', async () => {
  const rows = [{ id: 'fact-1', body: 'John wants oak' }];
  const updates: { values: Record<string, unknown>; id: string }[] = [];
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.is = () => builder;
  builder.order = () => builder;
  builder.limit = async (count: number) => ({ data: rows.slice(0, count), error: null });
  builder.update = (values: Record<string, unknown>) => ({
    eq: (_column: string, id: string) => {
      updates.push({ values, id });
      return { error: null };
    }
  });
  const db = { from: () => builder } as unknown as MemoryDb;
  assert.deepEqual(await readPendingFacts(db), rows);
  assert.deepEqual(await markMem0Fact(db, 'fact-1', 'mem-1'), { error: false });
  assert.deepEqual(updates, [{ values: { mem0_id: 'mem-1' }, id: 'fact-1' }]);
});

test('the chat reads memory, asks for plain text and saves the visible reply', async () => {
  const source = await readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8');
  assert.match(source, /readMemory\(db\)/);
  assert.match(source, /open_questions/);
  assert.match(source, /900,\n\s+false/);
  assert.match(source, /parseMemoryReply\(text\)/);
  assert.match(source, /body = parsed\.reply/);
  assert.match(source, /remember\(db, replyId, local, parsed\)/);
  assert.match(source, /mem0Settings\(process\.env\)/);
  assert.match(source, /recallFacts\(settings, ownerId, query\)/);
  assert.match(source, /readPendingFacts\(db\)/);
  assert.match(source, /saveFact\(settings, ownerId, note\.body, replyId\)/);
  assert.match(source, /markMem0Fact\(db, note\.id, added\.id\)/);
  assert.match(source, /not already in memory/);
  assert.doesNotMatch(source, /const body = text\.trim\(\)/);
});
