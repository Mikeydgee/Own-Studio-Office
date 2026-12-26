import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  chatExtension, chatFileLimit, chatMessageFromTask, chatMessageHref, chatSearchLimit, chatSearchPattern,
  chatSearchTerm, chatTaskDraft, isChatMedia, parseChatAttachments, type ChatMessage
} from '../lib/chat.ts';
import { readChatMessage, readChatSearch } from '../lib/chat-search.ts';
import { createChatTask } from '../lib/chat-task.ts';
import { zipTexts } from '../lib/chat-zip.ts';

// A small zip: nested/list.csv, notes.txt and photo.png.
const zipFixture = 'UEsDBAoAAAAAAAg1jl0AAAAAAAAAAAAAAAAHABwAbmVzdGVkL1VUCQADT48fa0+PH2t1eAsAAQQWnBkKBOkDAABQSwMECgAAAAAACDWOXYJSlCIMAAAADAAAAA8AHABuZXN0ZWQvbGlzdC5jc3ZVVAkAA0+PH2tPjx9rdXgLAAEEFpwZCgTpAwAAbmVzdGVkIGZpbGUKUEsDBAoAAAAAAAg1jl2m4DxlMQAAADEAAAAJABwAbm90ZXMudHh0VVQJAANPjx9rT48fa3V4CwABBBacGQoE6QMAAFNhbXBsZSBicmllZiBub3RlcyBmb3IgdGhlIGtpdGNoZW4uClNlY29uZCBsaW5lLgpQSwMECgAAAAAACDWOXbzz+AcQAAAAEAAAAAkAHABwaG90by5wbmdVVAkAA0+PH2tPjx9rdXgLAAEEFpwZCgTpAwAAiVBORw0KGgoAAGJpbmFyeVBLAQIeAwoAAAAAAAg1jl0AAAAAAAAAAAAAAAAHABgAAAAAAAAAEADtQQAAAABuZXN0ZWQvVVQFAANPjx9rdXgLAAEEFpwZCgTpAwAAUEsBAh4DCgAAAAAACDWOXYJSlCIMAAAADAAAAA8AGAAAAAAAAQAAAKSBQQAAAG5lc3RlZC9saXN0LmNzdlVUBQADT48fa3V4CwABBBacGQoE6QMAAFBLAQIeAwoAAAAAAAg1jl2m4DxlMQAAADEAAAAJABgAAAAAAAEAAACkgZYAAABub3Rlcy50eHRVVAUAA0+PH2t1eAsAAQQWnBkKBOkDAABQSwECHgMKAAAAAAAINY5dvPP4BxAAAAAQAAAACQAYAAAAAAAAAAAApIEKAQAAcGhvdG8ucG5nVVQFAANPjx9rdXgLAAEEFpwZCgTpAwAAUEsFBgAAAAAEAAQAQAEAAF0BAAAAAA==';

const folder = 'chat/11111111-1111-4111-8111-111111111111';
const file = (over: Record<string, unknown> = {}) => ({
  name: 'kitchen.jpg', type: 'image/jpeg', bytes: 2048,
  path: `${folder}/22222222-2222-4222-8222-222222222222.jpg`, ...over
});

test('chat files stay in the owner folder and use an allowed type', () => {
  const good = parseChatAttachments([file()], folder);
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.value[0].name, 'kitchen.jpg');

  const escape = parseChatAttachments([file({ path: 'chat/someone-else/a.jpg' })], folder);
  assert.equal(escape.ok, false);
  const traversal = parseChatAttachments([file({ path: `${folder}/../a.jpg` })], folder);
  assert.equal(traversal.ok, false);
  const svg = parseChatAttachments([file({ type: 'image/svg+xml' })], folder);
  assert.equal(svg.ok, false);
});

