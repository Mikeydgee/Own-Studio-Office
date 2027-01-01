import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const {
  collectRequestValues, composeQuestionAnswer, composeRequestDetail, createProjectRecordFromTask, createRobinRequestTask,
  parseRequestFields, parseRobinRequestAction, readRobinChatRequests, stageRobinChatRequest, stageRobinIntakeRequest,
  robinIntakeRequestFields, isProjectRecordRequest, pickProjectRecordTask, taskSourceEmail, emailTaskNeedsRecipient
} = await import('../lib/robin-requests.ts');
const { parseRobinIntakeAnswers } = await import('../lib/robin-intake.ts');
const { isProjectRecordTask, projectRecordPlan } = await import('../lib/task-project-facts.ts');
const { parseMemoryReply } = await import('../lib/agent-memory.ts');
hooks.deregister();

const replyId = '11111111-1111-4111-8111-111111111111';
const taskId = '22222222-2222-4222-8222-222222222222';
const questionId = '33333333-3333-4333-8333-333333333333';
const ownerId = '44444444-4444-4444-8444-444444444444';
const otherReplyId = '55555555-5555-4555-8555-555555555555';
const ownerMessageId = '66666666-6666-4666-8666-666666666666';
const existingTaskId = '77777777-7777-4777-8777-777777777777';
const createdTaskId = '88888888-8888-4888-8888-888888888888';

type Tables = Record<string, Record<string, unknown>[]>;
type Rpc = (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown };

/** A small stand-in for the Supabase query builder, enough for request cards. */
function tableDb(
  tables: Tables,
  options: { fail?: string[]; rpc?: Rpc; upsertError?: unknown; insertError?: { code?: string } | null; insertId?: string } = {}
) {
  const upserts: { table: string; payload: Record<string, unknown>; conflict?: string }[] = [];
  const inserts: { table: string; payload: Record<string, unknown> }[] = [];
  const updates: { table: string; patch: Record<string, unknown> }[] = [];
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let pendingInsert: Record<string, unknown> | null = null;
    let pendingUpdate: Record<string, unknown> | null = null;
    const rows = () => (tables[table] ?? []).filter((row) => filters.every(([col, value]) =>
      Array.isArray(value) ? value.includes(row[col]) : row[col] === value));
    const read = () => options.fail?.includes(table)
      ? { data: null, error: { message: 'unavailable' } }
      : { data: rows(), error: null };
    const insertRow = () => {
      if (options.insertError) return { data: null, error: options.insertError };
      const row = { id: options.insertId ?? createdTaskId, ...pendingInsert };
      (tables[table] ??= []).push(row);
      return { data: row, error: null };
    };
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (col: string, value: unknown) => { filters.push([col, value]); return builder; },
      is: (col: string, value: unknown) => { filters.push([col, value]); return builder; },
      in: (col: string, values: unknown[]) => { filters.push([col, values]); return builder; },
      limit: () => builder,
      order: () => builder,
      maybeSingle: async () => {
        if (pendingInsert) { const result = insertRow(); return result.error ? result : { data: result.data, error: null }; }
        const result = read();
        return result.error ? result : { data: result.data[0] ?? null, error: null };
      },
      single: async () => {
        if (pendingInsert) return insertRow();
        const result = read();
        return result.error ? result : { data: result.data[0] ?? null, error: null };
      },
      insert: (payload: Record<string, unknown>) => { pendingInsert = payload; inserts.push({ table, payload }); return builder; },
      update: (patch: Record<string, unknown>) => { pendingUpdate = patch; return builder; },
      upsert: (payload: Record<string, unknown>, opts?: { onConflict?: string }) => {
        upserts.push({ table, payload, conflict: opts?.onConflict });
        if (options.upsertError) return Promise.resolve({ error: options.upsertError });
        const list = tables[table] ??= [];
        const index = list.findIndex((row) => row.reply_id === payload.reply_id);
        if (index >= 0) list[index] = { ...list[index], ...payload }; else list.push({ ...payload });
        return Promise.resolve({ error: null });
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
        if (pendingUpdate) {
          const patch = pendingUpdate;
          updates.push({ table, patch });
          if (options.fail?.includes(table)) {
            return Promise.resolve({ data: null, error: { message: 'unavailable' } }).then(resolve, reject);
          }
          for (const row of rows()) Object.assign(row, patch);
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        }
        return Promise.resolve(read()).then(resolve, reject);
      }
    };
    return builder;
  };
  const db = {
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return options.rpc ? options.rpc(name, args) : { data: null, error: null };
    }
  };
  return { db: db as never, upserts, inserts, updates, rpcs };
}

const fieldExample = [
  { key: 'goal', label: 'What should the campaign do?', required: true, multiline: true },
  { key: 'start', label: 'Start date', required: false, multiline: false, placeholder: 'For example, 2 March' }
];

test('an email task keeps the one recipient the owner gave and never guesses', () => {
  const recipientField = [{ key: 'recipient', label: 'Who should the email go to?', required: true, multiline: false, placeholder: null }];
  assert.deepEqual(taskSourceEmail('Kitchen quote follow-up', 'Email Sam about the quote.', recipientField,
    { recipient: ' Sam@Example.org ' }), { ok: true, email: 'sam@example.org' });
  assert.deepEqual(taskSourceEmail('Kitchen quote follow-up', 'Email Sam about the quote.', recipientField,
    { recipient: 'not-an-email' }), { ok: false, error: 'Enter a valid email address for Who should the email go to?.' });
  // Already in John's words: one address is used, two are not guessed between.
  assert.deepEqual(taskSourceEmail('Kitchen quote follow-up', 'Send the quote to sam@example.org.', [], {}),
    { ok: true, email: 'sam@example.org' });
  assert.deepEqual(taskSourceEmail('Kitchen quote follow-up', 'Send the quote to sam@example.org and pat@example.org.', [], {}),
    { ok: true, email: null });
  // A project task with an email in the scope does not become an email job, and "write" alone is not email work.
  assert.deepEqual(taskSourceEmail('Set up the project Oakfield', 'Client contact is sam@example.org.', [], {}),
    { ok: true, email: null });
  assert.equal(emailTaskNeedsRecipient('Write a refund policy', 'Write a refund policy for the studio.'), false);
  assert.equal(emailTaskNeedsRecipient('Reply to Sam', 'Thank Sam for the photos.'), true);
  assert.equal(emailTaskNeedsRecipient('Kitchen quote', 'Send the quote to Sam.'), true);
});

