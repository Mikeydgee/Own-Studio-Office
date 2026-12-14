import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatExtension, chatFileLimit, isChatMedia, parseChatAttachments } from '../lib/chat.ts';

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

test('chat media and extensions are a fixed list', () => {
  assert.equal(isChatMedia('video/mp4'), true);
  assert.equal(isChatMedia('application/zip'), true);
  assert.equal(isChatMedia('text/html'), false);
  assert.equal(chatExtension('video/quicktime'), '.mov');
  assert.equal(chatExtension('text/html'), '');
});