test('chat files respect the count and size limits', () => {
  const five = Array.from({ length: 5 }, (_, index) => file({ path: `${folder}/22222222-2222-4222-8222-22222222222${index}.jpg` }));
  assert.equal(parseChatAttachments(five, folder).ok, false);
  assert.equal(parseChatAttachments([file({ bytes: chatFileLimit + 1 })], folder).ok, false);
  assert.equal(parseChatAttachments([file({ bytes: 0 })], folder).ok, false);
  assert.equal(parseChatAttachments([file({ name: '../../etc/passwd' })], folder).ok, true);
});

test('a zip gives Robin Banks its text files and skips the rest', async () => {
  const entries = await zipTexts(Buffer.from(zipFixture, 'base64'), 1000);
  assert.deepEqual(entries.map((entry) => entry.name), ['list.csv', 'notes.txt']);
  assert.equal(entries[0].text, 'nested file');
  assert.match(entries[1].text, /kitchen/);

  const small = await zipTexts(Buffer.from(zipFixture, 'base64'), 20);
  assert.equal(small[0].text, 'nested file');
  assert.equal(small[1].text.length, 9);
  assert.deepEqual(await zipTexts(Buffer.from('not a zip'), 100), []);
});

test('chat media and extensions are a fixed list', () => {
  assert.equal(isChatMedia('video/mp4'), true);
  assert.equal(isChatMedia('application/zip'), true);
  assert.equal(isChatMedia('text/html'), false);
  assert.equal(chatExtension('video/quicktime'), '.mov');
  assert.equal(chatExtension('text/html'), '');
});

test('a chat message becomes a task row for the chosen agent', () => {
  const draft = chatTaskDraft('  Plan the snug\nCheck the oak sample  ', [], 'pam', 'chat:one');
  assert.deepEqual(draft, {
    title: 'Plan the snug',
    detail: 'Plan the snug\nCheck the oak sample',
    lane: 'Studio',
    agent: 'pam',
    source_ref: 'chat:one'
  });
});

test('a file-only message still makes a task, and an empty message makes none', () => {
  const fileOnly = chatTaskDraft('   ', [file()], 'michael', 'chat:two');
  assert.ok(fileOnly);
  assert.equal(fileOnly.title, 'Files from the chat: kitchen.jpg');
  assert.match(fileOnly.detail, /Files added in the chat: kitchen.jpg/);
  assert.equal(chatTaskDraft(' \n  ', [], 'michael', 'chat:three'), null);
});

const message = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: '33333333-3333-4333-8333-333333333333', author: 'owner',
  body: 'Plan the oak shelf for the snug', state: 'sent', attachments: [],
  created_at: '2026-11-02T10:00:00Z', ...over
});

type SearchDb = Parameters<typeof readChatSearch>[0];

/** A stand-in for the Supabase query chain, so the reader runs without a server. */
function searchDb(rows: ChatMessage[], error: unknown = null) {
  const calls: { pattern?: string; limit?: number } = {};
  const builder = {
    select: () => builder,
    ilike: (_column: string, pattern: string) => { calls.pattern = pattern; return builder; },
    order: () => builder,
    limit: async (limit: number) => { calls.limit = limit; return { data: rows, error }; }
  };
  return { calls, db: { from: () => builder } as unknown as SearchDb };
}

test('a search term is one trimmed line and its wildcards stay plain', () => {
  assert.equal(chatSearchTerm('  oak   shelf '), 'oak shelf');
  assert.equal(chatSearchTerm('   '), '');
  assert.equal(chatSearchTerm('x'.repeat(200)).length, 80);
  assert.equal(chatSearchPattern('   '), '');
  assert.equal(chatSearchPattern('oak'), '%oak%');
  assert.equal(chatSearchPattern('50%_off'), '%50\\%\\_off%');
});

test('an empty search reads no message at all', async () => {
  let asked = false;
  const db = { from: () => { asked = true; throw new Error('the empty search must not query'); } } as unknown as SearchDb;
  assert.deepEqual(await readChatSearch(db, '   '), { messages: [], error: false });
  assert.equal(asked, false);
});

