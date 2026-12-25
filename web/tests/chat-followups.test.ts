import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chatMessage, type ChatMessage, type ChatMessageRow } from '../lib/chat.ts';
import {
  countUnreadChatFollowUps, markChatFollowUpsRead, parseChatFollowUpLine,
  readChatFollowUps, sampleChatFollowUps, type ChatFollowUp
} from '../lib/chat-followups.ts';
import {
  buildChatSuggestions, chatReplySuggestionLimit, chatSuggestionLimit, parseChatSuggestionLines, readChatSuggestions
} from '../lib/chat-suggestions.ts';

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

test('next-task suggestions stay only on a sent Robin Banks message', () => {
  const suggestions = [{ label: 'Send Alex the quote', prompt: 'Send Alex the revised quote for the kitchen and confirm the lead time.' }];
  const row: ChatMessageRow = {
    id: 'm', author: 'michael', body: 'The quote is ready.', state: 'sent', attachments: [],
    created_at: '2026-12-25T09:00:00Z', suggestions
  };
  assert.deepEqual(chatMessage(row).suggestions, suggestions);
  assert.equal(chatMessage({ ...row, author: 'owner' }).suggestions, undefined);
  assert.equal(chatMessage({ ...row, state: 'thinking', body: '' }).suggestions, undefined);
  assert.equal(chatMessage({ ...row, suggestions: 'not a list' }).suggestions, undefined);
  assert.equal(chatMessage({ ...row, suggestions: null }).suggestions, undefined);
});

const message = (over: Partial<ChatMessage> = {}): Pick<ChatMessage, 'author' | 'body' | 'state' | 'suggestions'> => ({
  author: 'michael', body: 'Ready.', state: 'sent', ...over
});

test('suggestions start from the live follow-ups and keep the old starter question', () => {
  const base = buildChatSuggestions({ messages: [] });
  assert.equal(base[0].label, 'What needs my decision today?');
  assert.equal(base[0].prompt, base[0].label);
  assert.ok(base.length <= chatSuggestionLimit);

  const urgent = buildChatSuggestions({
    messages: [], followUps: [{ kind: 'blocker' }, { kind: 'decision' }, { kind: 'question' }, { kind: 'action' }]
  });
  assert.deepEqual(urgent.slice(0, 3).map((item) => item.label), [
    'What is blocking work right now?', 'What needs my decision today?', 'What needs doing next?'
  ]);
});

test('suggestions change with the latest topic and the chosen project', () => {
  const labels = (items: { label: string }[]) => items.map((item) => item.label);
  const client = labels(buildChatSuggestions({
    messages: [message({ author: 'owner', body: 'Help me write to the client about the follow-up' })]
  }));
  assert.ok(client.includes('Help me draft a client follow-up'));
  assert.ok(client.includes('Who has not had a reply?'));

  const money = labels(buildChatSuggestions({
    messages: [message({ body: 'The invoice is overdue and the payment has not arrived.' })]
  }));
  assert.ok(money.includes('What invoices are overdue?'));
  assert.ok(money.includes('What is my cash position this month?'));

  const project = labels(buildChatSuggestions({ messages: [], projectSelected: true }));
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
  assert.equal(new Set(all.map((item) => item.label.toLowerCase())).size, all.length);
  assert.ok(all.every((item) => item.label.length > 0 && item.prompt.length > 0));
});

test('pills follow the next tasks from the last reply and ignore older replies', () => {
  const older = message({
    author: 'michael', body: 'Old reply',
    suggestions: [{ label: 'Old task', prompt: 'An old prompt to send.' }]
  });
  const latest = message({
    author: 'michael', body: 'The quote for Alex is ready to send.',
    suggestions: [
      { label: 'Send Alex the quote', prompt: 'Send Alex the revised quote for the kitchen and confirm the three-week lead time.' },
      { label: 'Check the lead time', prompt: 'Check the current lead time for the oak worktop before I reply to Alex.' }
    ]
  });
  const pills = buildChatSuggestions({ messages: [older, message({ author: 'owner', body: 'Thanks' }), latest] });
  assert.deepEqual(pills, latest.suggestions);
  assert.equal(buildChatSuggestions({ messages: [older] })[0].label, 'Old task');
  assert.notDeepEqual(pills, buildChatSuggestions({ messages: [older] }));
  const fallback = buildChatSuggestions({ messages: [{ ...latest, suggestions: [] }] });
  assert.ok(fallback.some((item) => item.label === 'What invoices are overdue?'));
  assert.notDeepEqual(fallback, pills);
});

