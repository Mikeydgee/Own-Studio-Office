import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chatExtension, chatFileLimit, chatTaskDraft, isChatMedia, parseChatAttachments } from '../lib/chat.ts';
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

test('a zip gives Michael its text files and skips the rest', async () => {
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

test('the chat action saves through the one task path and starts the new id', async () => {
  const actions = await readFile(new URL('../app/michael-chat/actions.ts', import.meta.url), 'utf8');
  assert.match(actions, /chatTaskDraft\(/);
  assert.match(actions, /saveTask\(db, draft\)/);
  assert.match(actions, /startAgentWorkNow\(created\)/);
  assert.match(actions, /insertError\.code === '23505'/);
  assert.doesNotMatch(actions, /studio_tasks'\)\s*\.insert/);
});
