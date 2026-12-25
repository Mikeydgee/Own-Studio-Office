import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chatMessage, type ChatMessage, type ChatMessageRow } from '../lib/chat.ts';
import {
  countUnreadChatFollowUps, markChatFollowUpsRead, parseChatFollowUpLine,
  readChatFollowUps, sampleChatFollowUps, type ChatFollowUp
} from '../lib/chat-followups.ts';
import { buildChatSuggestions, chatSuggestionLimit } from '../lib/chat-suggestions.ts';

type Db = Parameters<typeof readChatFollowUps>[0];

function fakeDb(tables: Record<string, unknown[]>, errors: Record<string, string> = {}) {
  const db = {
    from(table: string) {
      const filters: { column: string; test: (value: unknown) => boolean }[] = [];
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (column: string, value: unknown) => {
        filters.push({ column, test: (item) => item === value }); return builder;
      };
      builder.neq = (column: string, value: unknown) => {
        filters.push({ column, test: (item) => item !== value }); return builder;
      };
      builder.lte = (column: string, value: unknown) => {
        filters.push({ column, test: (item) => String(item ?? '') <= String(value ?? '') }); return builder;
      };
      builder.ilike = (column: string, value: unknown) => {
        const term = String(value ?? '').replace(/%/g, '').toLowerCase();
        filters.push({ column, test: (item) => String(item ?? '').toLowerCase() === term }); return builder;
      };
      builder.order = () => builder;
      builder.limit = async (limit: number) => {
        if (errors[table]) return { data: null, error: { message: errors[table] } };
        const rows = (tables[table] ?? []).filter((row) =>
          filters.every((filter) => filter.test((row as Record<string, unknown>)[filter.column])));
        return { data: rows.slice(0, limit), error: null };
      };
      return builder;
    }
  };
  return db as unknown as Db;
}

const ids = {
  questionTask: '11111111-1111-4111-8111-111111111111',
  failedTask: '22222222-2222-4222-8222-222222222222',
  reviewTask: '33333333-3333-4333-8333-333333333333',
  decision: '44444444-4444-4444-8444-444444444444',
  project: '55555555-5555-4555-8555-555555555555',
  followup: '66666666-6666-4666-8666-666666666666',
  customerQuestion: '77777777-7777-4777-8777-777777777777',
  enquiry: '88888888-8888-4888-8888-888888888888'
};

const followUpTables = {
  studio_task_questions: [{
    task_id: ids.questionTask, question: 'Which curtain heading did the client choose?',
    asked_at: '2026-12-24T09:00:00Z', status: 'waiting', studio_tasks: { title: 'Review the bedroom brief' }
  }],
  studio_tasks: [
    { id: ids.failedTask, title: 'Chase the supplier sample', status: 'failed' },
    { id: ids.reviewTask, title: 'Lighting plan', due_at: '2026-12-24T10:00:00Z', status: 'review' }
  ],
  studio_project_decisions: [{
    id: ids.decision, project_id: ids.project, title: 'Oak finish', blocks_work: true, needed_by: '2026-12-26', status: 'open'
  }],
  studio_approval_index: [
    { source_key: 'document:one', kind: 'document', state: 'needs_review' },
    { source_key: 'variation:two', kind: 'variation', state: 'requested' }
  ],
  studio_followups: [{
    id: ids.followup, customer_name: 'Alex Sample', detail: 'Send the revised quote', due_on: '2020-01-01', status: 'open'
  }],
  studio_questions: [{ id: ids.customerQuestion, question: 'Can you start in May?', status: 'waiting' }],
  studio_enquiry_feed: [{
    id: ids.enquiry, reference: 'ENQ-024', contact_name: 'Sam Taylor', enquiry_type: 'kitchen', status: 'New'
  }]
};

test('a hidden FollowUp line is removed from the reply and keeps its kind', () => {
  const parsed = parseChatFollowUpLine('Shall I send the quote?\n\nFollowUp: Decision\nMemory: none');
  assert.equal(parsed.kind, 'decision');
  assert.equal(parsed.text, 'Shall I send the quote?\n\nMemory: none');
  assert.equal(parseChatFollowUpLine('Just a note.\nFollow-up: blocker now').kind, 'blocker');
  assert.equal(parseChatFollowUpLine('Nothing needed.\nFollowUp: none').kind, null);
  assert.equal(parseChatFollowUpLine('Nothing needed.\nFollowUp: something else').kind, null);
  assert.equal(parseChatFollowUpLine('Plain reply with no hidden line').text, 'Plain reply with no hidden line');
});

