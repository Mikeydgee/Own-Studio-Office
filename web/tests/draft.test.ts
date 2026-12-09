import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDraft } from '../lib/draft.ts';

test('draft parsing handles fenced output and rejects malformed sections for plain-text review', () => {
  const draft = { summary: 'One room.', nextAction: 'Check the floor plan.', missing: ['Ceiling height'], draft: '' };
  assert.deepEqual(parseDraft(`\`\`\`json\n${JSON.stringify(draft)}\n\`\`\``), draft);
  assert.equal(parseDraft('Check the floor plan.'), null);
  assert.equal(parseDraft(JSON.stringify({ ...draft, missing: [{}] })), null);
});
