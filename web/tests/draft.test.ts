import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDraft, workerFinalStatus } from '../lib/draft.ts';

test('a worker step closes by itself only when nothing is left for the owner', () => {
  const solved = { summary: 'Done', nextAction: 'Close', missing: [], draft: '' };
  const base = { project: false, internal: false, internalDelivered: false, handoffRequested: false, handoffQueued: false, handoffFailed: false, sections: solved };
  assert.equal(workerFinalStatus(base), 'done');
  assert.equal(workerFinalStatus({ ...base, sections: { ...solved, draft: 'Dear Sue' } }), 'review');
  assert.equal(workerFinalStatus({ ...base, sections: { ...solved, missing: ['Ceiling height'] } }), 'review');
  assert.equal(workerFinalStatus({ ...base, sections: null }), 'review');
  assert.equal(workerFinalStatus({ ...base, project: true }), 'review');
  assert.equal(workerFinalStatus({ ...base, handoffRequested: true, handoffQueued: true }), 'done');
  assert.equal(workerFinalStatus({ ...base, handoffRequested: true }), 'review');
  assert.equal(workerFinalStatus({ ...base, handoffRequested: true, handoffFailed: true }), 'review');
  assert.equal(workerFinalStatus({ ...base, internal: true, internalDelivered: true, sections: { ...solved, draft: 'Note' } }), 'done');
  assert.equal(workerFinalStatus({ ...base, internal: true, internalDelivered: false, sections: { ...solved, draft: 'Note' } }), 'review');
});

test('draft parsing handles fenced output and rejects malformed sections for plain-text review', () => {
  const draft = { summary: 'One room.', nextAction: 'Check the floor plan.', missing: ['Ceiling height'], draft: '' };
  assert.deepEqual(parseDraft(`\`\`\`json\n${JSON.stringify(draft)}\n\`\`\``), draft);
  assert.equal(parseDraft('Check the floor plan.'), null);
  assert.equal(parseDraft(JSON.stringify({ ...draft, missing: [{}] })), null);
});

test('provisional assumptions stay structured, keep the task open, and cannot supply an outgoing draft', () => {
  const parsed = parseDraft(JSON.stringify({
    summary: 'Compared lighting layouts.', nextAction: 'Verify the height and revisit the lighting layout.',
    missing: [], draft: 'The measured ceiling height is 2.4 m.',
    assumptions: [{ statement: '2.4 m ceiling for concept sketches only', verify: 'Measure finished floor to underside of beam', affects: 'Pendant drop and joinery' }]
  }));
  assert.equal(parsed?.draft, '');
  assert.equal(parsed?.assumptions?.[0].affects, 'Pendant drop and joinery');
  assert.equal(workerFinalStatus({ project: false, internal: false, internalDelivered: false,
    handoffRequested: false, handoffQueued: false, handoffFailed: false, sections: parsed }), 'review');
  assert.equal(parseDraft(JSON.stringify({
    summary: 'Test', nextAction: 'Confirm access', missing: [], draft: 'Send this',
    assumptions: [{ statement: 'Missing verification and effect' }]
  })), null);
});

test('true blockers also hold the suggested email, but not a clearly internal note', () => {
  const result = JSON.stringify({ summary: 'Drafted options', nextAction: 'Confirm the dimension',
    missing: ['Measured height before ordering'], draft: 'Have the owner measure this' });
  assert.equal(parseDraft(result)?.draft, '');
  assert.equal(parseDraft(result, { internal: true })?.draft, 'Have the owner measure this');
});

test('known estimate documents and confirmed dates are ordinary email copy', () => {
  const base = { summary: 'Verified', nextAction: 'Review', missing: [], assumptions: [] };
  for (const draft of ['Please find your approved estimate attached.', 'I am writing to confirm your installation window.']) {
    const sections = parseDraft(JSON.stringify({ ...base, draft }));
    assert.equal(sections?.draft, draft);
    assert.equal(sections?.heldForVerification, undefined);
  }
});

test('a numeric design claim pending a measured survey stays on hold', () => {
  const sections = parseDraft(JSON.stringify({
    summary: 'Concept', nextAction: 'Measure the ceiling', missing: [], assumptions: [],
    draft: 'We are using 2.4 m as a guide, pending a measured survey.'
  }));
  assert.equal(sections?.draft, '');
  assert.equal(sections?.heldForVerification, true);
});
