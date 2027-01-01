import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spaceReviewView, type SpaceReviewInput } from '../lib/space-review-view.ts';

const project = '20000000-0000-4000-8000-000000000001';
const kitchen = '30000000-0000-4000-8000-000000000001';
const rooms = [
  { id: kitchen, name: 'Kitchen', active: true },
  { id: '30000000-0000-4000-8000-000000000002', name: 'Snug', active: true }
];

function input(overrides: Partial<SpaceReviewInput> = {}): SpaceReviewInput {
  return {
    id: '40000000-0000-4000-8000-000000000001', project_id: project, room_id: kitchen, kind: 'room-photo',
    name: 'kitchen-corner.jpg', media_type: 'image/jpeg', bytes: 180000, status: 'uploaded', reading: null,
    reading_error: null, created_at: '2027-01-01T10:00:00.000Z', ...overrides
  };
}

const reading = {
  kind: 'room-photo',
  summary: 'Warm kitchen with a wide window and limited wall space.',
  roomType: 'Kitchen',
  probableUse: 'Family cooking and informal dining',
  observed: [{ text: 'Wide window on the far wall', status: 'seen' }],
  services: [{ text: 'Radiator below the window', status: 'seen' }],
  materials: [{ text: 'Painted timber cabinets', status: 'seen' }],
  constraints: [{ text: 'Limited wall space beside the door', status: 'seen' }],
  opportunities: [{ text: 'Add a slim breakfast shelf', status: 'seen' }],
  unclear: ['Ceiling height cannot be judged from this angle']
};

test('the view counts uploaded, failed and ready readings and labels each file', () => {
  const view = spaceReviewView([
    input({ id: '40000000-0000-4000-8000-000000000001' }),
    input({ id: '40000000-0000-4000-8000-000000000002', status: 'failed', reading_error: 'Provider timed out' }),
    input({ id: '40000000-0000-4000-8000-000000000003', status: 'ready', reading, room_id: null })
  ], rooms);
  assert.equal(view.empty, false);
  assert.equal(view.hasFailed, true);
  assert.deepEqual(view.counts, { total: 3, uploaded: 1, reading: 0, ready: 1, failed: 1 });
  assert.deepEqual(view.inputs.map((row) => [row.kindLabel, row.statusLabel, row.roomName]), [
    ['Room photo', 'Waiting for reading', 'Kitchen'],
    ['Room photo', 'Reading failed', 'Kitchen'],
    ['Room photo', 'Reading ready', 'General project']
  ]);
});

test('a failed reading hides stale content and shows the safe error', () => {
  const view = spaceReviewView([
    input({ status: 'failed', reading, reading_error: 'The provider refused the image request.' })
  ], rooms);
  const row = view.inputs[0];
  assert.equal(row.error, 'The provider refused the image request.');
  assert.equal(row.summary, null);
  assert.equal(row.observed.length, 0);
  assert.equal(row.unclear.length, 0);
});

test('a complete reading shows its summary, observed list and unclear list', () => {
  const view = spaceReviewView([input({ status: 'ready', reading })], rooms);
  const row = view.inputs[0];
  assert.equal(row.summary, 'Warm kitchen with a wide window and limited wall space.');
  assert.equal(row.roomType, 'Kitchen');
  assert.equal(row.probableUse, 'Family cooking and informal dining');
  assert.ok(row.observed.includes('Wide window on the far wall'));
  assert.ok(row.observed.includes('Radiator below the window'));
  assert.deepEqual(row.unclear, ['Ceiling height cannot be judged from this angle']);
  assert.equal(row.planMeasuredLabel, null);
  assert.equal(row.previewHref, '/api/space-inputs/40000000-0000-4000-8000-000000000001');
});

test('plan classifications use plain labels and missing rooms are explicit', () => {
  const plan = {
    kind: 'plan',
    summary: 'Hand sketch with dimensions written by the client.',
    roomType: 'Kitchen',
    probableUse: 'Unclear',
    observed: [{ text: 'Door to hall', status: 'seen' }],
    services: [],
    materials: [],
    constraints: [],
    opportunities: [],
    unclear: ['No scale bar'],
    plan: {
      measured: 'unmeasured',
      rooms: [{ text: 'Kitchen', status: 'seen' }],
      walls: [],
      openings: [],
      stairs: [],
      dimensions: [{ text: '3000 mm', source: 'handwritten', status: 'seen' }],
      scale: null,
      northArrow: false,
      labels: []
    }
  };
  const missingRoom = '30000000-0000-4000-8000-000000000099';
  const view = spaceReviewView([
    input({ kind: 'plan', name: 'plan.jpg', media_type: 'image/jpeg', status: 'ready', reading: plan, room_id: missingRoom })
  ], rooms);
  const row = view.inputs[0];
  assert.equal(row.kindLabel, 'Floor plan');
  assert.equal(row.roomName, 'Room not found');
  assert.equal(row.planMeasured, 'unmeasured');
  assert.equal(row.planMeasuredLabel, 'Unmeasured plan or sketch');
});

test('a ready row with malformed reading data is treated as an empty reading', () => {
  const view = spaceReviewView([input({ status: 'ready', reading: { kind: 'plan', summary: 42 } })], rooms);
  const row = view.inputs[0];
  assert.equal(row.summary, null);
  assert.equal(row.observed.length, 0);
});

test('an empty project has an empty view', () => {
  const view = spaceReviewView([], rooms);
  assert.equal(view.empty, true);
  assert.equal(view.hasFailed, false);
  assert.deepEqual(view.counts, { total: 0, uploaded: 0, reading: 0, ready: 0, failed: 0 });
});
