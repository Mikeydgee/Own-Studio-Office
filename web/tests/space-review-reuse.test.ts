import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  boundSpaceReadings, boundSpaceReview, spaceReviewCaveat, spaceReviewSuggestion
} from '../lib/space-review-context.ts';

const point = (text: string, label = 'seen', source = 'photo 1') => ({ text, label, source });
const direction = (name: string) => ({
  name,
  briefReading: point(`A ${name} reading from the brief`, 'stated in brief', 'brief'),
  layoutMoves: [point('Move the tall unit to the left wall')],
  tradeOffs: [point('Less room for a dining table', 'assumed', 'design judgement')],
  questions: ['How many people cook at once?']
});
const payload = {
  projectId: '20000000-0000-4000-8000-000000000001',
  roomId: null,
  evidenceSummary: 'A narrow kitchen with a window at the rear.',
  constraints: [point('Limited wall space')],
  opportunities: [point('Tall storage on the left wall')],
  directions: [direction('Cook and dine'), direction('Cook and store')],
  missingInformation: ['Socket positions'],
  sourceInputIds: ['60000000-0000-4000-8000-000000000001']
};
const row = (extra: Record<string, unknown> = {}) => ({
  id: '70000000-0000-4000-8000-000000000001',
  room_id: null,
  status: 'confirmed',
  confirmed_at: '2027-01-01T10:00:00.000Z',
  payload,
  ...extra
});

test('confirmed space reviews are validated, bounded and carry the imagery caveat', () => {
  const bound = boundSpaceReview(row());
  assert.ok(bound);
  assert.equal(bound.id, row().id);
  assert.equal(bound.roomId, null);
  assert.equal(bound.caveat, spaceReviewCaveat);
  assert.match(bound.caveat, /unconfirmed imagery/);
  assert.match(bound.caveat, /never treat them as measured facts or compliance approval/);
  assert.equal(bound.directions.length, 2);
  assert.equal(bound.directions[0].briefReading.label, 'stated in brief');
  assert.deepEqual(bound.sourceInputIds, payload.sourceInputIds);
});

test('space review caps directions, points, questions and text lengths', () => {
  const many = Array.from({ length: 10 }, (_, index) => point(`Point ${index}`));
  const long = 'x'.repeat(400);
  const bound = boundSpaceReview(row({
    payload: {
      ...payload,
      evidenceSummary: 'y'.repeat(1000),
      constraints: many,
      opportunities: many,
      directions: Array.from({ length: 5 }, (_, index) => ({
        ...direction(`Direction ${index}`),
        briefReading: point(long, 'seen', 'photo 1'),
        layoutMoves: many,
        tradeOffs: many,
        questions: Array.from({ length: 10 }, (__, item) => `Question ${item}`)
      })),
      missingInformation: Array.from({ length: 10 }, (_, index) => `Missing ${index}`)
    }
  }));
  assert.ok(bound);
  assert.ok(bound.evidenceSummary.length <= 600);
  assert.equal(bound.constraints.length, 6);
  assert.equal(bound.opportunities.length, 6);
  assert.equal(bound.directions.length, 3);
  assert.equal(bound.directions[0].briefReading.text.length, 240);
  assert.equal(bound.directions[0].layoutMoves.length, 6);
  assert.equal(bound.directions[0].tradeOffs.length, 6);
  assert.equal(bound.directions[0].questions.length, 6);
  assert.equal(bound.missingInformation.length, 6);
});

test('drafts, invalid labels, missing directions and malformed rows never become prompt evidence', () => {
  assert.equal(boundSpaceReview(row({ status: 'draft' })), null);
  assert.equal(boundSpaceReview(row({ status: 'superseded' })), null);
  assert.equal(boundSpaceReview(row({ confirmed_at: null })), null);
  assert.equal(boundSpaceReview(row({ payload: { ...payload, constraints: [point('Guess', 'invented')] } })), null);
  assert.equal(boundSpaceReview(row({ payload: { ...payload, directions: [direction('Only one')] } })), null);
  assert.equal(boundSpaceReview(row({ payload: { ...payload, sourceInputIds: [] } })), null);
  assert.equal(boundSpaceReview(row({ payload: { ...payload, directions: [{ name: 'Broken' }] } })), null);
  assert.equal(boundSpaceReview(null), null);
  assert.equal(boundSpaceReview({ ...row(), payload: '{not json' }), null);
  const fromText = boundSpaceReview({ ...row(), payload: JSON.stringify(payload) });
  assert.ok(fromText);
});