test('a hidden Action line parses a routed task request or a task question', () => {
  assert.deepEqual(parseRobinRequestAction(JSON.stringify({
    request: { agent: 'angela', title: '  Plan   March social posts ', detail: 'Plan social posts for March.', lane: 'Studio', fields: fieldExample }
  })), {
    kind: 'task', agent: 'angela', title: 'Plan March social posts', detail: 'Plan social posts for March.', lane: 'Studio',
    fields: [
      { key: 'goal', label: 'What should the campaign do?', required: true, multiline: true, placeholder: null },
      { key: 'start', label: 'Start date', required: false, multiline: false, placeholder: 'For example, 2 March' }
    ]
  });
  assert.deepEqual(parseRobinRequestAction(JSON.stringify({ request: { agent: 'iris', title: 'Write a refund policy', fields: [] } })), {
    kind: 'task', agent: 'iris', title: 'Write a refund policy', detail: 'Write a refund policy', lane: 'Studio', fields: []
  });
  assert.deepEqual(parseRobinRequestAction(JSON.stringify({
    question: questionId, fields: [{ key: 'answer', label: 'Your answer', required: true, multiline: true }]
  })), {
    kind: 'question', questionId, fields: [{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }]
  });
  assert.deepEqual(parseRobinRequestAction(JSON.stringify({ question: questionId })), { kind: 'question', questionId, fields: [] });

  // An unknown agent, blank title, bad id, other Action card or prose is refused.
  assert.equal(parseRobinRequestAction(JSON.stringify({ request: { agent: 'john', title: 'Plan', fields: [] } })), null);
  assert.equal(parseRobinRequestAction(JSON.stringify({ request: { agent: 'angela', title: '   ', fields: [] } })), null);
  assert.equal(parseRobinRequestAction(JSON.stringify({ request: { agent: 'angela', title: 'Plan', detail: 'bad\u0007' } })), null);
  assert.equal(parseRobinRequestAction(JSON.stringify({ question: 'not-a-uuid' })), null);
  assert.equal(parseRobinRequestAction(JSON.stringify({ choices: ['Yes'] })), null);
  assert.equal(parseRobinRequestAction('Action: do the work'), null);
  assert.equal(parseRobinRequestAction('x'.repeat(8001)), null);
  // A bad field or too many fields rejects the whole request; an unknown lane falls back to Studio.
  assert.equal(parseRobinRequestAction(JSON.stringify({ request: { agent: 'angela', title: 'Plan', fields: [{ key: 'Bad Key', label: 'X' }] } })), null);
  assert.equal(parseRobinRequestAction(JSON.stringify({ request: { agent: 'angela', title: 'Plan', fields: Array.from({ length: 9 }, (_, n) => ({ key: `f${n}`, label: `Field ${n}`, required: false, multiline: false })) } })), null);
  const lane = parseRobinRequestAction(JSON.stringify({ request: { agent: 'angela', title: 'Plan', lane: 'Garden', fields: [] } }));
  assert.equal(lane?.kind === 'task' && lane.lane, 'Studio');
});

test('field parsing normalises missing options and rejects unsafe shapes', () => {
  assert.deepEqual(parseRequestFields(undefined), []);
  assert.deepEqual(parseRequestFields([{ label: 'Client name' }]), [
    { key: 'field_1', label: 'Client name', required: true, multiline: false, placeholder: null }
  ]);
  assert.equal(parseRequestFields({}), null);
  assert.equal(parseRequestFields([{ key: 'a', label: 'A', required: 'yes' }]), null);
  assert.equal(parseRequestFields([{ key: 'a', label: 'A', multiline: 1 }]), null);
  assert.equal(parseRequestFields([{ key: 'a', label: 'A', extra: true }]), null);
  assert.equal(parseRequestFields([{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }]), null);
  assert.equal(parseRequestFields([{ key: 'a', label: 'A\nB' }])?.[0].label, 'A B');
  assert.equal(parseRequestFields([{ key: 'a', label: 'A', placeholder: 'x'.repeat(121) }]), null);
  assert.deepEqual(parseRequestFields(robinIntakeRequestFields), robinIntakeRequestFields);
  assert.deepEqual(parseRequestFields([{ key: 'a', label: '  A   label ', placeholder: '  hint  ' }])?.[0],
    { key: 'a', label: 'A label', required: true, multiline: false, placeholder: 'hint' });
});

test('a long request Action line survives the reply parser and stays hidden', () => {
  const action = JSON.stringify({
    request: { agent: 'angela', title: 'Plan April social posts', detail: 'Plan the April campaign. '.repeat(90), fields: fieldExample }
  });
  assert.ok(action.length > 2000);
  const parsed = parseMemoryReply(`I will ask Thai Poe to plan the April posts.\nMemory: none\nAction: ${action}`);
  assert.equal(parsed.reply, 'I will ask Thai Poe to plan the April posts.');
  assert.equal(parsed.fact, null);
  assert.equal(parsed.action, action);
  const request = parseRobinRequestAction(parsed.action);
  assert.equal(request?.kind, 'task');
  assert.equal(request?.kind === 'task' && request.agent, 'angela');
});

test('question cards list known facts and an outcome card links to the new-project form', async () => {
  const nextReply = '99999999-9999-4999-8999-999999999999';
  const db = tableDb({
    studio_robin_chat_requests: [
      { reply_id: otherReplyId, kind: 'question', agent: 'pam', title: 'Reply to Sam', detail: null, lane: null,
        fields: [
          { key: 'fact_1', label: 'Client name', required: true, multiline: false, placeholder: null },
          { key: 'fact_2', label: 'Start date', required: true, multiline: false, placeholder: null }
        ],
        state: 'open', resolution: null, task_id: taskId, question_id: questionId, client_id: null, project_id: null },
      { reply_id: nextReply, kind: 'next', agent: null, title: 'Set up the project', detail: null, lane: null,
        fields: [], state: 'done', resolution: null, task_id: taskId, question_id: null, client_id: null, project_id: null }
    ],
    studio_task_questions: [{ id: questionId, question: 'What is the client and date?', status: 'waiting' }],
    studio_tasks: [{ id: taskId, confirmed_facts: [
      { label: 'Client name', value: 'Test Client', question_id: questionId, confirmed_at: '2026-12-27T09:00:00Z' },
      { label: 'Bad', value: '' }
    ] }]
  });
  const read = await readRobinChatRequests(db.db, [
    { id: otherReplyId, author: 'michael', state: 'sent', body: 'More details.' },
    { id: nextReply, author: 'michael', state: 'sent', body: 'Done.' }
  ]);
  assert.deepEqual(read[0].request?.known, [{ label: 'Client name', value: 'Test Client' }]);
  assert.equal(read[0].request?.state, 'open');
  assert.equal(read[1].request?.kind, 'next');
  assert.equal(read[1].request?.taskId, taskId);
  assert.equal(read[1].request?.state, 'done');
});

test('the form lists each missing required field and keeps optional answers blank', () => {
  const fields = parseRequestFields(fieldExample);
  assert.ok(fields);
  assert.deepEqual(collectRequestValues(fields, { goal: '  Book consultations  ', start: '' }),
    { ok: true, values: { goal: 'Book consultations' } });
  assert.deepEqual(collectRequestValues(fields, { start: '2 March' }),
    { ok: false, error: 'Fill in What should the campaign do?.' });
  assert.deepEqual(collectRequestValues(fields, {}),
    { ok: false, error: 'Fill in What should the campaign do?.' });
  const long = collectRequestValues(fields, { goal: 'x'.repeat(2001) });
  assert.equal(long.ok, false);
  assert.match(!long.ok ? long.error : '', /under 2,000 characters/);
  const control = collectRequestValues(fields, { goal: 'ok\u0007' });
  assert.match(!control.ok ? control.error : '', /cannot be saved/);
  const bad = collectRequestValues(fields, { goal: 7 });
  assert.match(!bad.ok ? bad.error : '', /could not be read/);
  const two = parseRequestFields([
    { key: 'a', label: 'First fact', required: true, multiline: false },
    { key: 'b', label: 'Second fact', required: true, multiline: false }
  ]);
  assert.ok(two);
  assert.deepEqual(collectRequestValues(two, {}), { ok: false, error: 'Fill in these fields: First fact, Second fact.' });
  assert.deepEqual(collectRequestValues(two, { a: '2.4m', b: '3m' }), { ok: true, values: { a: '2.4m', b: '3m' } });
  assert.equal(composeRequestDetail('Plan the campaign.', fields, { goal: 'Book consultations' }),
    'Plan the campaign.\n\nWhat should the campaign do?: Book consultations');
  assert.equal(composeQuestionAnswer([{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }], { answer: 'Pale oak.' }), 'Pale oak.');
  assert.equal(composeQuestionAnswer(two, { a: '2.4m', b: '3m' }), 'First fact: 2.4m\nSecond fact: 3m');
});