test('a search with no match returns no rows and keeps the cap', async () => {
  const { calls, db } = searchDb([]);
  assert.deepEqual(await readChatSearch(db, 'attic'), { messages: [], error: false });
  assert.equal(calls.pattern, '%attic%');
  assert.equal(calls.limit, chatSearchLimit);
  assert.deepEqual(await readChatSearch(searchDb([], { message: 'down' }).db, 'oak'), {
    messages: [], error: true
  });
});

test('a search returns an older message', async () => {
  const older = message({ id: '44444444-4444-4444-8444-444444444444', body: 'The oak sample is in the snug' });
  const { db, calls } = searchDb([older]);
  const found = await readChatSearch(db, ' OAK ');
  assert.deepEqual(found, { messages: [older], error: false });
  assert.equal(calls.pattern, '%OAK%');
});

test('the chat search has a clear control and a no-result state', async () => {
  const [chat, actions, css] = await Promise.all([
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8')
  ]);
  assert.match(chat, /searchChatMessages\(term\)/);
  assert.match(chat, /No messages match/);
  assert.match(chat, /Clear the search/);
  assert.match(css, /\.michael-chat-search\b/);
  assert.match(actions, /readChatSearch\(db, typeof query/);
  assert.doesNotMatch(actions, /\.ilike\(/);
});

test('on a phone the chat fills the window and opens from the bottom bar', async () => {
  const [chrome, chat, chatCss, appCss, navCss] = await Promise.all([
    readFile(new URL('../app/daybook/AppChrome.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/michael-chat/chat.css', import.meta.url), 'utf8'),
    readFile(new URL('../app/daybook/app.css', import.meta.url), 'utf8'),
    readFile(new URL('../app/daybook/daybook.css', import.meta.url), 'utf8')
  ]);
  // The owner gets a Chat button in the phone bottom bar; other roles do not.
  const bottomBar = chrome.slice(chrome.indexOf('className="db-bottom-nav"'));
  assert.match(bottomBar, /\{nav\.owner && <Link\s+href="\/ask"[\s\S]*?<span>Chat<\/span>\s*<\/Link>\}/);
  assert.match(navCss, /\.db-bottom-nav \{[^}]*grid-auto-flow: column; grid-auto-columns: minmax\(0, 1fr\)/);
  // On a phone the chat fills the window and has an X in the top corner to close.
  assert.match(chat, /className="quiet michael-inline-close"/);
  assert.match(chat, /if \(window\.history\.length > 1\) router\.back\(\);\s*else router\.replace\('\/'\);/);
  assert.match(chatCss, /\.michael-close, \.michael-inline-close \{ display: none;/);
  assert.match(appCss, /@media \(max-width: 980px\) \{\s*\/\* Robin chat on a phone fills the window, with an X in the top corner to close\. \*\/\s*\.db-app \.db-ask-page \.michael-chat\[data-presentation='inline'\] \{\s*position: fixed; inset: 0; z-index: 75; width: 100%; max-width: none;\s*height: 100vh; height: 100dvh; border: 0; border-radius: 0; box-shadow: none;/);
  assert.match(appCss, /\[data-presentation='inline'\] \.michael-inline-close \{ display: inline-grid;/);
});

test('the chat action saves through the one task path and starts the new id', async () => {
  const [actions, path] = await Promise.all([
    readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/chat-task.ts', import.meta.url), 'utf8')
  ]);
  assert.match(actions, /createChatTask\(/);
  assert.match(actions, /startAgentWorkNow\(result\.task\)/);
  assert.doesNotMatch(actions, /studio_tasks'\)\s*\.insert/);
  assert.match(path, /saveTask\(db, draft\)/);
  assert.match(path, /error\.code === '23505'/);
  assert.doesNotMatch(path, /studio_tasks'\)\s*\.insert/);
});

type TaskDb = Parameters<typeof createChatTask>[0];
type MessageDb = Parameters<typeof readChatMessage>[0];

/** A stand-in for the task queries, so the one chat task path runs without a server. */
function taskDb(options: { existing?: string | null; raced?: string | null; insertError?: { code: string } | null } = {}) {
  let maybe = 0;
  let inserts = 0;
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.limit = () => builder;
  builder.maybeSingle = async () => {
    maybe += 1;
    const id = maybe === 1 ? options.existing : options.raced;
    return { data: id ? { id } : null, error: null };
  };
  builder.insert = () => { inserts += 1; return builder; };
  builder.single = async () => options.insertError
    ? { data: null, error: options.insertError }
    : { data: { id: 'new-task' }, error: null };
  const db = { from: () => builder } as unknown as TaskDb;
  return { db, inserts: () => inserts, asked: () => maybe };
}

test('a chat message makes one task and a second press returns the same task', async () => {
  const first = taskDb();
  assert.deepEqual(
    await createChatTask(first.db, { id: message().id, body: '  Plan the snug  ', attachments: [] }, 'pam'),
    { ok: true, task: 'new-task', created: true }
  );
  assert.equal(first.inserts(), 1);

  const again = taskDb({ existing: 'new-task' });
  assert.deepEqual(
    await createChatTask(again.db, { id: message().id, body: 'Plan the snug', attachments: [] }, 'pam'),
    { ok: true, task: 'new-task', created: false }
  );
  assert.equal(again.inserts(), 0);

  // A second press that races the first insert gets the first row, not a new one.
  const raced = taskDb({ insertError: { code: '23505' }, raced: 'new-task' });
  assert.deepEqual(
    await createChatTask(raced.db, { id: message().id, body: 'Plan the snug', attachments: [] }, 'pam'),
    { ok: true, task: 'new-task', created: false }
  );
  assert.equal(raced.inserts(), 1);

  // An empty message makes no task and reads no task row.
  const blank = taskDb();
  assert.deepEqual(
    await createChatTask(blank.db, { id: message().id, body: '   ', attachments: [] }, 'pam'),
    { ok: false, error: 'This message has nothing to turn into a task.' }
  );
  assert.equal(blank.asked(), 0);
});

test('only the signed-in owner can make a task, and only from an owner message', async () => {
  const actions = await readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8');
  assert.match(actions, /const \{ db, owner \} = await requireMember\(\)/);
  assert.match(actions, /if \(!owner\) return \{ ok: false, error: 'Only the studio owner can create a task from the chat\.' \}/);
  assert.match(actions, /\.eq\('author', 'owner'\)/);
  assert.match(actions, /createChatTask\(/);
});

test('a chat task links back to its message', () => {
  const id = '44444444-4444-4444-8444-444444444444';
  assert.equal(chatMessageFromTask(`chat:${id}`), id);
  assert.equal(chatMessageFromTask(` chat:${id} `), id);
  assert.equal(chatMessageFromTask('ENQ-024'), null);
  assert.equal(chatMessageFromTask('chat:not-a-message'), null);
  assert.equal(chatMessageFromTask(null), null);
  assert.equal(chatMessageHref('task-1', id), `/ask?chat=${id}`);
});

test('a task link reads one message even when it is not in the recent list', async () => {
  const row = message({ id: '55555555-5555-4555-8555-555555555555' });
  const found = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) } as unknown as MessageDb;
  assert.deepEqual(await readChatMessage(found, row.id), { message: row, error: false });
  const missing = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) } as unknown as MessageDb;
  assert.deepEqual(await readChatMessage(missing, row.id), { message: null, error: false });
});

test('the task screen links back to the chat message', async () => {
  const taskReview = await readFile(new URL('../app/task-review.tsx', import.meta.url), 'utf8');
  assert.match(taskReview, /chatMessageFromTask\(task\.source_ref\)/);
  assert.match(taskReview, /chatMessageHref\(task\.id, chatMessage\)/);
});
