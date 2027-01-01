import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareRevisions, revisionCategoryLabels, revisionChoiceLabel, spaceReadingSnapshot, type RevisionSnapshot } from '../lib/revision-compare.ts';

const base: RevisionSnapshot = {
  id: '10000000-0000-4000-8000-000000000001',
  label: 'A-101 Rev A',
  kind: 'drawing',
  revision: 'A',
  rooms: ['Kitchen', 'Living room'],
  dimensions: [
    { key: 'kitchen|room-length', label: 'Room length', valueMm: 4200, room: 'Kitchen' },
    { key: 'kitchen|ceiling-height', label: 'Ceiling height', valueMm: 2400, room: 'Kitchen' }
  ],
  openings: [
    { key: 'kitchen|window', label: 'Window', widthMm: 1200, heightMm: 1200, location: 'Kitchen' },
    { key: 'kitchen|door', label: 'Door', widthMm: 800, heightMm: 2100, location: 'Kitchen' }
  ],
  drawingLabels: ['A-101', 'Kitchen plan']
};

const next: RevisionSnapshot = {
  ...base,
  id: '10000000-0000-4000-8000-000000000002',
  label: 'A-101 Rev B',
  revision: 'B',
  rooms: ['Kitchen', 'Dining room'],
  dimensions: [
    { key: 'kitchen|room-length', label: 'Room length', valueMm: 4500, room: 'Kitchen' },
    { key: 'kitchen|ceiling-height', label: 'Ceiling height', valueMm: 2400, room: 'Kitchen' },
    { key: 'dining|room-length', label: 'Room length', valueMm: 3600, room: 'Dining room' }
  ],
  openings: [
    { key: 'kitchen|window', label: 'Window', widthMm: 1500, heightMm: 1200, location: 'Kitchen' },
    { key: 'kitchen|door', label: 'Door', widthMm: 800, heightMm: 2100, location: 'Kitchen' },
    { key: 'kitchen|rooflight', label: 'Rooflight', widthMm: 900, heightMm: 900, location: 'Kitchen' }
  ],
  drawingLabels: ['A-101', 'Kitchen and dining plan']
};

test('added, removed and changed rows are reported for every category', () => {
  const result = compareRevisions(base, next);
  assert.equal(result.status, 'different');
  assert.equal(result.identical, false);
  assert.deepEqual(result.from, { id: base.id, label: base.label });
  assert.deepEqual(result.to, { id: next.id, label: next.label });
  assert.deepEqual(result.missing, []);

  assert.deepEqual(result.categories.rooms.added.map((row) => row.after), ['Dining room']);
  assert.deepEqual(result.categories.rooms.removed.map((row) => row.before), ['Living room']);
  assert.deepEqual(result.categories.rooms.changed, []);

  assert.equal(result.categories.dimensions.changed.length, 1);
  assert.equal(result.categories.dimensions.changed[0].before, '4200 mm');
  assert.equal(result.categories.dimensions.changed[0].after, '4500 mm');
  assert.equal(result.categories.dimensions.added.length, 1);
  assert.match(result.categories.dimensions.added[0].label, /Dining room/);

  assert.equal(result.categories.openings.changed.length, 1);
  assert.match(result.categories.openings.changed[0].before ?? '', /1200 mm/);
  assert.match(result.categories.openings.changed[0].after ?? '', /1500 mm/);
  assert.equal(result.categories.openings.added.length, 1);

  assert.deepEqual(result.categories.drawingLabels.removed.map((row) => row.before), ['Kitchen plan']);
  assert.deepEqual(result.categories.drawingLabels.added.map((row) => row.after), ['Kitchen and dining plan']);
  assert.equal(result.categories.drawingLabels.changed.length, 0);

  assert.deepEqual(result.counts, { added: 4, removed: 2, changed: 2 });
  assert.match(result.summary, /4 added, 2 removed and 2 changed/);
});

test('identical revisions and identical empty snapshots are explicit', () => {
  const same = compareRevisions(base, { ...base, id: 'other-id', label: 'Same content' });
  assert.equal(same.status, 'identical');
  assert.equal(same.identical, true);
  assert.equal(same.counts.added + same.counts.removed + same.counts.changed, 0);
  assert.match(same.summary, /No differences found/);

  const spaces = compareRevisions(base, { ...base }, 'space-readings');
  assert.equal(spaces.status, 'identical');
  assert.equal(spaces.mode, 'space-readings');

  const empty = { id: 'empty', label: 'Empty snapshot', kind: 'drawing' as const, rooms: [], dimensions: [], openings: [], drawingLabels: [] };
  const emptySame = compareRevisions(empty, { ...empty, id: 'empty-2' });
  assert.equal(emptySame.status, 'identical');
  assert.equal(emptySame.counts.added, 0);
});

