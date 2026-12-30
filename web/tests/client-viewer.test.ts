import test from 'node:test';
import assert from 'node:assert/strict';
import { safeClientPath, stableClientPath, confirmedMilestoneLabel, ensureClientAccount } from '../lib/client-viewer.ts';

const id = '10000000-0000-4000-8000-000000000001';

test('sign-in returns only to a stable successor path', () => {
  assert.equal(stableClientPath(id), `/client/projects/${id}`);
  assert.equal(safeClientPath(`/client/projects/${id}`), `/client/projects/${id}`);
  for (const value of ['//other.example/path', '/client/old-bearer-token', '/projects/owner', '/client/projects/../x', `/client/projects/${id}?redirect=other`]) {
    assert.equal(safeClientPath(value), '/client/projects');
  }
});

test('a milestone never promotes an estimate to a confirmed date', () => {
  assert.equal(confirmedMilestoneLabel('confirmed'), 'Confirmed');
  assert.equal(confirmedMilestoneLabel('estimated'), 'Estimated');
});

test('a client grant creates a verified account once and accepts an existing account', async () => {
  const calls: unknown[] = [];
  const created = await ensureClientAccount({ async createUser(attributes) {
    calls.push(attributes); return { error: null };
  } }, 'client@example.com');
  assert.equal(created, 'created');
  assert.deepEqual(calls, [{ email: 'client@example.com', email_confirm: true }]);
  const existing = await ensureClientAccount({ async createUser() {
    return { error: { code: 'email_exists', message: 'A user with this email address has already been registered' } };
  } }, 'client@example.com');
  assert.equal(existing, 'exists');
  const failed = await ensureClientAccount({ async createUser() {
    return { error: { code: 'unexpected_failure', message: 'Database error saving new user' } };
  } }, 'client@example.com');
  assert.equal(failed, 'failed');
});