test('a card reads the routed request, the waiting question and the intake form', async () => {
  const messages = [
    { id: replyId, author: 'michael', state: 'sent', body: 'Tell me a little more.' },
    { id: otherReplyId, author: 'michael', state: 'sent', body: 'What colour is the oak sample?' },
    { id: ownerMessageId, author: 'owner', state: 'sent', body: 'Plan my social posts' }
  ];
  const requestFields = parseRequestFields(fieldExample);
  const db = tableDb({
    studio_robin_chat_requests: [
      { reply_id: replyId, kind: 'task', agent: 'angela', title: 'Plan March social posts', detail: 'Plan social posts for March.',
        lane: 'Studio', fields: requestFields, state: 'open', resolution: null, task_id: null, question_id: null,
        client_id: null, project_id: null },
      { reply_id: otherReplyId, kind: 'question', agent: 'pam', title: 'Reply to Sam', detail: null, lane: null,
        fields: [{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }],
        state: 'open', resolution: null, task_id: taskId, question_id: questionId, client_id: null, project_id: null },
      // Owner messages never carry a card.
      { reply_id: ownerMessageId, kind: 'task', agent: 'angela', title: 'Not shown', detail: null, lane: 'Studio',
        fields: [], state: 'open', resolution: null, task_id: null, question_id: null, client_id: null, project_id: null }
    ],
    studio_task_questions: [
      { id: questionId, question: 'What colour is the oak sample?', status: 'waiting' }
    ]
  });
  const read = await readRobinChatRequests(db.db, messages);
  assert.equal(read[0].request?.kind, 'task');
  assert.equal(read[0].request?.agentName, 'Thai Poe');
  assert.equal(read[0].request?.title, 'Plan March social posts');
  assert.equal(read[0].request?.detail, 'Plan social posts for March.');
  assert.deepEqual(read[0].request?.fields, requestFields);
  assert.equal(read[0].request?.state, 'open');
  assert.equal(read[1].request?.kind, 'question');
  assert.equal(read[1].request?.agentName, 'Ella Vator');
  assert.equal(read[1].request?.question, 'What colour is the oak sample?');
  assert.equal(read[1].request?.taskId, taskId);
  assert.equal('request' in read[2], false);

  // Once the question is answered elsewhere, the open chat card stays closed.
  const answered = tableDb({
    studio_robin_chat_requests: [{
      reply_id: otherReplyId, kind: 'question', agent: 'pam', title: 'Reply to Sam', detail: null, lane: null,
      fields: [{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }],
      state: 'open', resolution: null, task_id: taskId, question_id: questionId, client_id: null, project_id: null
    }],
    studio_task_questions: [{ id: questionId, question: 'What colour is the oak sample?', status: 'answered' }]
  });
  const closed = await readRobinChatRequests(answered.db, [messages[1]]);
  assert.equal(closed[0].request?.state, 'done');
  assert.equal(closed[0].request?.resolution, 'Question answered.');

  // A missing table or a failed read never breaks the chat.
  const missing = tableDb({}, { fail: ['studio_robin_chat_requests'] });
  assert.equal('request' in (await readRobinChatRequests(missing.db, [messages[0]]))[0], false);
});

test('staging a task request starts it at once when nothing is missing, and stores a form when fields remain', async () => {
  const fields = parseRequestFields(fieldExample);
  assert.ok(fields);
  const form = tableDb({});
  assert.equal(await stageRobinChatRequest(form.db, replyId, ownerId, {
    kind: 'task', agent: 'angela', title: 'Plan March social posts', detail: 'Plan social posts for March.', lane: 'Studio', fields
  }), true);
  assert.equal(form.inserts.length, 0);
  assert.equal(form.upserts.length, 1);
  assert.deepEqual({ ...form.upserts[0].payload, updated_at: 'now' }, {
    reply_id: replyId, owner_id: ownerId, kind: 'task', agent: 'angela', title: 'Plan March social posts',
    detail: 'Plan social posts for March.', lane: 'Studio', fields, state: 'open', resolution: null,
    task_id: null, question_id: null, client_id: null, project_id: null, updated_at: 'now'
  });
  assert.equal(form.upserts[0].conflict, 'reply_id');

  // No missing fields: one task is created for the agent and the card is sent.
  const ready = tableDb({}, { insertId: createdTaskId });
  assert.equal(await stageRobinChatRequest(ready.db, replyId, ownerId, {
    kind: 'task', agent: 'iris', title: 'Write a refund policy', detail: 'Write a refund policy for the studio.', lane: 'Studio', fields: []
  }), true);
  assert.equal(ready.inserts.length, 1);
  assert.equal(ready.inserts[0].table, 'studio_tasks');
  assert.deepEqual(ready.inserts[0].payload, {
    title: 'Write a refund policy', detail: 'Write a refund policy for the studio.', lane: 'Studio', agent: 'iris',
    source_ref: `chat:${replyId}`
  });
  assert.equal(ready.upserts.length, 1);
  assert.equal(ready.upserts[0].payload.state, 'submitted');
  assert.equal(ready.upserts[0].payload.task_id, createdTaskId);
  assert.equal(ready.upserts[0].payload.resolution, 'Sent to Pat Mabaq.');

  // An email task with the owner's address starts at once and keeps that recipient for sending.
  const mailReady = tableDb({}, { insertId: createdTaskId });
  assert.equal(await stageRobinChatRequest(mailReady.db, replyId, ownerId, {
    kind: 'task', agent: 'pam', title: 'Kitchen quote follow-up',
    detail: 'Send the quote to Sam@Example.org and ask for a reply.', lane: 'Studio', fields: []
  }), true);
  assert.equal(mailReady.inserts[0].payload.source_email, 'sam@example.org');

  // A clear email job with no address asks who to write to before any task starts.
  const noAddress = tableDb({}, { insertId: createdTaskId });
  assert.equal(await stageRobinChatRequest(noAddress.db, replyId, ownerId, {
    kind: 'task', agent: 'pam', title: 'Reply to Sam', detail: 'Thank Sam for the photos and send the quote.', lane: 'Studio', fields: []
  }), true);
  assert.equal(noAddress.inserts.length, 0);
  assert.equal(noAddress.upserts[0].payload.state, 'open');
  assert.deepEqual(noAddress.upserts[0].payload.fields, [{
    key: 'recipient', label: 'Who should the email go to?', required: true, multiline: false, placeholder: 'name@example.com'
  }]);

  // A second press with the same reply finds the first task and does not create a second one.
  const again = tableDb({ studio_tasks: [{ id: existingTaskId, source_ref: `chat:${replyId}` }] });
  assert.deepEqual(await createRobinRequestTask(again.db, { replyId, title: 'Write a refund policy', detail: 'Write it.', lane: 'Studio', agent: 'iris' }),
    { ok: true, taskId: existingTaskId, created: false });
  assert.equal(again.inserts.length, 0);

  // A failed task insert keeps the card open so Save and submit can retry.
  const failedInsert = tableDb({}, { insertError: { code: '23514' } });
  assert.equal(await stageRobinChatRequest(failedInsert.db, replyId, ownerId, {
    kind: 'task', agent: 'iris', title: 'Write a refund policy', detail: 'Write a refund policy for the studio.', lane: 'Studio', fields: []
  }), true);
  assert.equal(failedInsert.upserts.at(-1)?.payload.state, 'open');
  assert.equal(failedInsert.upserts.at(-1)?.payload.task_id, null);

  // Bad input is refused before any write.
  const bad = tableDb({});
  assert.equal(await stageRobinChatRequest(bad.db, 'not-a-uuid', ownerId, {
    kind: 'task', agent: 'angela', title: 'Plan', detail: 'Plan it.', lane: 'Studio', fields: []
  }), false);
  assert.equal(await stageRobinChatRequest(bad.db, replyId, ownerId, {
    kind: 'task', agent: 'angela', title: '   ', detail: 'Plan it.', lane: 'Studio', fields: []
  }), false);
  assert.equal(await stageRobinChatRequest(bad.db, replyId, ownerId, {
    kind: 'task', agent: 'angela', title: 'Plan', detail: 'x'.repeat(8001), lane: 'Studio', fields: []
  }), false);
  assert.equal(bad.upserts.length + bad.inserts.length, 0);
  const failedSave = tableDb({}, { upsertError: { message: 'missing' } });
  assert.equal(await stageRobinChatRequest(failedSave.db, replyId, ownerId, {
    kind: 'task', agent: 'angela', title: 'Plan', detail: 'Plan it.', lane: 'Studio', fields
  }), false);
});

