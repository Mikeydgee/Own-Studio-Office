import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  emptyMemory, flushMemories, markMem0Fact, memoryFactLimit, memoryQuestionLimit, parseAgentMemory, parseMemoryReply,
  readMemory, readPendingFacts, remember, saveMemory, undoMemory, type MemoryState
} from '../lib/agent-memory.ts';
import { workerErrors } from '../lib/worker-health.ts';

type MemoryDb = Parameters<typeof readMemory>[0];

test('the hidden memory lines are removed from Robin Banks\'s message', () => {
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
    reply: 'All quiet today.', fact: null, question: null, answered: null, action: null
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

test('a hidden action line is removed and kept as raw JSON', () => {
  const parsed = parseMemoryReply([
    'The reply to Sam is ready to check.',
    'Action: {"choices":["Yes","No"]}'
  ].join('\n'));
  assert.equal(parsed.reply, 'The reply to Sam is ready to check.');
  assert.equal(parsed.action, '{"choices":["Yes","No"]}');
  assert.equal(parseMemoryReply('All good.\nAction: none').action, null);
  assert.equal(parseMemoryReply('All good.\n- Action: {"document":"abc"}').action, '{"document":"abc"}');
});

test('a missing memory line never hides the reply', () => {
  const parsed = parseMemoryReply('\n\n  The quote is ready.  \n\n');
  assert.equal(parsed.reply, 'The quote is ready.');
  assert.equal(parsed.fact, null);
});

function readDb(facts: Record<string, unknown>[], questions: Record<string, unknown>[], error: unknown = null) {
  const chain = (rows: Record<string, unknown>[]) => {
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

test('a fact keeps the agent and the subject it applies to', async () => {
  const fact = {
    id: 'fact-1', body: 'The Harts brief is missing the snug width.', agent: 'pam',
    area: 'customer', subject: 'Harts', approval: 'none', source: 'task'
  };
  const memory = await readMemory(readDb([fact], []));
  assert.deepEqual(memory.facts[0], {
    id: 'fact-1', body: 'The Harts brief is missing the snug width.', agent: 'pam',
    area: 'customer', subject: 'Harts', subjectId: null, approval: 'none',
    source: 'task', sourceId: null
  });
});

test('a memory read failure leaves Robin Banks with no memory', async () => {
  assert.deepEqual(await readMemory(readDb([], [], { message: 'down' })), emptyMemory);
});

test('a very short note is not worth keeping', () => {
  assert.equal(parseMemoryReply('Noted.\nMemory: ok\nQuestion: hi').fact, null);
  assert.equal(parseMemoryReply('Noted.\nMemory: ok\nQuestion: hi').question, null);
});

test('a worker memory keeps only a short fact and its context', () => {
  const draft = parseAgentMemory(JSON.stringify({
    summary: 'Checked the brief.',
    memory: { text: 'The Harts brief is missing the snug width.', area: 'customer', subject: 'Harts' }
  }));
  assert.deepEqual(draft, {
    body: 'The Harts brief is missing the snug width.', area: 'customer', subject: 'Harts'
  });
  assert.equal(parseAgentMemory('{"summary":"Checked the brief."}'), null);
  assert.equal(parseAgentMemory('{"memory":{"text":"ok"}}'), null);
  assert.deepEqual(parseAgentMemory('{"memory":{"text":"A useful studio fact here","area":"wrong"}}'), {
    body: 'A useful studio fact here', area: 'general', subject: null
  });
  assert.equal(parseAgentMemory('{"memory":{"text":"A customer fact with no subject.","area":"customer"}}'), null);
});

function memoryDb(options: { factError?: boolean; duplicate?: boolean } = {}) {
  const calls: { inserted: Record<string, unknown>[]; updated: { values: Record<string, unknown>; id: string }[] } = {
    inserted: [], updated: []
  };
  const builder: Record<string, unknown> = {};
  builder.insert = async (row: Record<string, unknown>) => {
    calls.inserted.push(row);
    if (options.duplicate && row.kind === 'fact') return { error: { code: '23505', message: 'duplicate' } };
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
  facts: [{
    id: 'fact-1', body: 'John wants oak', agent: 'michael', area: 'general', subject: null,
    subjectId: null, approval: 'none', source: 'chat', sourceId: null
  }],
  questions: [{
    id: 'question-1', body: 'Which day suits the fitting?', agent: 'michael', area: 'general',
    subject: null, subjectId: null, approval: 'none', source: 'chat', sourceId: null
  }]
};

test('a new fact and a new question are saved once', async () => {
  const { db, calls } = memoryDb();
  const replyId = '20000000-0000-4000-8000-000000000001';
  const result = await remember(db, replyId, state, {
    reply: 'Noted.', fact: 'The budget is £40,000', question: 'Which room comes first?', answered: null
  });
  assert.deepEqual(result, { error: false });
  assert.equal(calls.inserted.length, 2);
  assert.equal(calls.inserted[0].body, 'The budget is £40,000');
  assert.equal(calls.inserted[0].agent, 'michael');
  assert.equal(calls.inserted[0].source, 'chat');
  assert.equal(calls.inserted[0].source_id, replyId);
  assert.deepEqual(calls.inserted[1], {
    kind: 'question', body: 'Which room comes first?', source_message_id: replyId
  });
});

test('a fact or question Robin Banks already has is not saved again', async () => {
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
  assert.equal(calls.updated[0].values.answered_by_message_id, 'reply-3');
});

function undoDb(options: {
  facts?: { mem0_id: string | null }[]; readError?: boolean; deleteError?: boolean; updateError?: boolean;
} = {}) {
  const removed: { kind: unknown; reply: unknown; openOnly: boolean }[] = [];
  const reopened: { column: string; values: Record<string, unknown>; reply: unknown }[] = [];
  const db = {
    from: () => ({
      select: () => {
        const builder = {
          eq: () => builder,
          then: (resolve: (value: { data: unknown; error: unknown }) => unknown) =>
            resolve({ data: options.facts ?? [], error: options.readError ? { message: 'no' } : null })
        };
        return builder;
      },
      delete: () => {
        const filters: Record<string, unknown> = {};
        let openOnly = false;
        const builder: Record<string, unknown> = {};
        builder.eq = (column: string, value: unknown) => { filters[column] = value; return builder; };
        builder.is = (column: string, value: unknown) => {
          if (column === 'answered_at' && value === null) openOnly = true;
          return builder;
        };
        builder.then = (resolve: (value: { error: unknown }) => unknown) => {
          removed.push({ kind: filters.kind, reply: filters.source_message_id, openOnly });
          return resolve({ error: options.deleteError ? { message: 'no' } : null });
        };
        return builder;
      },
      update: (values: Record<string, unknown>) => ({
        eq: (column: string, value: unknown) => {
          reopened.push({ column, values, reply: value });
          return { error: options.updateError ? { message: 'no' } : null };
        }
      })
    })
  } as unknown as MemoryDb;
  return { db, removed, reopened };
}

test('undoing a reply reverses its memory changes, including the Mem0 fact', async () => {
  const replyId = '20000000-0000-4000-8000-000000000009';
  const { db, removed, reopened } = undoDb({ facts: [{ mem0_id: 'mem-7' }, { mem0_id: null }] });
  const calls: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const settings = { apiKey: 'm0-test-key-123456', baseUrl: 'https://api.mem0.ai' };
  assert.deepEqual(await undoMemory(db, replyId, { settings, fetcher }), { error: false });
  assert.deepEqual(calls, ['DELETE https://api.mem0.ai/v1/memories/mem-7/']);
  assert.deepEqual(removed, [
    { kind: 'fact', reply: replyId, openOnly: false },
    { kind: 'question', reply: replyId, openOnly: true }
  ]);
  assert.deepEqual(reopened, [{
    column: 'answered_by_message_id', reply: replyId,
    values: { answered_at: null, answered_by_message_id: null }
  }]);

  for (const broken of [{ readError: true }, { deleteError: true }, { updateError: true }]) {
    assert.deepEqual(await undoMemory(undoDb(broken).db, replyId), { error: true });
  }
  const blocked = undoDb({ facts: [{ mem0_id: 'mem-8' }] });
  const down = (async () => new Response('down', { status: 503 })) as typeof fetch;
  assert.deepEqual(await undoMemory(blocked.db, replyId, { settings, fetcher: down }), { error: true });
  assert.deepEqual(blocked.removed, []);
});

test('a memory save failure is reported but does not throw', async () => {
  const { db } = memoryDb({ factError: true });
  const result = await remember(db, 'reply-4', emptyMemory, {
    reply: 'Noted.', fact: 'A new fact', question: null, answered: null
  });
  assert.deepEqual(result, { error: true });
});

test('a duplicate fact is a known fact, not a failure', async () => {
  const { db } = memoryDb({ duplicate: true });
  assert.deepEqual(await saveMemory(db, 'A fact the desk already has'), { error: false });
});

test('a shared fact keeps its agent, area, subject and approval', async () => {
  const { db, calls } = memoryDb();
  const result = await saveMemory(db, 'The owner approved the website change.', {
    agent: 'nick', area: 'automation', subject: 'Set the content type protection header',
    approval: 'approved', source: 'approval'
  });
  assert.deepEqual(result, { error: false });
  assert.equal(calls.inserted[0].agent, 'nick');
  assert.equal(calls.inserted[0].area, 'automation');
  assert.equal(calls.inserted[0].approval, 'approved');
  assert.equal(calls.inserted[0].source, 'approval');
  assert.equal(calls.inserted[0].subject, 'Set the content type protection header');
});

test('a fact Mem0 has not taken is read back and can be marked', async () => {
  const rows = [{
    id: 'fact-1', body: 'John wants oak', agent: 'michael', area: 'general',
    subject: null, approval: 'none', source: 'chat'
  }];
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
  assert.deepEqual(await readPendingFacts(db), [{
    id: 'fact-1', body: 'John wants oak', agent: 'michael', area: 'general',
    subject: null, subjectId: null, approval: 'none', source: 'chat', sourceId: null
  }]);
  assert.deepEqual(await markMem0Fact(db, 'fact-1', 'mem-1'), { error: false });
  assert.deepEqual(updates, [{ values: { mem0_id: 'mem-1' }, id: 'fact-1' }]);
});

test('the chat reads shared memory, asks for plain text and saves the reply', async () => {
  const source = await readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8');
  assert.match(source, /readMemory\(db\)/);
  assert.match(source, /open_questions/);
  assert.match(source, /900,\n\s+false/);
  assert.match(source, /parseChatSuggestionLines\(raw\)/);
  assert.match(source, /parseChatFollowUpLine\(suggested\.text\)/);
  assert.match(source, /parseMemoryReply\(followUp\.text\)/);
  assert.match(source, /body = parsed\.reply/);
  assert.match(source, /if \(projectId\) return;[\s\S]{0,80}remember\(db, replyId, local, \{/);
  assert.match(source, /fact: parsed.fact && !isProvisionalProjectText\(parsed.fact\) \? parsed.fact : null/);
  assert.match(source, /mem0Settings\(process\.env\)/);
  assert.match(source, /const memoryOwner = await deskMemoryOwnerId\(db\);/);
  assert.doesNotMatch(source, /deskMemoryOwnerId\(db\)\) \?\? ownerId/);
  assert.match(source, /settings && memoryOwner && query \? recallFacts\(settings, memoryOwner, query\)/);
  assert.match(source, /if \(settings && memoryOwner\) await flushMemories\(db, settings, memoryOwner\);/);
  assert.match(source, /from: agent/);
  assert.match(source, /not already in memory/);
  assert.match(source, /already in memory/);
  assert.doesNotMatch(source, /saveFact\(/);
});

test('the worker reads shared memory and saves one fact for its agent', async () => {
  const source = await readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8');
  assert.match(source, /parseAgentMemory\(output\)/);
  assert.match(source, /saveMemory\(db, agentMemory\.body/);
  assert.match(source, /agent: task\.agent/);
  assert.match(source, /owner = await deskMemoryOwnerId\(db\);/);
  assert.match(source, /const settings = mem0Settings\(process\.env\);/);
  assert.doesNotMatch(source, /scope \|\| task\.project_id \? null/);
  assert.doesNotMatch(source, /!workEvidence && !reviewOnly/);
  assert.match(source, /!reviewOnly && sections && !sections\.heldForVerification/);
  assert.match(source, /subjectId: task\.project_id \?\? scope\?\.projectId \?\? null/);
  assert.match(source, /if \(settings && owner\) await flushMemories\(db, settings, owner\);/);
  assert.match(source, /readProjectMemoryScope\(db, scope\.projectId\)/);
  assert.match(source, /readMemory\(systemClient\(\), workEvidence \? projectMemoryReadLimit : undefined\)/);
  assert.match(source, /projectScope \? projectMemoryFacts\(candidates, projectScope\) : \[\]/);
  assert.match(source, /memory: memories,/);
  assert.doesNotMatch(source, /!workEvidence \? \{ memory: memories \}/);
  assert.doesNotMatch(source, /!reviewOnly && settings && owner/);
});

function flushDb(rows: Record<string, unknown>[]) {
  const updates: { values: Record<string, unknown>; id: string }[] = [];
  const db = {
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.is = () => builder;
      builder.order = () => builder;
      builder.limit = async (count: number) => ({ data: rows.slice(0, count), error: null });
      builder.update = (values: Record<string, unknown>) => ({
        eq: async (_column: string, id: string) => {
          updates.push({ values, id });
          return { error: null };
        }
      });
      return builder;
    }
  } as unknown as MemoryDb;
  return { db, updates };
}

const approvalFact = {
  id: 'fact-1', body: 'The owner approved the email draft "Welcome" for sending.',
  agent: 'angela', area: 'document', subject: 'Welcome', subject_id: null,
  approval: 'approved', source: 'approval', source_id: null
};

function mem0Responses(bodies: string[]) {
  return (async (url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    if (url.endsWith('/search/')) {
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status: 'SUCCEEDED', results: [{ id: 'mem-9' }] }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  }) as typeof fetch;
}

const flushSettings = { apiKey: 'm0-test-key-123456', baseUrl: 'https://api.mem0.ai' };

test('pending approval facts are sent to Mem0 once and marked', async () => {
  const { db, updates } = flushDb([approvalFact]);
  const bodies: string[] = [];
  const result = await flushMemories(db, flushSettings, 'owner-shared', 3, mem0Responses(bodies));
  assert.deepEqual(result, { sent: 1, failed: false });
  assert.deepEqual(updates, [{ values: { mem0_id: 'mem-9' }, id: 'fact-1' }]);
  assert.match(bodies[0], /"user_id":"owner-shared"/);
  assert.match(bodies[1], /"user_id":"owner-shared"/);
  assert.match(bodies[1], /"metadata":\{[^}]*"approval":"approved"/);
});

test('a Mem0 refusal stops the flush and leaves the fact pending', async () => {
  const { db, updates } = flushDb([approvalFact]);
  const down = (async () => new Response('down', { status: 503 })) as typeof fetch;
  assert.deepEqual(await flushMemories(db, flushSettings, 'owner-shared', 3, down), { sent: 0, failed: true });
  assert.deepEqual(updates, []);
});

test('task, chat and approval paths use one shared Mem0 owner and approval hooks', async () => {
  const [approval, worker, chatActions, studioActions, inbox, sync, cron] = await Promise.all([
    readFile(new URL('../lib/approval-memory.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/studio-actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/approvals/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/memory-sync.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/api/cron/route.ts', import.meta.url), 'utf8')
  ]);
  assert.match(approval, /const memoryOwner = await deskMemoryOwnerId\(db\);/);
  assert.match(approval, /if \(memoryOwner\) after\(\(\) => flushMemories\(db, settings, memoryOwner\)\);/);
  assert.doesNotMatch(approval, /deskMemoryOwnerId\(db\)\) \?\? input\.ownerId/);
  assert.match(worker, /owner = await deskMemoryOwnerId\(db\);/);
  assert.match(chatActions, /The owner approved the email draft/);
  assert.match(studioActions, /recordApproval\(\{/);
  assert.match(studioActions, /The owner approved the email draft/);
  assert.match(inbox, /recordInboxApproval\(db, uid, subject\)/);
  assert.match(inbox, /recordApproval\(\{/);
  assert.match(sync, /export async function syncPendingMemories/);
  assert.match(cron, /trackWork\(\(\) => syncPendingMemories\(\), 'memory'\)/);
  assert.equal(workerErrors.memory, 'Agent memory');
});