test('the live follow-ups put blockers first, then decisions, then actions', async () => {
  const items: ChatFollowUp[] = await readChatFollowUps(fakeDb(followUpTables));
  assert.equal(items.length, 8);
  assert.deepEqual(items.map((item) => item.kind), [
    'blocker', 'blocker', 'decision', 'decision', 'decision', 'action', 'action', 'action'
  ]);
  assert.equal(items[0].href, `/?task=${ids.questionTask}#task-question`);
  assert.match(items[0].context ?? '', /Review the bedroom brief/);
  assert.equal(items[0].linkLabel, 'Answer the question');
  assert.equal(items[1].href, `/?task=${ids.failedTask}#review`);
  assert.equal(items[2].question, 'Can you review “Lighting plan”?');
  assert.equal(items[2].href, `/?task=${ids.reviewTask}#review`);
  assert.equal(items[3].href, `/projects/${ids.project}?focusDecision=${ids.decision}#decision-${ids.decision}`);
  assert.match(items[3].question, /blocking work/);
  assert.equal(items[4].href, '/approvals');
  assert.match(items[4].context ?? '', /^2 waiting/);
  assert.equal(items[5].question, 'Have you followed up with Alex Sample?');
  assert.equal(items[5].href, '/follow-ups#due');
  assert.equal(items[6].question, 'Can you answer: “Can you start in May?”?');
  assert.equal(items[6].href, '/questions#waiting');
  assert.equal(items[7].question, 'Can you reply to the new enquiry from Sam Taylor?');
  assert.equal(items[7].href, '/enquiries');
});

test('follow-ups stay small and skip missing or failed reads', async () => {
  const capped = await readChatFollowUps(fakeDb(followUpTables), 3);
  assert.deepEqual(capped.map((item) => item.kind), ['blocker', 'blocker', 'decision']);
  assert.deepEqual(await readChatFollowUps(fakeDb({})), []);
  const partial = await readChatFollowUps(fakeDb(followUpTables, { studio_tasks: 'down', studio_enquiry_feed: 'down' }));
  assert.ok(!partial.some((item) => item.id.startsWith('task-failed')));
  assert.ok(!partial.some((item) => item.id.startsWith('enquiry:')));
  assert.deepEqual(partial[0], {
    id: `task-question:${ids.questionTask}`, kind: 'blocker',
    question: 'Which curtain heading did the client choose?',
    context: 'Blocking: Review the bedroom brief',
    href: `/?task=${ids.questionTask}#task-question`, linkLabel: 'Answer the question'
  });
  assert.equal(partial.length, 5);
});

function seenDb(start: string[] = [], error?: string) {
  const seen = new Set(start);
  const db = {
    from(table: string) {
      if (table !== 'studio_chat_followup_reads') throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          in: async (_column: string, ids: string[]) => error
            ? { data: null, error: { message: error } }
            : {
              data: [...seen].filter((id) => ids.includes(id)).map((id) => ({ follow_up_id: id })),
              error: null
            }
        }),
        upsert: async (rows: { follow_up_id: string }[]) => {
          if (error) return { error: { message: error } };
          for (const row of rows) seen.add(row.follow_up_id);
          return { error: null };
        }
      };
    }
  };
  return { db: db as unknown as Parameters<typeof countUnreadChatFollowUps>[0], seen };
}

test('live follow-ups stay unread until John sees them, then clear', async () => {
  const followUps = [{ id: 'task-review:one' }, { id: 'approvals:2' }, { id: 'followup:two' }];
  const { db, seen } = seenDb(['approvals:2']);
  assert.equal(await countUnreadChatFollowUps(db, followUps), 2);
  assert.equal(await markChatFollowUpsRead(db, ['task-review:one', 'followup:two', 7, null, 'task-review:one']), true);
  assert.deepEqual([...seen].sort(), ['approvals:2', 'followup:two', 'task-review:one']);
  assert.equal(await countUnreadChatFollowUps(db, followUps), 0);
  assert.equal(await markChatFollowUpsRead(db, []), true);
  assert.equal(await markChatFollowUpsRead(db, 'approvals:2'), true);
  assert.equal(await countUnreadChatFollowUps(seenDb([], 'down').db, followUps), 0);
  assert.equal(await markChatFollowUpsRead(seenDb([], 'down').db, ['task-review:one']), false);
  assert.equal(await countUnreadChatFollowUps(seenDb().db, []), 0);
});

test('the sample workspace shows one follow-up of each important kind', () => {
  assert.deepEqual(new Set(sampleChatFollowUps.map((item) => item.kind)), new Set(['blocker', 'decision', 'action']));
  for (const item of sampleChatFollowUps) {
    assert.ok(item.question.length > 8);
    assert.ok(item.href.startsWith('/preview?'));
  }
});

