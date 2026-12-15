import assert from 'node:assert/strict';
import { test } from 'node:test';
import { healthBody } from '../lib/health-view.ts';

test('public health response hides internal dependency names', () => {
  assert.deepEqual(healthBody(true, { worker: true, chat: true, files: true }, false), { ok: true });
  assert.deepEqual(healthBody(false, { worker: false, chat: true, files: true }, false), { ok: false });
  assert.deepEqual(healthBody(true, { worker: true, chat: false, files: true }, true),
    { ok: true, worker: true, chat: false, files: true });
});