test('staging a question checks the live waiting question and defaults to one answer box', async () => {
  const open = tableDb({
    studio_task_questions: [{ id: questionId, task_id: taskId, asked_by: 'pam', status: 'waiting' }],
    studio_tasks: [{ id: taskId, title: 'Reply to Sam', agent: 'pam', status: 'review' }]
  });
  assert.equal(await stageRobinChatRequest(open.db, replyId, ownerId, { kind: 'question', questionId, fields: [] }), true);
  const payload = open.upserts[0].payload;
  assert.equal(payload.kind, 'question');
  assert.equal(payload.agent, 'pam');
  assert.equal(payload.title, 'Reply to Sam');
  assert.equal(payload.task_id, taskId);
  assert.equal(payload.question_id, questionId);
  assert.equal(payload.lane, null);
  assert.deepEqual(payload.fields, [{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }]);

  // The model can split a question into several facts instead.
  const split = tableDb({
    studio_task_questions: [{ id: questionId, task_id: taskId, asked_by: 'pam', status: 'waiting' }],
    studio_tasks: [{ id: taskId, title: 'Reply to Sam', agent: 'pam', status: 'review' }]
  });
  const fields = parseRequestFields([
    { key: 'height', label: 'Ceiling height', required: true, multiline: false },
    { key: 'length', label: 'Wall length', required: false, multiline: false }
  ]);
  assert.ok(fields);
  assert.equal(await stageRobinChatRequest(split.db, replyId, ownerId, { kind: 'question', questionId, fields }), true);
  assert.deepEqual(split.upserts[0].payload.fields, fields);

  // An answered question, a missing question or a closed task stages nothing.
  const answered = tableDb({
    studio_task_questions: [{ id: questionId, task_id: taskId, asked_by: 'pam', status: 'answered' }],
    studio_tasks: [{ id: taskId, title: 'Reply to Sam', agent: 'pam', status: 'review' }]
  });
  assert.equal(await stageRobinChatRequest(answered.db, replyId, ownerId, { kind: 'question', questionId, fields: [] }), false);
  const noQuestion = tableDb({ studio_task_questions: [], studio_tasks: [] });
  assert.equal(await stageRobinChatRequest(noQuestion.db, replyId, ownerId, { kind: 'question', questionId, fields: [] }), false);
  const closedTask = tableDb({
    studio_task_questions: [{ id: questionId, task_id: taskId, asked_by: 'pam', status: 'waiting' }],
    studio_tasks: [{ id: taskId, title: 'Reply to Sam', agent: 'pam', status: 'done' }]
  });
  assert.equal(await stageRobinChatRequest(closedTask.db, replyId, ownerId, { kind: 'question', questionId, fields: [] }), false);
  assert.equal(answered.upserts.length + noQuestion.upserts.length + closedTask.upserts.length, 0);
});

test('the intake form asks for the client details and checks typed answers before saving', async () => {
  const form = tableDb({});
  assert.equal(await stageRobinIntakeRequest(form.db, replyId, ownerId), true);
  const payload = form.upserts[0].payload;
  assert.equal(payload.kind, 'intake');
  assert.equal(payload.title, 'New client or project');
  assert.equal(payload.agent, null);
  assert.equal(payload.state, 'open');
  assert.deepEqual(payload.fields, robinIntakeRequestFields);
  assert.equal(payload.fields.length, 6);
  assert.equal(payload.fields[0].required, true);
  assert.equal(payload.fields[0].key, 'clientName');
  assert.equal(payload.fields.find((field: { key: string }) => field.key === 'brief')?.multiline, true);
  assert.equal(await stageRobinIntakeRequest(form.db, 'not-a-uuid', ownerId), false);

  assert.deepEqual(parseRobinIntakeAnswers({
    clientName: '  Morgan Sample ', clientEmail: ' Morgan@Example.test ', clientCompany: 'Sample Studio',
    projectTitle: 'North room', projectType: 'residential', brief: 'Confirm samples.'
  }), {
    ok: true, draft: { clientName: 'Morgan Sample', clientEmail: 'morgan@example.test', clientCompany: 'Sample Studio',
      projectTitle: 'North room', projectType: 'Residential', brief: 'Confirm samples.' }
  });
  assert.deepEqual(parseRobinIntakeAnswers({ clientName: 'Morgan Sample' }), {
    ok: true, draft: { clientName: 'Morgan Sample', clientEmail: null, clientCompany: null, projectTitle: null, projectType: null, brief: null }
  });
  assert.deepEqual(parseRobinIntakeAnswers({ clientName: 'Morgan', projectType: 'e-design', projectTitle: 'Room' }).ok, true);
  for (const [values, text] of [
    [{ clientName: '', clientEmail: '', clientCompany: '', projectTitle: '', projectType: '', brief: '' }, /name/],
    [{ clientName: 'Morgan', clientEmail: 'not-an-email' }, /email/],
    [{ clientName: 'Morgan', projectType: 'Garden' }, /Residential/],
    [{ clientName: 'Morgan', projectTitle: 'Room' }, /title and type/],
    [{ clientName: 'Morgan', projectType: 'Residential' }, /title and type/],
    [{ clientName: 'Morgan', clientEmail: 'a@b.co', projectTitle: 'x'.repeat(161) }, /title/]
  ] as const) {
    const result = parseRobinIntakeAnswers(values as Record<string, string>);
    assert.equal(result.ok, false);
    assert.match(!result.ok ? result.error : '', text);
  }
});

