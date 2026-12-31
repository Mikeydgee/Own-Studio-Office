import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taskReviewDecision } from '../lib/task-review-decision.ts';

const ready = {
  status: 'review' as const,
  draft_sections: { summary: 'The revised plan is ready', nextAction: 'Check the changes with Alex.', draft: 'Hello', missing: [] }
};

test('a question or unresolved assumption prevents a send action even with draft words present', () => {
  assert.equal(taskReviewDecision(ready, undefined, true, false).kind, 'blocked-question');
  const blocked = { ...ready, draft_sections: { ...ready.draft_sections, heldForVerification: true as const, missing: ['Ceiling height'] } };
  const result = taskReviewDecision(blocked, undefined, false, false);
  assert.equal(result.kind, 'verify');
  assert.equal(result.canApprove, false);
  assert.equal(result.detail.includes('Ceiling height'), true);
});

test('client reply, internal work and integration delivery are distinct decisions', () => {
  assert.equal(taskReviewDecision(ready, undefined, false, false).canApprove, true);
  assert.equal(taskReviewDecision(ready, undefined, false, true).kind, 'internal');
  const queued = taskReviewDecision(ready, { status: 'queued' }, false, false);
  assert.equal(queued.canApprove, false);
  assert.match(queued.detail, /not confirmed as sent/i);
  const accepted = taskReviewDecision(ready, { status: 'sent' }, false, false);
  assert.match(accepted.detail, /delivery not confirmed/i);
  const bounced = taskReviewDecision(ready, { status: 'sent', delivery_status: 'bounced' }, false, false);
  assert.equal(bounced.kind, 'delivery-attention');
});

test('a draft under old task criteria is not offered for approval even on a refreshed review', () => {
  const held = { ...ready, context_criteria_needs_redraft: true };
  const next = taskReviewDecision(held, undefined, false, false);
  assert.equal(next.kind, 'criteria');
  assert.equal(next.canApprove, false);
  assert.equal(next.href, '#task-evidence');
});