test('a follow-up kind is kept only on a Robin Banks message', () => {
  const row: ChatMessageRow = {
    id: 'm', author: 'michael', body: 'Can you decide?', state: 'sent', attachments: [],
    created_at: '2026-12-24T09:00:00Z', follow_up_kind: 'decision'
  };
  assert.equal(chatMessage(row).followUpKind, 'decision');
  assert.equal(chatMessage({ ...row, follow_up_kind: 'unknown' }).followUpKind, undefined);
  assert.equal(chatMessage({ ...row, author: 'owner' }).followUpKind, undefined);
  assert.ok(chatMessage({ ...row, follow_up_kind: null }).followUpKind === undefined);
});

const message = (over: Partial<ChatMessage> = {}): Pick<ChatMessage, 'author' | 'body' | 'state'> => ({
  author: 'michael', body: 'Ready.', state: 'sent', ...over
});

test('suggestions start from the live follow-ups and keep the old starter question', () => {
  const base = buildChatSuggestions({ messages: [] });
  assert.equal(base[0], 'What needs my decision today?');
  assert.ok(base.length <= chatSuggestionLimit);

  const urgent = buildChatSuggestions({
    messages: [], followUps: [{ kind: 'blocker' }, { kind: 'decision' }, { kind: 'question' }, { kind: 'action' }]
  });
  assert.deepEqual(urgent.slice(0, 3), [
    'What is blocking work right now?', 'What needs my decision today?', 'What needs doing next?'
  ]);
});

test('suggestions change with the latest topic and the chosen project', () => {
  const client = buildChatSuggestions({
    messages: [message({ author: 'owner', body: 'Help me write to the client about the follow-up' })]
  });
  assert.ok(client.includes('Help me draft a client follow-up'));
  assert.ok(client.includes('Who has not had a reply?'));

  const money = buildChatSuggestions({
    messages: [message({ body: 'The invoice is overdue and the payment has not arrived.' })]
  });
  assert.ok(money.includes('What invoices are overdue?'));
  assert.ok(money.includes('What is my cash position this month?'));

  const project = buildChatSuggestions({ messages: [], projectSelected: true });
  assert.ok(project.includes('What is next on this project?'));
  assert.ok(project.includes('What is waiting on the client?'));
});

test('suggestions never repeat and stop at the limit', () => {
  const all = buildChatSuggestions({
    messages: [message({ body: 'task quote invoice booking project deadline client' })],
    followUps: [{ kind: 'blocker' }, { kind: 'decision' }, { kind: 'action' }, { kind: 'question' }],
    projectSelected: true
  });
  assert.equal(all.length, chatSuggestionLimit);
  assert.equal(new Set(all.map((prompt) => prompt.toLowerCase())).size, all.length);
  assert.ok(all.every((prompt) => prompt.length > 0));
});

test('the chat shows bordered follow-ups and a scrollable suggestion strip', async () => {
  const [chat, css, route, actions, model, migration, readsMigration] = await Promise.all([
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8'),
    readFile(new URL('../app/api/michael-chat/route.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261224000000_chat_followup_kind.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261224010000_chat_followup_reads.sql', import.meta.url), 'utf8')
  ]);
  assert.match(chat, /buildChatSuggestions/);
  assert.match(chat, /chat-followup-list/);
  assert.match(chat, /chat-followup-card/);
  assert.match(chat, /chat-suggestions/);
  assert.doesNotMatch(chat, /chat-suggestions-nav/);
  assert.match(chat, /initialFollowUps/);
  assert.doesNotMatch(chat, /starterPrompts/);
  assert.match(css, /\.chat-suggestions\s*\{[^}]*overflow-x: auto/s);
  assert.match(css, /\.chat-followup-card\s*\{[^}]*border-radius: 13px/s);
  assert.match(css, /\[data-follow-up='blocker'\][^}]*state-alert-fg/s);
  assert.match(route, /readChatFollowUps\(followUpDb\)/);
  assert.match(route, /countUnreadChatFollowUps\(followUpDb, followUps\)/);
  assert.match(route, /needsInput: chatNeedsInput\(messages\), followUps, unreadFollowUps/);
  assert.match(actions, /markChatFollowUpsRead\(db, followUpIds\)/);
  assert.match(chat, /unreadFollowUps/);
  assert.match(chat, /setAttention\(needsInput \+ unreadFollowUps\)/);
  assert.match(chat, /data-attention=\{attention > 0/);
  assert.match(chat, /markChatRead\(followUps\.map\(\(item\) => item\.id\)\)/);
  assert.match(model, /FollowUp: <action, blocker or decision>/);
  assert.match(model, /parseChatFollowUpLine\(raw\)/);
  assert.match(model, /follow_up_kind: followUpKind/);
  assert.match(migration, /follow_up_kind in \('action', 'blocker', 'decision', 'question'\)/);
  assert.match(readsMigration, /create table public\.studio_chat_followup_reads/);
  assert.match(readsMigration, /enable row level security/);
});