test('hidden Next lines are removed and capped to three pills', () => {
  const parsed = parseChatSuggestionLines([
    'The quote for Alex is ready.',
    '',
    'Next: Send Alex the quote | Send Alex the revised quote for the kitchen and confirm the lead time.',
    'Next: Check the oak lead time | Check the current lead time for the oak worktop before I reply to Alex.',
    'Next: Book the measure | Book the measure visit for Alex next week.',
    'Next: Fourth task | This fourth prompt is dropped by the limit.',
    'Next: Missing bar line',
    'Next:  | prompt with no label',
    'Next: Empty prompt | ',
    'Memory: none'
  ].join('\n'));
  assert.equal(parsed.text, 'The quote for Alex is ready.\n\nMemory: none');
  assert.equal(parsed.suggestions.length, chatReplySuggestionLimit);
  assert.deepEqual(parsed.suggestions[0], {
    label: 'Send Alex the quote',
    prompt: 'Send Alex the revised quote for the kitchen and confirm the lead time.'
  });
  assert.equal(parsed.suggestions[2].label, 'Book the measure');
  assert.deepEqual(parseChatSuggestionLines('No next tasks.'), { text: 'No next tasks.', suggestions: [] });
});

test('stored suggestions are read safely', () => {
  const rows = readChatSuggestions([
    { label: '  Send the quote  ', prompt: 'Send Alex the revised quote for the kitchen.' },
    { label: 'Send the quote again', prompt: 'Send Alex the revised quote for the kitchen.' },
    { label: '', prompt: 'No label.' },
    { label: 'No prompt', prompt: '   ' },
    null, 'text', { label: 7, prompt: 'Wrong type.' },
    { label: 'Check the oak lead time', prompt: 'Check the current lead time for the oak worktop.' },
    { label: 'Book the measure', prompt: 'Book the measure visit for Alex next week.' },
    { label: 'Fourth task', prompt: 'This fourth prompt is dropped.' }
  ]);
  assert.deepEqual(rows, [
    { label: 'Send the quote', prompt: 'Send Alex the revised quote for the kitchen.' },
    { label: 'Check the oak lead time', prompt: 'Check the current lead time for the oak worktop.' },
    { label: 'Book the measure', prompt: 'Book the measure visit for Alex next week.' }
  ]);
  assert.deepEqual(readChatSuggestions(null), []);
  assert.deepEqual(readChatSuggestions({ label: 'Not a list', prompt: 'x' }), []);
});

test('the chat shows bordered follow-ups, follow-on pills, hide, copy and undo controls', async () => {
  const [chat, css, route, actions, model, migration, readsMigration, suggestionsMigration, undoMigration] = await Promise.all([
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8'),
    readFile(new URL('../app/api/michael-chat/route.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261224000000_chat_followup_kind.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261224010000_chat_followup_reads.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261225000000_chat_suggestions.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261225010000_memory_reply_undo.sql', import.meta.url), 'utf8')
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
  assert.match(chat, /chat-suggestions-row/);
  assert.match(chat, /chat-suggestions-hide/);
  assert.match(chat, /aria-label="Hide suggestions"/);
  assert.match(chat, /title=\{suggestion\.prompt\}/);
  assert.match(chat, /updateDraft\(suggestion\.prompt, files\)/);
  assert.match(chat, /setTimeout\(\(\) => \{[\s\S]{0,160}void send\(\{ text: suggestion\.prompt \}\)/);
  assert.match(chat, /navigator\.clipboard\.writeText\(message\.body\)/);
  assert.match(chat, /className="quiet chat-copy"/);
  assert.match(chat, /className="quiet chat-undo"/);
  assert.match(chat, /onUndo=\{undoId === message\.id/);
  assert.match(chat, /undoChatReply\(id\)/);
  assert.match(css, /\.chat-copy,\s*\n\.chat-undo\s*\{/);
  assert.match(css, /\.chat-suggestion-sending\s*\{/);
  assert.match(actions, /export async function undoChatReply/);
  assert.match(actions, /Only the last reply from Robin Banks can be undone/);
  const undoSource = actions.slice(actions.indexOf('export async function undoChatReply'));
  assert.match(undoSource, /undoMemory\(db, id,[\s\S]{0,400}state: 'thinking'[\s\S]{0,200}suggestions: \[\][\s\S]{0,500}after\(\(\) => replyAsMichael\(id, uid\)\)/);
  assert.match(undoMigration, /add column if not exists answered_by_message_id uuid/);
  assert.match(undoMigration, /on delete set null/);
  assert.match(model, /FollowUp: <action, blocker or decision>/);
  assert.match(model, /Next: <short task label> \| <detailed message John could send you next>/);
  assert.match(model, /parseChatSuggestionLines\(raw\)/);
  assert.match(model, /parseChatFollowUpLine\(suggested\.text\)/);
  assert.match(model, /follow_up_kind: followUpKind/);
  assert.match(model, /suggestions: suggested\.suggestions/);
  assert.match(migration, /follow_up_kind in \('action', 'blocker', 'decision', 'question'\)/);
  assert.match(readsMigration, /create table public\.studio_chat_followup_reads/);
  assert.match(readsMigration, /enable row level security/);
  assert.match(suggestionsMigration, /add column if not exists suggestions jsonb not null default '\[\]'::jsonb/);
  assert.match(suggestionsMigration, /jsonb_array_length\(suggestions\) <= 3/);
});
