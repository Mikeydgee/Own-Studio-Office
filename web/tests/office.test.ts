import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftTiming, reviewOverdue } from '../lib/office.ts';

test('office estimates only live draft claims and stops counting down when they overrun', () => {
  const claim = '2026-12-11T09:00:00Z';
  const now = new Date('2026-12-11T09:00:12Z');
  assert.deepEqual(draftTiming(claim, 26, now), { active: true, label: 'About 15 sec left', note: '12 sec elapsed' });
  assert.equal(draftTiming(claim, null, now).label, 'ETA pending');
  assert.equal(draftTiming(claim, 12, now).label, 'Taking longer than usual');
  assert.equal(draftTiming(claim, 26, new Date('2026-12-11T09:04:00Z')).label, 'Draft delayed');
  assert.equal(draftTiming(null, 26, now).active, false);
});

test('office review dates go overdue at London midnight, including during BST', () => {
  const due = '2026-06-07T12:00:00Z';
  assert.equal(reviewOverdue(due, new Date('2026-06-07T22:59:59Z')), false);
  assert.equal(reviewOverdue(due, new Date('2026-06-07T23:00:00Z')), true);
});
