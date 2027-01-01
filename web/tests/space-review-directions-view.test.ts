import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  spaceReviewDirectionsView, type BriefReviewRecord
} from '../lib/space-review-directions-view.ts';

const rooms = [
  { id: '30000000-0000-4000-8000-000000000001', name: 'Kitchen', active: true },
  { id: '30000000-0000-4000-8000-000000000002', name: 'Lounge', active: true }
];

function point(text: string, label = 'seen', source = 'Photo 1') {
  return { text, label, source };
}

function payload(extra: Record<string, unknown> = {}) {
  return {
    projectId: '20000000-0000-4000-8000-000000000001',
    roomId: rooms[0].id,
    evidenceSummary: 'A narrow kitchen with a window at the far end.',
    constraints: [point('Limited wall space')],
    opportunities: [point('Tall storage on the left wall', 'assumed', 'Studio assumption')],
    missingInformation: ['Socket positions'],
    directions: [
      {
        name: 'Galley kitchen',
        briefReading: point('Keep the room as a working kitchen', 'stated in brief', 'Brief'),
        layoutMoves: [point('Move the tall units to the left wall')],
        tradeOffs: [point('Less room for a dining table', 'assumed', 'Studio assumption')],
        questions: ['Do you want a dining table in the kitchen?']
      },
      {
        name: 'Kitchen and dining',
        briefReading: point('Open the far end for a small table', 'assumed', 'Studio assumption'),
        layoutMoves: [point('Keep the sink wall and add a banquette')],
        tradeOffs: [point('Seating reduces storage run')],
        questions: ['How many people sit at the table?']
      }
    ],
    sourceInputIds: ['40000000-0000-4000-8000-000000000001'],
    ...extra
  };
}

function row(extra: Partial<BriefReviewRecord> = {}): BriefReviewRecord {
  return {
    id: '50000000-0000-4000-8000-000000000001',
    project_id: '20000000-0000-4000-8000-000000000001',
    room_id: rooms[0].id,
    status: 'draft',
    payload: payload(),
    source_input_ids: ['40000000-0000-4000-8000-000000000001'],
    model: 'deepseek-flash',
    created_at: '2027-01-01T10:00:00.000Z',
    confirmed_at: null,
    confirmed_by: null,
    ...extra
  };
}

test('brief directions view is empty with no reviews', () => {
  assert.deepEqual(spaceReviewDirectionsView([], rooms), { confirmed: null, draft: null, empty: true });
});

test('brief directions view shows the newest confirmed and a newer draft side by side', () => {
  const confirmed = row({
    id: '50000000-0000-4000-8000-000000000002', status: 'confirmed',
    created_at: '2027-01-01T10:00:00.000Z', confirmed_at: '2027-01-01T11:00:00.000Z', confirmed_by: 'owner-1'
  });
  const draft = row({
    id: '50000000-0000-4000-8000-000000000003', status: 'draft',
    created_at: '2027-01-02T10:00:00.000Z', payload: payload({ evidenceSummary: 'A newer draft reading.' })
  });
  const view = spaceReviewDirectionsView([confirmed, draft], rooms);
  assert.equal(view.empty, false);
  assert.equal(view.confirmed?.id, confirmed.id);
  assert.equal(view.draft?.id, draft.id);
  assert.equal(view.confirmed?.statusLabel, 'Confirmed review');
  assert.equal(view.confirmed?.confirmedLabel, 'Confirmed by studio owner');
  assert.equal(view.confirmed?.confirmedAt, '2027-01-01T11:00:00.000Z');
  assert.equal(view.draft?.evidenceSummary, 'A newer draft reading.');
  assert.equal(view.draft?.roomName, 'Kitchen');
  assert.equal(view.draft?.sourceCount, 1);
  assert.equal(view.draft?.directions.length, 2);
  assert.equal(view.draft?.directions[0].briefReading.label, 'stated in brief');
  assert.deepEqual(view.draft?.missingInformation, ['Socket positions']);
});

test('brief directions view keeps the confirmed review when a bad newer draft is stored', () => {
  const confirmed = row({ id: '50000000-0000-4000-8000-000000000002', status: 'confirmed', confirmed_at: '2027-01-01T11:00:00.000Z' });
  const bad = row({
    id: '50000000-0000-4000-8000-000000000003', status: 'draft', created_at: '2027-01-02T10:00:00.000Z',
    payload: { evidenceSummary: 'Broken', directions: [{ name: 'Only one' }] }
  });
  const view = spaceReviewDirectionsView([confirmed, bad], rooms);
  assert.equal(view.confirmed?.id, confirmed.id);
  assert.equal(view.draft, null);
  assert.equal(view.empty, false);
});

test('brief directions view skips unknown labels and caps long text without throwing', () => {
  const long = 'x'.repeat(900);
  const draft = row({
    payload: payload({
      evidenceSummary: long,
      constraints: [point(long), { text: 'Bad label', label: 'certain', source: 'Brief' }, null],
      directions: [
        { ...payload().directions[0], name: 'First', layoutMoves: [point(long), { text: '', label: 'seen', source: 'Brief' }] },
        payload().directions[1]
      ]
    })
  });
  const view = spaceReviewDirectionsView([draft], rooms);
  assert.equal(view.draft?.evidenceSummary.length, 600);
  assert.equal(view.draft?.constraints.length, 1);
  assert.equal(view.draft?.constraints[0].text.length, 300);
  assert.equal(view.draft?.directions[0].name, 'First');
  assert.equal(view.draft?.directions[0].layoutMoves.length, 1);
  assert.equal(view.draft?.confirmedLabel, null);
  assert.equal(spaceReviewDirectionsView([row({ payload: null })], rooms).empty, true);
  assert.equal(spaceReviewDirectionsView([row({ payload: 'text' })], rooms).empty, true);
});

test('brief directions view labels missing rooms and the general project scope', () => {
  const missingRoom = row({ room_id: '30000000-0000-4000-8000-000000000099' });
  const general = row({ id: '50000000-0000-4000-8000-000000000004', room_id: null });
  const view = spaceReviewDirectionsView([missingRoom, general], rooms);
  assert.equal(view.draft?.roomName, 'General project');
  assert.equal(spaceReviewDirectionsView([missingRoom], rooms).draft?.roomName, 'Room not found');
});

test('brief directions view ignores superseded reviews and sorts by created time', () => {
  const older = row({ id: '50000000-0000-4000-8000-000000000002', status: 'confirmed', created_at: '2027-01-01T10:00:00.000Z', confirmed_at: '2027-01-01T11:00:00.000Z' });
  const newer = row({ id: '50000000-0000-4000-8000-000000000003', status: 'confirmed', created_at: '2027-01-02T10:00:00.000Z', confirmed_at: '2027-01-02T11:00:00.000Z' });
  const superseded = row({ id: '50000000-0000-4000-8000-000000000004', status: 'superseded', created_at: '2027-01-03T10:00:00.000Z' });
  const view = spaceReviewDirectionsView([older, newer, superseded], rooms);
  assert.equal(view.confirmed?.id, newer.id);
  assert.equal(view.draft, null);
});
