import assert from 'node:assert/strict';
import { test } from 'node:test';

const room = '67d54e7d-e893-412f-9aad-d194a48b2fe5', other = '08d94460-c032-4ab3-99a3-3a5b2df37c4e';
const now = (id: string, room_id: string, measurement_key: string) =>
  ({ id, room_id, measurement_key, value_mm: 2400, revision: 2, source_drawing_id: 'sheet-A',
    source_drawing_revision: 'B', source_note: 'Measured on the plan', verified_at: '2026-12-15T12:00:00Z' });

test('evidence selection is specific to the room and requirement, with exact matching drawing provenance', async () => {
  const { selectMeasuredEvidence } = await import('../lib/studio-work-evidence.ts');
  const selected = selectMeasuredEvidence({
    records: [now('other',other,'ceiling-height'), now('width',room,'clear-width'), now('height',room,'ceiling-height'),
      { ...now('stale',room,'ceiling-height'), source_drawing_revision: 'A' }],
    drawings: [{ id:'sheet-A', drawing_ref:'Survey 1', revision:'B', voided_at:null }],
    rooms: [{id:room, name:'Kitchen', active:true}], selectedRoom:room,
    task: 'Check the ceiling height for pendant lighting'
  });
  assert.deepEqual(selected.map((x) => [x.id, x.revision, x.room, x.source.revision]), [['height',2,'Kitchen','B']]);
});

test('a pictured or missing measurement is not inferred from a similar room', async () => {
  const { selectMeasuredEvidence } = await import('../lib/studio-work-evidence.ts');
  assert.deepEqual(selectMeasuredEvidence({
    records: [now('other',other,'ceiling-height')], drawings:[{id:'sheet-A',drawing_ref:'Survey 1',revision:'B',voided_at:'2026-12-16'}],
    rooms:[{id:other,name:'Kitchen',active:true}], selectedRoom:other, task:'Review all measurements'
  }), []);
});