test('the chat prompt, reply save, actions and card render the request workflow', async () => {
  const [chatLib, chatActions, card, css, migration, chat, metadata, worker, handoffQuestion, chatQuestion, chatOutcome] = await Promise.all([
    readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/request-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261226150000_robin_chat_requests.sql', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/robin-client-email-change.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261226190000_robin_handoff_question.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261226200000_robin_chat_task_questions.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261226210000_robin_chat_task_outcome.sql', import.meta.url), 'utf8')
  ]);
  // A handoff note that lists missing facts becomes a chat question card.
  assert.match(worker, /studio_stage_handoff_question/);
  assert.match(worker, /task\.agent === 'michael' && task\.source_ref === 'handoff'/);
  assert.match(handoffQuestion, /studio_private\.stage_handoff_question/);
  assert.match(handoffQuestion, /jsonb_build_object\(\s*'key', 'fact_' \|\| field_count/);
  assert.match(handoffQuestion, /coalesce\(target\.source_ref, ''\) like 'chat:%'/);
  assert.match(handoffQuestion, /relay\.source_ref = 'handoff'/);
  assert.match(handoffQuestion, /grant execute on function public\.studio_stage_handoff_question\(uuid, uuid\) to service_role/);
  // Every chat task with missing facts gets a card: Michael's note takes it, another agent's task gets a new note.
  assert.match(worker, /studio_stage_chat_task_question/);
  assert.match(worker, /internalMessageId && task\.agent === 'michael' \? internalMessageId : null/);
  assert.match(worker, /const missingFacts = Array\.isArray\(sections\?\.missing\)/);
  assert.match(chatQuestion, /create function studio_private\.robin_missing_fields\(p_missing jsonb\)/);
  assert.match(chatQuestion, /create function studio_private\.stage_chat_task_question\(/);
  assert.match(chatQuestion, /source\.source_ref not like 'chat:%'/);
  assert.match(chatQuestion, /message_row\.task_id is distinct from source\.id/);
  assert.match(chatQuestion, /insert into public\.studio_chat_messages \(author, body, state, attachments, needs_input\)/);
  assert.match(chatQuestion, /grant execute on function public\.studio_stage_chat_task_question\(uuid, uuid, text, text\) to service_role/);
  assert.match(chatQuestion, /perform studio_private\.stage_chat_task_question\(candidate\.id, delivered, null, null\)/);
  // A continued chat task that needs nothing more posts its outcome in the chat once per answered round.
  assert.match(worker, /studio_stage_chat_task_outcome/);
  assert.match(worker, /chatSource && sections && !handoffTask && !freshNoteDelivered/);
  assert.match(worker, /const freshNoteDelivered = internalDelivered && !task\.resume_question_id/);
  assert.match(worker, /alertOutcomeFailure\(db, task\.id\)/);
  assert.match(worker, /settled,\n    sections/);
  assert.match(worker, /const openWork = Boolean\(sections\?\.heldForVerification \|\| sections\?\.assumptions\?\.length \|\| sections\?\.missing\?\.length\)/);
  assert.match(worker, /studio_stage_chat_task_draft/);
  assert.match(worker, /needsQuestion = missingFacts\.length > 0 \|\| checkFacts\.length > 0/);
  assert.match(worker, /const hasDraftForReview = Boolean\(sections && !isInternalTask\(task\) && sections\.draft\.trim\(\)\)/);
  assert.match(worker, /draft: isInternalTask\(task\) \? sections\.draft : ''/);
  assert.match(chatOutcome, /create table public\.studio_chat_task_outcomes/);
  assert.match(chatOutcome, /alter table public\.studio_chat_task_outcomes enable row level security/);
  assert.match(chatOutcome, /create function studio_private\.stage_chat_task_outcome\(p_task uuid, p_body text\)/);
  assert.match(chatOutcome, /values \('michael', left\(clean_body, 4000\), 'sent', '\[\]'::jsonb, false\)/);
  assert.match(chatOutcome, /on conflict \(task_id, question_id\) do nothing/);
  assert.match(chatOutcome, /grant execute on function public\.studio_stage_chat_task_outcome\(uuid, text\) to service_role/);
  assert.match(chatOutcome, /perform studio_private\.stage_chat_task_outcome\(candidate\.id, null\)/);
  // The model is told how to route requests and answer waiting questions.
  assert.match(chatLib, /Action: \{"request":\{"agent":"angela"/);
  assert.match(chatLib, /angela for marketing, social posts and campaigns/);
  assert.match(chatLib, /iris for documents, policies and process writing/);
  assert.match(chatLib, /pam for clients, briefs and client emails/);
  assert.match(chatLib, /meredith for projects, milestones, suppliers and handovers/);
  assert.match(chatLib, /oscar for finance and bookkeeping/);
  assert.match(chatLib, /nick for the website, portal and IT/);
  assert.match(chatLib, /michael for anything else/);
  assert.match(chatLib, /"fields":\[\] and the Desk starts the task at once/);
  assert.match(chatLib, /Never reply that you cannot do a job from chat/);
  assert.match(chatLib, /If an earlier reply said a job could not be done from chat, treat that as a mistake/);
  assert.match(chatLib, /For a new project, use meredith and add fields for the client and the project type/);
  assert.match(chatLib, /For an email or reply task, use pam\. Make the title a clear subject line/);
  assert.match(chatLib, /Always add one field with key "recipient" and label "Who should the email go to\?"/);
  assert.match(chatLib, /The draft card will show To, Subject, Edit draft and Approve and send/);
  assert.match(chatLib, /studio\.projects lists up to 12 projects/);
  assert.match(chatLib, /studio\.clients lists up to 12 saved clients/);
  assert.match(chatLib, /Never say you cannot see a project or client that is in those lists/);
  assert.match(chatLib, /\.from\('studio_projects'\)\.select\('id,title,client_name,project_type,status,location,description', \{ count: 'exact' \}\)/);
  assert.match(chatLib, /\.from\('studio_clients'\)\.select\('id,display_name,email,company', \{ count: 'exact' \}\)/);
  assert.match(chatLib, /projectsTotal: projects\.count \?\? projectRows\.length/);
  assert.match(chatActions, /taskSourceEmail\(title, detail, fields, collected\.values\)/);
  assert.match(chatActions, /createRobinRequestTask\(db, \{ replyId, title, detail, lane, agent, sourceEmail: email\.email \}\)/);
  assert.match(chatLib, /"agent":"meredith","title":"Set up the project Maple House"/);
  assert.match(chatLib, /When John says "try again" or points back, use the request from the earlier message he means/);
  assert.match(chatLib, /Action line instead: \{"question":"<question id from studio\.taskQuestions>"/);
  assert.match(chatLib, /select\('id,task_id,asked_by,question,asked_at,studio_tasks!studio_task_questions_task_id_fkey\(title,status\)'\)/);
  // Robin sees the real task state and never claims a task needs input without a waiting question.
  assert.match(chatLib, /select\('id,title,detail,agent,lane,due_at,draft_sections,project_id,confirmed_facts'\)/);
  assert.match(chatLib, /waitingQuestion: waitingTaskIds\.has\(row\.id\), missing, checks, held,/);
  assert.match(chatLib, /draftReady: Boolean\(draftText\) && !held && missing\.length === 0 && checks\.length === 0,/);
  assert.match(chatLib, /nextAction, confirmedFacts: facts, projectRecordReady,/);
  assert.match(chatLib, /A task needs input from John only when studio\.taskQuestions has a waiting question for that task/);
  assert.match(chatLib, /Never ask again for a fact already in that task's confirmedFacts/);
  assert.match(chatLib, /Never add a choice that offers to answer questions for a task unless studio\.taskQuestions has a waiting question for that task/);
  assert.match(chatLib, /parseRobinRequestAction\(parsed\.action\)/);
  assert.match(chatLib, /stageRobinChatRequest\(db, replyId, taggedOwner, request\)/);
  assert.match(chatLib, /stageRobinIntakeRequest\(db, replyId, taggedOwner\)/);
  // Every submit is owner-only, server-side and uses the normal task, answer and intake paths.
  assert.match(chatActions, /export async function submitRobinChatRequest/);
  assert.match(chatActions, /export async function setRobinChatRequestLater/);
  assert.match(chatActions, /createRobinRequestTask\(db, \{ replyId, title, detail, lane, agent, sourceEmail: email\.email \}\)/);
  assert.match(chatActions, /studio_answer_and_continue_task/);
  assert.match(chatActions, /studio_answer_task_question/);
  assert.match(chatActions, /studio_apply_robin_intake/);
  assert.match(chatActions, /startAgentWorkNow\(created\.taskId\)/);
  // Signed-in members cannot read owner_id, so card reads never filter on it; RLS scopes the row.
  assert.doesNotMatch(chatActions, /\.select\([^)]*\)\.eq\('reply_id', replyId\)\.eq\('owner_id', uid\)/);
  assert.match(chatActions, /Only the studio owner can send this\./);
  assert.match(metadata, /readRobinChatRequests\(db, merged\)/);
  // The card shows each field with its label and box, Save and submit, and later controls.
  for (const label of ['Save and submit', 'Required', 'Optional', 'I’ll do this later', 'Show again', 'Open task', 'Open client', 'Open project']) {
    assert.ok(card.includes(label), `card is missing ${label}`);
  }
  assert.match(card, /className="chat-request-fields"/);
  assert.match(card, /className="chat-request-row"/);
  assert.match(card, /className="chat-request-field-label"/);
  assert.match(card, /submitRobinChatRequest\(replyId, typed\)/);
  assert.match(card, /setRobinChatRequestLater\(replyId, next\)/);
  assert.match(card, /field\.required \? 'Required' : 'Optional'/);
  assert.match(css, /\.chat-request-row \{[^}]*grid-template-columns: minmax\(0, \.8fr\) minmax\(0, 1\.2fr\)/);
  assert.match(chat, /<RobinRequestCard key=\{message\.id\} replyId=\{message\.id\} request=\{message\.request\} \/>/);
  assert.match(chat, /data-action=\{message\.action \|\| message\.request \? 'true' : undefined\}/);
  // The table is owner-read only through RLS; no browser role can write it.
  assert.match(migration, /create table public\.studio_robin_chat_requests/);
  assert.match(migration, /alter table public\.studio_robin_chat_requests enable row level security/);
  assert.match(migration, /studio_robin_chat_requests_owner_read/);
  assert.match(migration, /owner_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /studio_private\.robin_request_fields_ok/);
  assert.match(migration, /grant select \(reply_id, kind, agent, title, detail, lane, fields, state, resolution,/);
  assert.doesNotMatch(migration, /grant (?:insert|update|delete)[^;]*on public\.studio_robin_chat_requests to authenticated/);
});

test('confirmed card facts stay on the task and fill the new-project form', async () => {
  const [factsMigration, projectActions, projectViews, projectNew, taskReview, factsLib, reviewData] = await Promise.all([
    readFile(new URL('../supabase/migrations/20261227090000_task_confirmed_facts.sql', import.meta.url), 'utf8'),
    readFile(new URL('../app/projects/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/projects/views.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/projects/new/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/task-review.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/task-project-facts.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/work/review-data.ts', import.meta.url), 'utf8')
  ]);
  // The answer stores one fact per card field on the task, with the card labels.
  assert.match(factsMigration, /add column confirmed_facts jsonb not null default '\[\]'::jsonb/);
  assert.match(factsMigration, /create function studio_private\.answer_card_facts\(p_fields jsonb, p_answer text\)/);
  assert.match(factsMigration, /coalesce\(p_fields -> 0 ->> 'key', ''\) = 'answer'/);
  assert.match(factsMigration, /create function studio_private\.merge_confirmed_facts\(/);
  assert.match(factsMigration, /create or replace function studio_private\.answer_task_question\(target uuid, answer text\)/);
  assert.match(factsMigration, /set confirmed_facts = studio_private\.merge_confirmed_facts\(confirmed_facts, target, answered_time, new_facts\)/);
  assert.match(factsMigration, /where r\.question_id = target and r\.kind = 'question'/);
  assert.match(factsMigration, /grant insert \(location, description\) on public\.studio_projects to authenticated/);
  // The task page shows the facts and links to the pre-filled project form.
  assert.match(reviewData, /context_criteria_needs_redraft,confirmed_facts,answered_rounds'/);
  assert.match(taskReview, /parseTaskFacts\(task\.confirmed_facts\)/);
  assert.match(taskReview, /href=\{\`\/projects\/new\?task=\$\{task\.id\}\`\}/);
  // The new-project form starts from the facts and saves the address, client and scope.
  assert.match(projectNew, /parseTaskFacts\(data\.confirmed_facts\)/);
  assert.match(projectNew, /taskProjectPrefill\(/);
  assert.match(projectViews, /name="task" value=\{fromTask\.id\}/);
  assert.match(projectViews, /name="location"/);
  assert.match(projectViews, /name="description"/);
  assert.match(projectViews, /Confirmed facts from John/);
  assert.match(projectActions, /const location = value\(form, 'location'\) \|\| null/);
  assert.match(projectActions, /title, project_type, source_brief, client_name, client_company, location, description/);
  assert.match(factsLib, /export function taskProjectPrefill\(/);
});

test('a Create project record choice always gets the next-step card with the real button', async () => {
  const chatLib = await readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8');
  assert.deepEqual(parseRobinRequestAction(JSON.stringify({ next: taskId })), { kind: 'next', taskId });
  assert.equal(parseRobinRequestAction(JSON.stringify({ next: 'not-a-uuid' })), null);
  assert.equal(parseRobinRequestAction(JSON.stringify({ next: taskId, choices: ['Yes'] }))?.kind, 'next');
  assert.equal(isProjectRecordRequest('Create project record'), true);
  assert.equal(isProjectRecordRequest('create the project record.'), true);
  assert.equal(isProjectRecordRequest('Check the facts first'), false);

  const clumber = { id: taskId, title: 'Set up the project 30 Clumber Court, The Park Estate' };
  const campaign = { id: otherReplyId, title: 'Plan a social media campaign for our new kitchen offer' };
  assert.deepEqual(pickProjectRecordTask([clumber, campaign],
    'Nothing is blocking the 30 Clumber Court task now.\nWhat is needed to continue for 30 Clumber Court?\nCreate project record'), clumber);
  assert.deepEqual(pickProjectRecordTask([clumber], 'Create project record'), clumber);
  // A campaign is never a project-record candidate, even when only it has a title match.
  assert.deepEqual(pickProjectRecordTask([clumber, campaign], 'Create project record'), clumber);
  assert.equal(pickProjectRecordTask([clumber, { id: otherReplyId, title: 'Set up the project Oakfield' }],
    'Create project record'), null);
  assert.equal(pickProjectRecordTask([campaign], 'Plan a social media campaign for our new kitchen offer'), null);
  assert.equal(pickProjectRecordTask([], 'Create project record'), null);
  assert.equal(isProjectRecordTask({ title: campaign.title, detail: 'Plan a social media campaign.' }), false);
  assert.equal(isProjectRecordTask({ title: clumber.title }), true);
  assert.equal(isProjectRecordTask({ title: 'Plan the kitchen', detail: 'Create a new project for 12 Oak Street' }), true);
  assert.equal(projectRecordPlan({ id: taskId, title: campaign.title,
    detail: 'Plan a campaign.', confirmed_facts: [{ label: 'Budget', value: '£0' }] }), null);

  // The next-step card is checked against the live task before it is stored.
  const projectDetail = 'Create a new project for “30 Clumber court, the park estate”\n\nWhat type of project is it?: Residential';
  const ready = tableDb({
    studio_tasks: [{ id: taskId, title: 'Set up the project 30 Clumber Court, The Park Estate', detail: projectDetail,
      status: 'review', project_id: null, confirmed_facts: [{ label: 'Client', value: 'Test Client' }] }],
    studio_task_questions: []
  });
  assert.equal(await stageRobinChatRequest(ready.db, replyId, ownerId, { kind: 'next', taskId }), true);
  const payload = ready.upserts[0].payload;
  assert.equal(payload.kind, 'next');
  assert.equal(payload.agent, null);
  assert.equal(payload.detail, null);
  assert.equal(payload.lane, null);
  assert.deepEqual(payload.fields, []);
  assert.equal(payload.state, 'open');
  assert.equal(payload.task_id, taskId);
  assert.equal(payload.question_id, null);
  assert.equal(payload.client_id, null);
  assert.equal(payload.project_id, null);
  assert.equal(payload.title, 'Set up the project 30 Clumber Court, The Park Estate');

  const hasProject = tableDb({ studio_tasks: [{ id: taskId, title: 'Set up the project', status: 'review',
    project_id: otherReplyId, confirmed_facts: [{ label: 'Client', value: 'Test Client' }] }] });
  assert.equal(await stageRobinChatRequest(hasProject.db, replyId, ownerId, { kind: 'next', taskId }), false);
  const noFacts = tableDb({ studio_tasks: [{ id: taskId, title: 'Set up the project', status: 'review',
    project_id: null, confirmed_facts: [] }] });
  assert.equal(await stageRobinChatRequest(noFacts.db, replyId, ownerId, { kind: 'next', taskId }), false);
  const waiting = tableDb({
    studio_tasks: [{ id: taskId, title: 'Set up the project', detail: projectDetail, status: 'review',
      project_id: null, confirmed_facts: [{ label: 'Client', value: 'Test Client' }] }],
    studio_task_questions: [{ id: questionId, task_id: taskId, status: 'waiting' }]
  });
  assert.equal(await stageRobinChatRequest(waiting.db, replyId, ownerId, { kind: 'next', taskId }), false);
  const campaignTask = tableDb({
    studio_tasks: [{ id: taskId, title: 'Plan a social media campaign for our new kitchen offer',
      detail: 'Plan a Facebook campaign.', status: 'review', project_id: null,
      confirmed_facts: [{ label: 'Budget', value: '£0' }, { label: 'Channels', value: 'Facebook' }] }]
  });
  assert.equal(await stageRobinChatRequest(campaignTask.db, replyId, ownerId, { kind: 'next', taskId }), false);
  assert.equal(hasProject.upserts.length + noFacts.upserts.length + waiting.upserts.length + campaignTask.upserts.length, 0);

  // The click is answered on the server, so a model miss cannot leave a bare "button below".
  assert.match(chatLib, /isProjectRecordRequest\(latestOwner\)/);
  assert.match(chatLib, /stageProjectRecordReply\(db, replyId, taggedOwner, history as ChatHistoryRow\[\], latestOwner\)/);
  assert.match(chatLib, /stageRobinChatRequest\(db, replyId, ownerId, \{ kind: 'next', taskId: target\.id \}\)/);
  assert.match(chatLib, /closeChosenChoice\(db, history, ownerText\)/);
  assert.match(chatLib, /Action: \{"next":"<task id from studio\.review>"\}/);
  assert.match(chatLib, /Never tell John to use a button below unless that Action line is present/);
  assert.match(chatLib, /Only a project setup task can have a project record\. Never offer a project record for a campaign/);
  assert.match(chatLib, /projectRecordReady/);
  assert.match(chatLib, /parseRobinRequestAction\(parsed\.action\)/);
});

test('the next-step card creates the project record from confirmed task facts only after confirm', async () => {
  const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const [chatActions, card, css, migration] = await Promise.all([
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/request-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261227140000_chat_project_record_create.sql', import.meta.url), 'utf8')
  ]);
  const task = {
    id: taskId,
    title: 'Set up the project 30 Clumber Court, The Park Estate',
    detail: 'Create a new project for “30 Clumber court, the park estate”\n\nWho is the client for this project?: Test client\nWhat type of project is it?: Residential\nWhat is the scope of the work?: Kitchen and dining room redesign.',
    status: 'review', project_id: null,
    confirmed_facts: [
      { label: "Client's full name and contact details", value: 'Test Client — test.client@example.com' },
      { label: 'Full project address including postcode', value: '30 Clumber Court, The Park Estate, Nottingham NG1 5AA' },
      { label: 'Confirmation of budget range', value: 'Not confirmed yet.' }
    ]
  };
  const db = tableDb({
    studio_tasks: [{ ...task }],
    studio_robin_chat_requests: [{ reply_id: replyId, owner_id: ownerId, kind: 'next', task_id: taskId, state: 'open' }]
  }, { insertId: projectId });
  const result = await createProjectRecordFromTask(db.db, { taskId, ownerId, replyId });
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.projectId, projectId);
  assert.equal(result.ok && result.created, true);
  assert.equal(result.ok && result.resolution, 'Project record created. Open the project to continue.');
  const project = db.inserts.find((row) => row.table === 'studio_projects');
  assert.ok(project);
  assert.equal(project.payload.title, '30 Clumber court, the park estate');
  assert.equal(project.payload.source_ref, `task:${taskId}`);
  assert.equal(project.payload.project_type, 'Residential');
  assert.equal(project.payload.client_name, 'Test Client');
  assert.equal(project.payload.client_company, null);
  assert.equal(project.payload.location, '30 Clumber Court, The Park Estate, Nottingham NG1 5AA');
  assert.equal(project.payload.description, 'Kitchen and dining room redesign.');
  assert.match(String(project.payload.source_brief), /Confirmed facts from John/);
  const taskUpdate = db.updates.find((row) => row.table === 'studio_tasks');
  assert.ok(taskUpdate);
  assert.deepEqual({ ...taskUpdate.patch, closed_at: 'now' },
    { project_id: projectId, status: 'done', closed_by: ownerId, closed_at: 'now' });
  const cardUpdate = db.updates.find((row) => row.table === 'studio_robin_chat_requests');
  assert.ok(cardUpdate);
  assert.equal(cardUpdate.patch.project_id, projectId);
  assert.equal(cardUpdate.patch.state, 'done');
  assert.equal(cardUpdate.patch.resolution, 'Project record created. Open the project to continue.');

  // A task already linked to a project returns that project and creates nothing.
  const linked = tableDb({ studio_tasks: [{ ...task, project_id: projectId }], studio_robin_chat_requests: [] });
  const again = await createProjectRecordFromTask(linked.db, { taskId, ownerId, replyId });
  assert.deepEqual(again, { ok: true, projectId, title: task.title, created: false,
    resolution: 'Project record already created. Open the project to continue.' });
  assert.equal(linked.inserts.length, 0);

  // A task with no facts, a closed task or facts without a type are refused before any insert.
  const noFacts = tableDb({ studio_tasks: [{ ...task, confirmed_facts: [] }] });
  const empty = await createProjectRecordFromTask(noFacts.db, { taskId, ownerId, replyId });
  assert.equal(empty.ok, false);
  assert.match(!empty.ok ? empty.error : '', /no confirmed facts/);
  const closed = tableDb({ studio_tasks: [{ ...task, status: 'done' }] });
  const closedResult = await createProjectRecordFromTask(closed.db, { taskId, ownerId, replyId });
  assert.equal(closedResult.ok, false);
  assert.match(!closedResult.ok ? closedResult.error : '', /no longer open/);
  const noType = tableDb({ studio_tasks: [{ ...task,
    detail: 'Create a new project for “30 Clumber court, the park estate”',
    confirmed_facts: [{ label: 'Client name', value: 'Test Client' }] }] });
  const typeResult = await createProjectRecordFromTask(noType.db, { taskId, ownerId, replyId });
  assert.equal(typeResult.ok, false);
  assert.match(!typeResult.ok ? typeResult.error : '', /title and type/);
  const missing = tableDb({ studio_tasks: [] });
  assert.equal((await createProjectRecordFromTask(missing.db, { taskId, ownerId, replyId })).ok, false);
  const campaign = tableDb({ studio_tasks: [{ ...task,
    title: 'Plan a social media campaign for our new kitchen offer',
    detail: 'Plan a Facebook campaign.' }] });
  const campaignResult = await createProjectRecordFromTask(campaign.db, { taskId, ownerId, replyId });
  assert.equal(campaignResult.ok, false);
  assert.match(!campaignResult.ok ? campaignResult.error : '', /not a project setup task/);
  assert.equal(noFacts.inserts.length + closed.inserts.length + noType.inserts.length + missing.inserts.length + campaign.inserts.length, 0);

  // The card shows the facts and details first, then saves only after Confirm.
  assert.match(chatActions, /export async function previewRobinProjectRequest/);
  assert.match(chatActions, /createProjectRecordFromTask\(systemClient\(\), \{ taskId, ownerId: uid, replyId \}\)/);
  assert.match(chatActions, /saveRobinRequestSubmitted\(replyId, uid, \{ task_id: taskId, project_id: created\.projectId, resolution \}\)/);
  assert.match(card, /previewRobinProjectRequest\(replyId\)/);
  assert.match(card, /Confirm and create project/);
  assert.match(card, /chat-request-summary/);
  assert.match(card, /Open project/);
  assert.match(card, /Edit details first/);
  assert.match(css, /\.chat-request-summary/);
  // A created next-step card keeps its project id; the database allows it on kind next.
  assert.match(migration, /or \(kind = 'next' and agent is null and lane is null and task_id is not null and question_id is null/);
  assert.doesNotMatch(migration, /or \(kind = 'next'[^)]*project_id is null/);
  const withProject = tableDb({ studio_robin_chat_requests: [{
    reply_id: otherReplyId, kind: 'next', agent: null, title: task.title, detail: null, lane: null, fields: [],
    state: 'submitted', resolution: 'Project record created. Open the project to continue.',
    task_id: taskId, question_id: null, client_id: null, project_id: projectId
  }] });
  const read = await readRobinChatRequests(withProject.db, [
    { id: otherReplyId, author: 'michael', state: 'sent', body: 'Done.' }
  ]);
  assert.equal(read[0].request?.projectId, projectId);
  assert.equal(read[0].request?.state, 'submitted');
});

test('chat task follow-ups cover outcome notes, next steps, card locks, rounds and alerts', async () => {
  const [followups, worker, draft, card, taskReview, ownerNotices] = await Promise.all([
    readFile(new URL('../supabase/migrations/20261227100000_chat_task_followups.sql', import.meta.url), 'utf8'),
    readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/draft.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/request-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/task-review.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/owner-notifications.ts', import.meta.url), 'utf8')
  ]);
  // One outcome per task and round, also for tasks with no answered round.
  assert.match(followups, /alter column question_id drop not null/);
  assert.match(followups, /oc\.question_id is not distinct from round_question/);
  assert.match(followups, /if exists \(select 1 from public\.studio_chat_messages m where m\.task_id = source\.id\) then return null; end if/);
  // The next step is a closed request card with the task id.
  assert.match(followups, /kind = 'next' and agent is null and lane is null and task_id is not null/);
  assert.match(followups, /values\s*\(message_id, owner, 'next', null, left\(btrim\(source\.title\), 160\)/);
  assert.match(card, /Create project record/);
  assert.match(card, /href=\{\`\/projects\/new\?task=\$\{taskId\}\`\}/);
  assert.match(card, /request\.known/);
  assert.match(card, /Already known/);
  assert.match(card, /function initialValues\(request: Request\)/);
  // Answered and replaced cards close; rounds are counted.
  assert.match(followups, /create trigger studio_task_question_answer_closes_card/);
  assert.match(followups, /create trigger studio_robin_chat_request_replaces_card/);
  assert.match(followups, /set state = 'done', resolution = 'Question answered\.'/);
  assert.match(followups, /set state = 'done', resolution = 'Replaced by a newer question\.'/);
  assert.match(followups, /add column answered_rounds integer not null default 0/);
  assert.match(taskReview, /answered_rounds/);
  assert.match(taskReview, /Rounds answered/);
  // A failed outcome note raises an owner alert, and missing items become short fields.
  assert.match(followups, /'outcome_failed'/);
  assert.match(worker, /kind: 'outcome_failed', payload: \{ task_id: taskId \}/);
  assert.match(worker, /at most 8 words for one fact, not a paragraph/);
  assert.match(followups, /regexp_split_to_table\(raw_label, ';'\)/);
  assert.match(followups, /exit when field_count >= 5/);
  assert.match(ownerNotices, /outcome_failed: \['A chat task note could not be posted'/);
  // A posted outcome settles the task, even when the round only continued it.
  assert.match(draft, /if \(input\.settled\) return 'done';/);
  assert.match(worker, /settled,\n    sections/);
});