test('missing revisions name the missing side and empty mode is distinct', () => {
  const noFrom = compareRevisions(null, next);
  assert.equal(noFrom.status, 'missing');
  assert.deepEqual(noFrom.missing, ['from revision']);
  assert.match(noFrom.summary, /from revision is missing/);
  assert.equal(noFrom.from, null);
  assert.equal(noFrom.identical, false);

  const noTo = compareRevisions(base, undefined);
  assert.deepEqual(noTo.missing, ['to revision']);

  const both = compareRevisions(null, null, 'space-readings');
  assert.equal(both.status, 'missing');
  assert.deepEqual(both.missing, ['from revision', 'to revision']);

  const empty = compareRevisions(undefined, undefined, 'none');
  assert.equal(empty.status, 'empty');
  assert.equal(empty.mode, 'none');
  assert.match(empty.summary, /No revisions are available/);
  assert.deepEqual(empty.categories.rooms, { added: [], removed: [], changed: [] });
});

test('malformed snapshot fields are ignored without throwing and rows are capped', () => {
  const hostile: RevisionSnapshot = {
    id: ' hostile ',
    label: 'Bad ' + String.fromCharCode(0) + ' snapshot',
    kind: 'space-reading',
    rooms: ['Kitchen', '', null, 42] as unknown as string[],
    dimensions: [
      { key: '', label: 'Bad', valueMm: Number.NaN },
      { key: 'ok', label: 'Length', valueMm: 3000, room: 'Kitchen' },
      null
    ] as unknown as RevisionSnapshot['dimensions'],
    openings: [{ key: 'bad', label: '' }, { key: 'w', label: 'Window', widthMm: 900 }] as unknown as RevisionSnapshot['openings'],
    drawingLabels: ['Only label', 92] as unknown as string[]
  };
  const result = compareRevisions(hostile, null);
  assert.equal(result.from?.id, 'hostile');
  assert.equal(result.from?.label.includes(String.fromCharCode(0)), false);
  assert.equal(result.status, 'missing');

  const many: RevisionSnapshot = { ...base, rooms: Array.from({ length: 260 }, (_, index) => `Room ${index}`) };
  const capped = compareRevisions({ ...many, rooms: [] }, many);
  assert.equal(capped.categories.rooms.added.length, 200);
  assert.equal(capped.counts.added, 200);
});

test('category labels and choice labels stay stable', () => {
  assert.deepEqual(Object.keys(revisionCategoryLabels), ['rooms', 'dimensions', 'openings', 'drawingLabels']);
  assert.equal(revisionChoiceLabel({ label: 'A-101', revision: 'B' }), 'A-101 · Rev B');
  assert.equal(revisionChoiceLabel({ label: 'A-101 Rev B', revision: 'B' }), 'A-101 Rev B');
  assert.equal(revisionChoiceLabel(null), 'Revision');
});

test('a space reading becomes a cautious snapshot with rooms, dimensions, openings and labels', () => {
  const snapshot = spaceReadingSnapshot({
    id: '20000000-0000-4000-8000-000000000001',
    label: 'Plan reading 1',
    roomNames: ['Kitchen', 'Hall'],
    reading: {
      summary: 'Kitchen plan shows a window and a door opening.',
      rooms: [{ name: 'Kitchen', notes: ['Wall length about 4.2 m', 'Window 1200 mm wide and 1100 mm high'] }, { room: 'Hall' }],
      drawingRef: 'A-101',
      drawing_ref: 'Rev B',
      constraints: [{ text: 'Kitchen ceiling height 2400 mm is seen in the photo' }]
    }
  });
  assert.equal(snapshot.kind, 'space-reading');
  assert.deepEqual(snapshot.rooms.sort(), ['Hall', 'Kitchen']);
  assert.ok(snapshot.dimensions.some((row) => row.valueMm === 4200));
  assert.ok(snapshot.dimensions.some((row) => row.valueMm === 2400));
  assert.ok(snapshot.openings.some((row) => /window/i.test(row.label)));
  assert.deepEqual(snapshot.drawingLabels, ['A-101', 'Rev B']);

  const empty = spaceReadingSnapshot({ id: 'x', label: 'x', reading: null });
  assert.deepEqual(empty.rooms, []);
  assert.deepEqual(empty.dimensions, []);
  assert.deepEqual(empty.openings, []);
});
