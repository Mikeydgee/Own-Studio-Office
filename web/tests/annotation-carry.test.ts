import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carryCounts, matchAnnotations, textSimilarity, type CarryMark } from '../lib/annotation-carry.ts';

const oldMarks: CarryMark[] = [
  { id: 'old-1', x: 200, y: 300, kind: 'issue', text: 'Kitchen socket position clashes with tap', status: 'open' },
  { id: 'old-2', x: 700, y: 500, kind: 'question', text: 'Confirm tall unit depth beside fridge', status: 'open' },
  { id: 'old-3', x: 120, y: 140, kind: 'note', text: 'Check tile setting out from window', status: 'resolved' },
  { id: 'old-4', x: 400, y: 400, kind: 'issue', text: 'Hall radiator not shown on plan', status: 'open' },
  { id: 'old-5', x: 820, y: 820, kind: 'check', text: 'Bathroom extract duct route unclear', status: 'open' }
];
const newMarks: CarryMark[] = [
  { id: 'new-1', x: 215, y: 310, kind: 'issue', text: 'Kitchen socket position clashes with tap on plan', status: 'open' },
  { id: 'new-2', x: 690, y: 510, kind: 'question', text: 'Confirm tall unit depth next to fridge', status: 'open' },
  { id: 'new-3', x: 130, y: 150, kind: 'note', text: 'Check tile setting out from window', status: 'open' },
  { id: 'new-4', x: 410, y: 395, kind: 'check', text: 'Hall radiator not shown on plan', status: 'open' },
  { id: 'new-5', x: 200, y: 300, kind: 'issue', text: 'Completely different note about lighting circuit', status: 'open' }
];

test('similar notes score high, unrelated notes score low and empty text is zero', () => {
  assert.equal(textSimilarity('Kitchen socket position clashes with tap', 'Kitchen socket position clashes with tap'), 1);
  assert.ok(textSimilarity('Kitchen socket position clashes with tap', 'Kitchen socket position clashes with tap on plan') > 0.7);
  assert.ok(textSimilarity('Kitchen socket position clashes with tap', 'Completely different note about lighting') < 0.2);
  assert.equal(textSimilarity('', 'anything'), 0);
  assert.equal(textSimilarity(null as unknown as string, 'x'), 0);
});

test('open marks with same kind, nearby position and similar text are matched', () => {
  const result = matchAnnotations(oldMarks, newMarks);
  assert.deepEqual(result.skippedResolved, ['old-3']);
  assert.deepEqual(result.matches.map((match) => [match.oldId, match.newId]), [['old-1', 'new-1'], ['old-2', 'new-2']]);
  assert.ok(result.matches.every((match) => match.score > 0.55 && match.score <= 1));
  // old-4 has wrong kind at the nearby new mark, and old-5 has no close match.
  assert.deepEqual(result.stale, ['old-4', 'old-5']);
  assert.equal(result.matches.some((match) => match.newId === 'new-4'), false);
  assert.equal(result.matches.some((match) => match.newId === 'new-5'), false);
});

test('resolved old marks are never copied and already carried old marks are skipped', () => {
  const result = matchAnnotations(oldMarks, newMarks, { alreadyCarriedOldIds: ['old-1', 'old-3'] });
  assert.deepEqual(result.skippedResolved, ['old-3']);
  assert.deepEqual(result.matches.map((match) => match.oldId), ['old-2']);
  assert.equal(result.stale.includes('old-1'), false);
  assert.equal(result.matches.some((match) => match.newId === 'new-3'), false);
});

test('room label mismatch, distance and similarity thresholds reject weak matches', () => {
  const kitchen: CarryMark[] = [{ id: 'k1', x: 100, y: 100, kind: 'issue', text: 'Kitchen window opening needs checking', status: 'open' }];
  const hall: CarryMark[] = [{ id: 'h1', x: 105, y: 105, kind: 'issue', text: 'Hall window opening needs checking', status: 'open' }];
  const mismatch = matchAnnotations(kitchen, hall, { roomLabels: ['Kitchen', 'Hall'] });
  assert.deepEqual(mismatch.matches, []);
  assert.deepEqual(mismatch.stale, ['k1']);

  const sameRoom = matchAnnotations(kitchen, hall.map((mark) => ({ ...mark, text: 'Kitchen window opening needs checking now' })), { roomLabels: ['Kitchen', 'Hall'] });
  assert.equal(sameRoom.matches.length, 1);

  const far = matchAnnotations(kitchen, [{ ...kitchen[0], id: 'far', x: 900, y: 900 }]);
  assert.deepEqual(far.matches, []);
  assert.deepEqual(far.stale, ['k1']);

  const weak = matchAnnotations(kitchen, [{ ...kitchen[0], id: 'weak', text: 'Kitchen lighting layout needs checking' }], { minSimilarity: 0.95 });
  assert.deepEqual(weak.matches, []);
});

test('matching is deterministic and one new mark is copied only once', () => {
  const old: CarryMark[] = [
    { id: 'b', x: 100, y: 100, kind: 'issue', text: 'Kitchen socket position clashes with tap', status: 'open' },
    { id: 'a', x: 102, y: 101, kind: 'issue', text: 'Kitchen socket position clashes with tap', status: 'open' }
  ];
  const fresh: CarryMark[] = [
    { id: 'n2', x: 106, y: 104, kind: 'issue', text: 'Kitchen socket position clashes with tap', status: 'open' },
    { id: 'n1', x: 230, y: 220, kind: 'issue', text: 'Kitchen socket position clashes with tap now', status: 'open' }
  ];
  const first = matchAnnotations(old, fresh);
  const second = matchAnnotations(old, fresh);
  assert.deepEqual(first, second);
  assert.equal(first.matches.length, 2);
  assert.equal(new Set(first.matches.map((match) => match.newId)).size, 2);
  assert.equal(new Set(first.matches.map((match) => match.oldId)).size, 2);
});

test('malformed marks are ignored and counts report carried, stale and originals', () => {
  const result = matchAnnotations(
    [null, { id: '', x: 1, y: 1, kind: 'note', text: 'x', status: 'open' }, { id: 'bad', x: 2000, y: 1, kind: 'note', text: 'x', status: 'open' }] as unknown as CarryMark[],
    null as unknown as CarryMark[]
  );
  assert.deepEqual(result, { matches: [], stale: [], skippedResolved: [] });

  const counts = carryCounts(
    [
      { id: 'a', status: 'open' },
      { id: 'b', status: 'open', carry_state: 'carried', carried_from_annotation_id: 'a' },
      { id: 'c', status: 'resolved' },
      { id: 'd', status: 'open', carried_from_annotation_id: 'old' }
    ],
    [
      { old_annotation_id: 'x', state: 'stale' },
      { old_annotation_id: 'y', state: 'stale' },
      { old_annotation_id: 'a', state: 'carried', new_annotation_id: 'b' }
    ]
  );
  assert.deepEqual(counts, { carried: 2, stale: 2, openOriginal: 1, resolved: 1 });

  assert.deepEqual(carryCounts(null as unknown as [], undefined as unknown as []), { carried: 0, stale: 0, openOriginal: 0, resolved: 0 });
});