test('ready space readings are bounded and keep observed items separate from unclear items', () => {
  const reading = {
    kind: 'room-photo',
    summary: 'Kitchen corner.',
    roomType: 'Kitchen',
    probableUse: 'Cooking',
    observed: [
      { text: 'Window', status: 'seen' },
      { text: 'Floor finish', status: 'unclear' },
      { text: 'Radiator', status: 'seen' },
      { text: 'Socket', status: 'not-visible' }
    ],
    services: [], materials: [], constraints: [], opportunities: [],
    unclear: ['Room height']
  };
  const inputRow = (index: number, extra: Record<string, unknown> = {}) => ({
    id: `60000000-0000-4000-8000-00000000000${index}`,
    kind: 'room-photo',
    name: `Photo ${index}`,
    room_id: null,
    reading,
    ...extra
  });
  const rows = Array.from({ length: 8 }, (_, index) => inputRow(index));
  const bound = boundSpaceReadings(rows);
  assert.equal(bound.length, 6);
  assert.deepEqual(bound[0].observed, ['Window', 'Radiator']);
  assert.deepEqual(bound[0].unclear, ['Floor finish', 'Socket', 'Room height']);

  const manySeen = {
    ...reading,
    observed: Array.from({ length: 20 }, (_, index) => ({ text: `Item ${index}`, status: 'seen' }))
  };
  const capped = boundSpaceReadings([inputRow(1, { reading: manySeen })]);
  assert.equal(capped[0].observed.length, 8);

  const plan = {
    ...reading,
    kind: 'plan',
    plan: {
      measured: 'unmeasured',
      rooms: [{ text: 'Kitchen', status: 'seen' }],
      walls: [], openings: [], stairs: [],
      dimensions: [{ text: 'not shown', source: 'plan', status: 'unclear' }],
      scale: null, northArrow: false, labels: []
    }
  };
  const planBound = boundSpaceReadings([inputRow(1, { kind: 'plan', reading: plan })]);
  assert.ok(planBound[0].observed.includes('Kitchen'));
  assert.ok(planBound[0].unclear.includes('not shown'));

  const invalid = boundSpaceReadings([
    null, { id: 'bad' }, inputRow(2, { reading: null }),
    inputRow(3, { kind: 'plan' }), inputRow(4, { room_id: 42 }),
    inputRow(5)
  ]);
  assert.equal(invalid.length, 1);
  assert.equal(boundSpaceReadings(null).length, 0);
});

test('a space review suggestion appears only when readings exist without a confirmed review', () => {
  assert.deepEqual(spaceReviewSuggestion(true, false), {
    label: 'Build a space review', prompt: 'Build a space review from the photos and plans on this project.'
  });
  assert.equal(spaceReviewSuggestion(true, true), null);
  assert.equal(spaceReviewSuggestion(false, false), null);
  assert.equal(spaceReviewSuggestion(false, true), null);
});

test('work evidence, worker prompt and Robin chat consume the confirmed review and readings', async () => {
  const evidence = await readFile(new URL('../lib/studio-work-evidence-server.ts', import.meta.url), 'utf8');
  assert.match(evidence, /studio_space_reviews/);
  assert.match(evidence, /eq\('status', 'confirmed'\)/);
  assert.match(evidence, /spaceReview: boundSpaceReview/);
  assert.match(evidence, /spaceReadings: boundSpaceReadings/);
  assert.match(evidence, /spaceInputsReady/);
  const worker = await readFile(new URL('../lib/worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /workEvidence\.spaceReview is supplied/);
  assert.match(worker, /spaceReadings are unconfirmed imagery readings/);
  assert.match(worker, /never treat either as compliance approval/);
  const chat = await readFile(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8');
  assert.match(chat, /spaceReviewSuggestion/);
  assert.match(chat, /spaceInputsReady/);
  assert.match(chat, /workEvidence\.spaceReview is present/);
  assert.match(chat, /spaceReadings are unconfirmed imagery readings/);
});
