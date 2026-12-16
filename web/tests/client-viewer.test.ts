import test from 'node:test';
import assert from 'node:assert/strict';
import { safeClientPath, stableClientPath, confirmedMilestoneLabel } from '../lib/client-viewer.ts';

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
