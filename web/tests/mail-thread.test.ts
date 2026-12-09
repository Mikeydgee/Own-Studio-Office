import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageId, threadReferences } from '../lib/mail-thread.ts';

test('reply headers include only valid message identifiers and end with the parent', () => {
  assert.equal(messageId('one@example.com'), '<one@example.com>');
  assert.equal(messageId('<one@example.com>\r\nBcc: another@example.com'), null);
  assert.equal(threadReferences('<first@example.com> <bad header@example.com> <parent@example.com>', '<parent@example.com>'),
    '<first@example.com> <parent@example.com>');
});
