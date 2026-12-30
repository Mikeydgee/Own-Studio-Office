import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { parseChatAction, readRobinChatActions, robinTaskApprove, stageRobinChatAction } = await import('../lib/robin-chat-actions.ts');
const { approveTaskEmail } = await import('../lib/task-email-approval.ts');
const { parseMemoryReply } = await import('../lib/agent-memory.ts');
hooks.deregister();

const replyId = '11111111-1111-4111-8111-111111111111';
const taskId = '22222222-2222-4222-8222-222222222222';
const docId = '33333333-3333-4333-8333-333333333333';
const ownerId = '44444444-4444-4444-8444-444444444444';
const otherReplyId = '55555555-5555-4555-8555-555555555555';
const ownerMessageId = '66666666-6666-4666-8666-666666666666';

type Tables = Record<string, Record<string, unknown>[]>;
type Rpc = (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown };

/** A small stand-in for the Supabase query builder, enough for the chat action reads. */
function tableDb(
  tables: Tables,
  options: { fail?: string[]; rpc?: Rpc; upsertError?: unknown } = {}
) {
  const queries: { table: string; filters: [string, unknown][] }[] = [];
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const upserts: { payload: Record<string, unknown>; conflict?: string }[] = [];
  const from = (table: string) => {
    const entry = { table, filters: [] as [string, unknown][] };
    queries.push(entry);
    let orderBy: { col: string; asc: boolean } | null = null;
    let take: number | null = null;
    const rows = () => (tables[table] ?? []).filter((row) => entry.filters.every(([col, value]) =>
      Array.isArray(value) ? value.includes(row[col]) : row[col] === value));
    const finish = () => {
      if (options.fail?.includes(table)) return { data: null, error: { message: 'unavailable' } };
      let list = rows();
      if (orderBy) {
        const order = orderBy;
        list = [...list].sort((a, b) => {
          const left = a[order.col] as number | string;
          const right = b[order.col] as number | string;
          return (left < right ? -1 : left > right ? 1 : 0) * (order.asc ? 1 : -1);
        });
      }
      if (take !== null) list = list.slice(0, take);
      return { data: list, error: null };
    };
    const builder: Record<string, unknown> = {
      select: () => builder,
      in: (col: string, values: unknown[]) => { entry.filters.push([col, values]); return builder; },
      eq: (col: string, value: unknown) => { entry.filters.push([col, value]); return builder; },
      order: (col: string, opts?: { ascending?: boolean }) => { orderBy = { col, asc: opts?.ascending !== false }; return builder; },
      limit: (count: number) => { take = count; return builder; },
      maybeSingle: async () => {
        const result = finish();
        return result.error ? result : { data: (result.data as unknown[])[0] ?? null, error: null };
      },
      upsert: (payload: Record<string, unknown>, opts?: { onConflict?: string }) => {
        upserts.push({ payload, conflict: opts?.onConflict });
        return Promise.resolve({ error: options.upsertError ?? null });
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(finish()).then(resolve, reject)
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
  return { db: db as unknown as Parameters<typeof readRobinChatActions>[0] & Parameters<typeof approveTaskEmail>[0], queries, rpcs, upserts };
}

function taskRow(extra: Record<string, unknown> = {}) {
  return {
    id: taskId, title: 'Reply to Sam', agent: 'pam', status: 'review',
    draft_sections: { draft: 'Hi Sam,\n\nHere is the plan.', summary: 'Reply', nextAction: 'Send it', missing: [] },
    source_email: null, inbound_message_id: null, context_criteria_needs_redraft: false, project_id: null, ...extra
  };
}

async function withOutbound(run: () => void | Promise<void>) {
  const keys = ['STUDIO_SUPABASE_URL', 'STUDIO_SUPABASE_SECRET_KEY', 'RESEND_API_KEY', 'STUDIO_RESEND_AUTH_MODE'];
  const before = new Map(keys.map((key) => [key, process.env[key]]));
  process.env.STUDIO_SUPABASE_URL = 'https://example.supabase.co';
  process.env.STUDIO_SUPABASE_SECRET_KEY = 'test-secret';
  process.env.RESEND_API_KEY = 're_test';
  delete process.env.STUDIO_RESEND_AUTH_MODE;
  try { await run(); } finally {
    for (const key of keys) {
      const value = before.get(key);
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test('the Action line becomes short choices or one record id, never free text', () => {
  assert.deepEqual(parseChatAction(`{"draft":"${taskId}"}`), { draft: taskId, document: null, choices: [] });
  assert.deepEqual(parseChatAction(`{"document":"${docId}","choices":["Yes","No"]}`),
    { draft: null, document: docId, choices: ['Yes', 'No'] });
  assert.deepEqual(parseChatAction('{"choices":["Yes","No","  Check   the draft ","Yes",""]}'),
    { draft: null, document: null, choices: ['Yes', 'No', 'Check the draft'] });
  assert.equal(parseChatAction('{"choices":["a","b","c","d","e","f","g"]}')?.choices.length, 6);
  assert.equal(parseChatAction('{"choices":["' + 'x'.repeat(120) + '"]}')?.choices[0].length, 80);
  assert.equal(parseChatAction('{"draft":"not-a-uuid"}'), null);
  assert.equal(parseChatAction('{"draft":["22222222-2222-4222-8222-222222222222"]}'), null);
  assert.equal(parseChatAction('{"choices":["bad\\u0007bell"]}'), null);
  assert.equal(parseChatAction('Action: approve the draft'), null);
  assert.equal(parseChatAction('[]'), null);
  assert.equal(parseChatAction(null), null);
});

test('the hidden Action line is stripped from the reply and survives as JSON', () => {
  const parsed = parseMemoryReply('The reply to Sam is ready to check.\nAction: {"choices":["Yes","No"]}');
  assert.equal(parsed.reply, 'The reply to Sam is ready to check.');
  assert.deepEqual(parseChatAction(parsed.action), { draft: null, document: null, choices: ['Yes', 'No'] });
  const card = parseMemoryReply(`Check this draft.\nMemory: none\nAction: {"draft":"${taskId}"}`);
  assert.equal(card.reply, 'Check this draft.');
  assert.equal(card.fact, null);
  assert.deepEqual(parseChatAction(card.action), { draft: taskId, document: null, choices: [] });
});

test('robinTaskApprove offers close, email or no approval from the live task', () => {
  const base = {
    status: 'review',
    draft_sections: { draft: 'Hello Sam', summary: '', nextAction: 'Send', missing: [] },
    source_email: null, project_id: null, context_criteria_needs_redraft: false
  };
  const close = robinTaskApprove(base, undefined, false, false);
  assert.equal(close.approve, 'close');
  assert.equal(close.canEdit, true);
  assert.equal(close.draft, 'Hello Sam');
  const missing = robinTaskApprove({ ...base, draft_sections: { ...base.draft_sections, missing: ['Need the date'] } }, undefined, false, false);
  assert.equal(missing.approve, 'none');
  assert.match(missing.note ?? '', /Need the date/);
  assert.equal(missing.canEdit, true);
  const paused = robinTaskApprove(base, undefined, true, false);
  assert.equal(paused.approve, 'none');
  assert.equal(paused.canEdit, false);
  assert.equal(robinTaskApprove({ ...base, status: 'done' }, undefined, false, false).approve, 'none');
  assert.equal(robinTaskApprove({ ...base, status: 'done' }, undefined, false, false).canEdit, false);
  assert.equal(robinTaskApprove({ ...base, draft_sections: { ...base.draft_sections, draft: '  ' } }, undefined, false, false).approve, 'none');
  assert.equal(robinTaskApprove(base, { status: 'queued', delivery_status: null }, false, true).approve, 'none');
  assert.equal(robinTaskApprove({ ...base, context_criteria_needs_redraft: true }, undefined, false, true).approve, 'none');
  // With outbound mail off, a client reply cannot be sent from here.
  assert.equal(robinTaskApprove({ ...base, source_email: 'sam@example.org', project_id: 'x' }, undefined, false, false).approve, 'none');
  // With outbound mail on, a client reply is sent through the normal approval.
  const email = robinTaskApprove({ ...base, source_email: 'Sam@Example.org', project_id: 'x' }, undefined, false, true);
  assert.equal(email.approve, 'email');
  assert.equal(email.canEdit, true);
  assert.equal(email.note, null);
  // A project draft without a client email still opens on the project.
  assert.equal(robinTaskApprove({ ...base, project_id: 'x' }, undefined, false, true).approve, 'none');
  // A bad address is never offered as an email action.
  assert.equal(robinTaskApprove({ ...base, source_email: 'not-an-email' }, undefined, false, true).approve, 'close');
});

test('a card reads the task draft, the waiting document revision and the agent options', async () => {
  const messages = [
    { id: replyId, author: 'michael', state: 'sent', body: 'Your reply to Sam is ready.' },
    { id: otherReplyId, author: 'michael', state: 'thinking', body: '' },
    { id: ownerMessageId, author: 'owner', state: 'sent', body: 'Check the draft' }
  ];
  const tasks = tableDb({
    studio_robin_chat_actions: [
      { reply_id: replyId, task_id: taskId, document_id: null, choices: ['Yes', 'No'], state: 'open', resolution: null },
      { reply_id: otherReplyId, task_id: taskId, document_id: null, choices: [], state: 'open', resolution: null },
      { reply_id: ownerMessageId, task_id: taskId, document_id: null, choices: ['Yes'], state: 'open', resolution: null }
    ],
    studio_tasks: [taskRow()],
    studio_task_questions: [],
    studio_documents: [],
    studio_document_revisions: [],
    studio_outbox: []
  });
  const read = await readRobinChatActions(tasks.db, messages);
  const action = read[0].action;
  assert.ok(action);
  assert.equal(action.replyId, replyId);
  assert.equal(action.state, 'open');
  assert.deepEqual(action.choices, ['Yes', 'No']);
  assert.equal(action.task?.id, taskId);
  assert.equal(action.task?.title, 'Reply to Sam');
  assert.equal(action.task?.agent, 'Ella Vator');
  assert.equal(action.task?.draft, 'Hi Sam,\n\nHere is the plan.');
  assert.equal(action.task?.approve, 'close');
  assert.equal(action.task?.canEdit, true);
  assert.equal(action.task?.to, null);
  assert.equal(action.document, null);
  // A thinking reply and an owner message never carry a card.
  assert.equal('action' in read[1], false);
  assert.equal('action' in read[2], false);

  // An email draft shows the exact recipient and subject before approval.
  const mail = tableDb({
    studio_robin_chat_actions: [{ reply_id: replyId, task_id: taskId, document_id: null, choices: [], state: 'open', resolution: null }],
    studio_tasks: [taskRow({ source_email: 'Sam@Example.org' })],
    studio_task_questions: [], studio_documents: [], studio_document_revisions: [], studio_outbox: []
  });
  const [withMail] = await readRobinChatActions(mail.db, [messages[0]], { outbound: true });
  assert.equal(withMail.action?.task?.approve, 'email');
  assert.equal(withMail.action?.task?.to, 'sam@example.org');
  assert.equal(withMail.action?.task?.subject, 'Reply to Sam');

  // A task closed elsewhere makes its old card complete on the next read.
  const closed = tableDb({
    studio_robin_chat_actions: [{ reply_id: replyId, task_id: taskId, document_id: null, choices: [], state: 'open', resolution: null }],
    studio_tasks: [taskRow({ status: 'done' })],
    studio_task_questions: [], studio_documents: [], studio_document_revisions: [], studio_outbox: []
  });
  const [closedCard] = await readRobinChatActions(closed.db, [messages[0]]);
  assert.equal(closedCard.action?.state, 'done');
  assert.equal(closedCard.action?.resolution, 'This task is already complete.');

  const docs = tableDb({
    studio_robin_chat_actions: [
      { reply_id: replyId, task_id: null, document_id: docId, choices: [], state: 'later', resolution: null }
    ],
    studio_tasks: [],
    studio_task_questions: [],
    studio_documents: [{ id: docId, title: 'Refund policy', kind: 'policy', status: 'needs_review' }],
    studio_document_revisions: [
      { document_id: docId, revision: 2, change_note: 'Clearer words', body: 'Old body', status: 'needs_review' },
      { document_id: docId, revision: 3, change_note: 'Shorter steps', body: 'New body', status: 'needs_review' }
    ],
    studio_outbox: []
  });
  const [withDoc] = await readRobinChatActions(docs.db, [messages[0]]);
  assert.equal(withDoc.action?.state, 'later');
  assert.equal(withDoc.action?.task, null);
  assert.equal(withDoc.action?.document?.title, 'Refund policy');
  assert.equal(withDoc.action?.document?.kind, 'Company policy');
  assert.equal(withDoc.action?.document?.revision, 3);
  assert.equal(withDoc.action?.document?.changeNote, 'Shorter steps');
  assert.equal(withDoc.action?.document?.body, 'New body');
  assert.equal(withDoc.action?.document?.canEdit, true);
});

test('a missing card table, a deleted record or a failed read never breaks the chat', async () => {
  const messages = [{ id: replyId, author: 'michael', state: 'sent', body: 'Hello' }];
  const missing = tableDb({}, { fail: ['studio_robin_chat_actions'] });
  const read = await readRobinChatActions(missing.db, messages);
  assert.equal(read[0], messages[0]);
  assert.equal('action' in read[0], false);

  const gone = tableDb({
    studio_robin_chat_actions: [{ reply_id: replyId, task_id: taskId, document_id: null, choices: [], state: 'open', resolution: null }],
    studio_tasks: [], studio_task_questions: [], studio_documents: [], studio_document_revisions: [], studio_outbox: []
  });
  const [noRecord] = await readRobinChatActions(gone.db, messages);
  assert.equal('action' in noRecord, false);
});

test('staging a card checks the live record and stores only validated ids', async () => {
  const valid = tableDb({
    studio_tasks: [taskRow()],
    studio_documents: [],
    studio_document_revisions: []
  });
  assert.equal(await stageRobinChatAction(valid.db, replyId, ownerId, { draft: taskId, document: null, choices: ['Yes', 'No'] }), true);
  assert.equal(valid.upserts.length, 1);
  assert.deepEqual({ ...valid.upserts[0].payload, updated_at: 'now' }, {
    reply_id: replyId, owner_id: ownerId, task_id: taskId, document_id: null,
    choices: ['Yes', 'No'], state: 'open', resolution: null, updated_at: 'now'
  });
  assert.equal(valid.upserts[0].conflict, 'reply_id');

  const unknown = tableDb({ studio_tasks: [], studio_documents: [], studio_document_revisions: [] });
  assert.equal(await stageRobinChatAction(unknown.db, replyId, ownerId, { draft: taskId, document: null, choices: [] }), false);
  assert.equal(unknown.upserts.length, 0);

  const closedTask = tableDb({ studio_tasks: [taskRow({ status: 'done' })], studio_documents: [], studio_document_revisions: [] });
  assert.equal(await stageRobinChatAction(closedTask.db, replyId, ownerId, { draft: taskId, document: null, choices: [] }), false);
  assert.equal(closedTask.upserts.length, 0);

  // A live document with a pending revision wins over a task id on the same line.
  const withDoc = tableDb({
    studio_tasks: [taskRow()],
    studio_documents: [{ id: docId, title: 'Refund policy', kind: 'policy', status: 'needs_review' }],
    studio_document_revisions: [{ document_id: docId, revision: 1, status: 'needs_review', body: 'Words' }]
  });
  assert.equal(await stageRobinChatAction(withDoc.db, replyId, ownerId, { draft: taskId, document: docId, choices: [] }), true);
  assert.equal(withDoc.upserts[0].payload.task_id, null);
  assert.equal(withDoc.upserts[0].payload.document_id, docId);

  // A document without a pending revision falls back to the task draft.
  const staleDoc = tableDb({
    studio_tasks: [taskRow()],
    studio_documents: [{ id: docId, title: 'Refund policy', kind: 'policy', status: 'approved' }],
    studio_document_revisions: []
  });
  assert.equal(await stageRobinChatAction(staleDoc.db, replyId, ownerId, { draft: taskId, document: docId, choices: [] }), true);
  assert.equal(staleDoc.upserts[0].payload.task_id, taskId);
  assert.equal(staleDoc.upserts[0].payload.document_id, null);

  // Short options alone still make a card.
  const choices = tableDb({ studio_tasks: [], studio_documents: [], studio_document_revisions: [] });
  assert.equal(await stageRobinChatAction(choices.db, replyId, ownerId, { draft: null, document: null, choices: ['Yes', 'No'] }), true);
  assert.deepEqual(choices.upserts[0].payload.choices, ['Yes', 'No']);

  // A failed save is reported, never thrown.
  const failed = tableDb({ studio_tasks: [taskRow()], studio_documents: [], studio_document_revisions: [] }, { upsertError: { message: 'missing' } });
  assert.equal(await stageRobinChatAction(failed.db, replyId, ownerId, { draft: taskId, document: null, choices: [] }), false);
  assert.equal(await stageRobinChatAction(failed.db, 'not-a-uuid', ownerId, { draft: taskId, document: null, choices: [] }), false);
});

test('approveTaskEmail trims and sends the exact approved words through the review RPC', async () => {
  await withOutbound(async () => {
    let outcome: { data: unknown; error: unknown } = { data: 'queued', error: null };
    const db = tableDb({
      studio_tasks: [{ id: taskId, agent: 'michael', mailbox_id: null }],
      studio_task_questions: []
    }, { rpc: () => outcome });
    const result = await approveTaskEmail(db.db, {
      taskId, revision: ownerId, recipient: ' Sam@Example.org ', subject: ' Your quote ', body: ' Hello Sam. '
    });
    assert.equal(result, 'queued');
    assert.equal(db.rpcs.length, 1);
    assert.equal(db.rpcs[0].name, 'studio_approve_review_email');
    assert.deepEqual(db.rpcs[0].args, {
      target: taskId, revision: ownerId, recipient: 'sam@example.org', subject: 'Your quote',
      body: 'Hello Sam.', mailbox: null, sender: 'Own. Studio Desk <desk@ownsupport.co.uk>'
    });
    outcome = { data: 'stale', error: null };
    assert.equal(await approveTaskEmail(db.db, { taskId, revision: ownerId, recipient: 'sam@example.org', subject: 'S', body: 'B' }), 'stale');
    outcome = { data: null, error: { message: 'boom' } };
    assert.equal(await approveTaskEmail(db.db, { taskId, revision: ownerId, recipient: 'sam@example.org', subject: 'S', body: 'B' }), 'failed');
  });
});

test('approveTaskEmail refuses bad input and a paused task before any queue call', async () => {
  await withOutbound(async () => {
    const db = tableDb({ studio_tasks: [{ id: taskId, agent: 'michael', mailbox_id: null }], studio_task_questions: [] });
    assert.equal(await approveTaskEmail(db.db, { taskId, revision: ownerId, recipient: 'not-an-email', subject: 'S', body: 'B' }), 'invalid');
    assert.equal(await approveTaskEmail(db.db, { taskId, revision: ownerId, recipient: 'a@b.co', subject: 'S', body: '   ' }), 'invalid');
    assert.equal(await approveTaskEmail(db.db, { taskId: ownerId, revision: ownerId, recipient: 'a@b.co', subject: 'S', body: 'B' }), 'invalid');
    const paused = tableDb({
      studio_tasks: [{ id: taskId, agent: 'michael', mailbox_id: null }],
      studio_task_questions: [{ id: ownerId, task_id: taskId, status: 'waiting' }]
    });
    assert.equal(await approveTaskEmail(paused.db, { taskId, revision: ownerId, recipient: 'a@b.co', subject: 'S', body: 'B' }), 'blocked');
    assert.equal(db.rpcs.length, 0);
    assert.equal(paused.rpcs.length, 0);
  });
});

test('the chat prompt, reply save, actions and card render the decision workflow', async () => {
  const [chatLib, actionsLib, chatActions, card, css, migration, chat] = await Promise.all([
    readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/robin-chat-actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/action-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261226120000_robin_chat_actions.sql', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8')
  ]);
  // The ids the model may name come from the live review lists.
  assert.match(chatLib, /studio_tasks'\)\.select\('id,title,detail,agent,lane,due_at,draft_sections,project_id,confirmed_facts'\)\.eq\('status', 'review'\)/);
  assert.match(chatLib, /studio_documents'\)\.select\('id,title,kind'\)\.eq\('status', 'needs_review'\)/);
  assert.match(chatLib, /Action: \{"draft":"<task id from studio\.review>"\}/);
  assert.match(chatLib, /Action: \{"document":"<document id from studio\.documentsWaiting>"\}/);
  assert.match(chatLib, /Action: \{"choices":\["first option","second option"\]\}/);
  assert.match(chatLib, /parseChatAction\(parsed\.action\)/);
  assert.match(chatLib, /stageRobinChatAction\(db, replyId, taggedOwner, action\)/);

  // Every decision action is owner-only, server-side and uses the existing review paths.
  assert.match(chatActions, /export async function approveRobinChatAction/);
  assert.match(chatActions, /export async function saveRobinChatActionEdit/);
  assert.match(chatActions, /export async function setRobinChatActionLater/);
  assert.match(chatActions, /approveTaskEmail\(db, \{/);
  assert.match(chatActions, /studio_review_document/);
  assert.match(chatActions, /studio_robin_save_task_draft/);
  assert.match(chatActions, /studio_robin_save_document_draft/);
  assert.match(chatActions, /recordApproval\(/);
  // Signed-in members cannot read owner_id, so card reads never filter on it; RLS scopes the row.
  assert.doesNotMatch(chatActions, /\.select\([^)]*\)\.eq\('reply_id', replyId\)\.eq\('owner_id', uid\)/);
  assert.match(chatActions, /Only the studio owner can approve this\./);
  assert.doesNotMatch(chatActions, /studio_approve_review_email/);

  // The card shows the draft window, the decision buttons and the red later button.
  for (const label of ['Approve and send', 'Mark complete', 'Edit draft', 'Done', 'I’ll do this later', 'Cancel', 'Do something else', 'Take me there', 'Show again']) {
    assert.ok(card.includes(label), `card is missing ${label}`);
  }
  assert.match(card, /className="chat-action-editor"/);
  assert.match(card, /className="chat-action-meta chat-action-email"/);
  assert.match(card, /<strong>To:<\/strong> \{action\.task\.to\}/);
  assert.match(card, /<strong>Subject:<\/strong> \{action\.task\.subject\}/);
  assert.match(actionsLib, /source_email,inbound_message_id,context_criteria_needs_redraft,project_id/);
  assert.match(actionsLib, /to: recipient,\n          subject,/);
  assert.match(card, /approveRobinChatAction\(replyId\)/);
  assert.match(card, /saveRobinChatActionEdit\(replyId, editText\)/);
  assert.match(card, /setRobinChatActionLater\(replyId, next\)/);
  assert.match(card, /onReply\(label\)/);
  assert.match(css, /\.chat-action-later-button/);
  assert.match(css, /#a33a2a/);
  assert.match(chat, /onReply=\{quickReply\}/);

  // The table is owner-read only through RLS; edits go through owner-checked RPCs.
  assert.match(migration, /create table public\.studio_robin_chat_actions/);
  assert.match(migration, /alter table public\.studio_robin_chat_actions enable row level security/);
  assert.match(migration, /owner_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /studio_private\.project_staff\(true\)/);
  assert.match(migration, /create function public\.studio_robin_save_task_draft/);
  assert.match(migration, /create function public\.studio_robin_save_document_draft/);
  assert.match(migration, /grant select \(reply_id, task_id, document_id, choices, state, resolution, updated_at\)/);
  assert.doesNotMatch(migration, /grant (?:insert|update|delete)[^;]*on public\.studio_robin_chat_actions to authenticated/);
});
