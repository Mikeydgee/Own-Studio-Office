import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDraft } from '../lib/draft.ts';

const evidence = [
  { id: 'height', revision: 2, roomId: 'kitchen', metric: 'ceiling-height', valueMm: 2400 },
  { id: 'width', revision: 3, roomId: 'kitchen', metric: 'clear-width', valueMm: 3075 }
];
const ref = {
  ...evidence[0], section: 'draft', quote: 'The measured ceiling height is 2.4 m.'
};
const output = (draft: string, measurementReferences: unknown = undefined) => JSON.stringify({
  summary: 'A workable starting point', nextAction: 'Review the source', missing: [], draft,
  ...(measurementReferences === undefined ? {} : { measurementReferences })
});

test('bind only measurements used in an exact output quote with matching canonical value and context', () => {
  const result = parseDraft(output(ref.quote, [ref]), { measurementEvidence: evidence });
  assert.equal(result?.draft, ref.quote);
  assert.deepEqual(result?.measurementReferences?.map(({ id, revision }) => ({ id, revision })), [{ id: 'height', revision: 2 }]);
  const widthResult = parseDraft(output('The clear width is 3075 mm.', [
    { ...evidence[1], section: 'draft', quote: 'The clear width is 3075 mm.' }
  ]), { measurementEvidence: evidence });
  assert.deepEqual(widthResult?.measurementReferences?.map(({ id }) => id), ['width']);
  assert.equal(parseDraft(output('We can meet Thursday.', []), { measurementEvidence: evidence })?.draft, 'We can meet Thursday.');
});

test('hold unsupported client dimensions and fabricated or misplaced source references', () => {
  for (const refs of [[], [{ ...ref, revision: 1 }], [{ ...ref, roomId: 'bedroom' }], [{ ...ref, valueMm: 2401 }],
    [{ ...ref, id: 'invented' }], [{ ...ref, metric: 'clear-width' }], [{ ...ref, quote: 'A different sentence' }]]) {
    const result = parseDraft(output(ref.quote, refs), { measurementEvidence: evidence });
    assert.equal(result?.draft, '');
    assert.equal(result?.heldForVerification, true);
    assert.equal(result?.missing.length, 1);
    assert.deepEqual(result?.measurementReferences ?? [], []);
  }
  assert.equal(parseDraft(output(`${ref.quote} The bulkhead is 2.1 m.`, [ref]), { measurementEvidence: evidence })?.draft, '');
  assert.equal(parseDraft(output('The ceiling height has already been verified.'), { measurementEvidence: evidence })?.draft, '');
  const repeatedValue = 'The ceiling is 2.4 m and the bulkhead clearance is 2.4 m.';
  assert.equal(parseDraft(output(repeatedValue, [{ ...ref, quote: repeatedValue }]), { measurementEvidence: evidence })?.draft, '');
});

test('a clearly provisional internal concept survives but cannot be silently delivered or closed', () => {
  const draft = 'Use a provisional ceiling height of 2.4 m for the concept only.';
  const result = parseDraft(output(draft), { internal: true, measurementEvidence: [] });
  assert.equal(result?.draft, draft);
  assert.equal(result?.heldForVerification, true);
  assert.equal(result?.missing.length, 1);
  assert.equal(parseDraft(output('The measured ceiling height is 2.4 m.'), {
    internal: true, measurementEvidence: []
  })?.draft, '');
});

test('an explicitly dimension-dependent issue cannot issue a generic confirmation without a cited value', () => {
  const options = { requireIssueEvidence: true, measurementEvidence: evidence };
  assert.equal(parseDraft(output('The construction drawings are ready.'), options)?.heldForVerification, true);
  assert.equal(parseDraft(output(ref.quote, [ref]), options)?.draft, ref.quote);
});
