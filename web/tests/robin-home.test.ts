import assert from 'node:assert/strict';
import test from 'node:test';
import { showRobinHome, showWorkQueue } from '../lib/robin-home.ts';

test('Robin-first Desk is owner-only and disabled unless explicitly enabled', () => {
  assert.equal(showRobinHome(true, undefined, {}), false);
  assert.equal(showRobinHome(true, 'false', {}), false);
  assert.equal(showRobinHome(true, '1', {}), false);
  assert.equal(showRobinHome(false, 'true', {}), false);
  assert.equal(showRobinHome(true, 'true', {}), true);
});

test('Robin message links are inline but existing Today task links and filters remain intact', () => {
  assert.equal(showRobinHome(true, 'true', { chat: 'f29e7748-9901-4553-a558-e3fe9c59e632' }), true);
  for (const params of [{ task: 'abc' }, { filter: 'review' }, { filter: 'all', agent: 'pam', page: '2' },
    { new: '1' }, { notice: 'saved' }, { chat: 'abc', task: 'def' }, { mail: 'sent' }]) {
    assert.equal(showRobinHome(true, 'true', params), false);
  }
});

test('focused Work queue accepts canonical, old task and filter links only for the enabled owner', () => {
  const requests = [
    { view: 'queue' }, { filter: 'all' }, { filter: 'review', agent: 'pam', page: '2' },
    { task: 'legacy', chat: 'explicit-source' }, { new: '1' }, { notice: 'created' }, { mail: 'queued' },
  ];
  for (const params of requests) {
    assert.equal(showWorkQueue(true, 'true', params), true);
    assert.equal(showWorkQueue(false, 'true', params), false);
    assert.equal(showWorkQueue(true, 'false', params), false);
  }
  for (const params of [{}, { chat: 'explicit-desk' }, { view: 'today', filter: 'review' }, { unsupported: 'value' }]) {
    assert.equal(showWorkQueue(true, 'true', params), false);
  }
});
