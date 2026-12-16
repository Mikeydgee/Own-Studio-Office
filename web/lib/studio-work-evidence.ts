export const measurementLabels = {
  'ceiling-height': 'Finished floor to ceiling',
  'clear-height': 'Minimum clear height',
  'clear-width': 'Clear room width',
  'room-length': 'Room length'
} as const;
export type MeasurementKey = keyof typeof measurementLabels;
export interface MeasurementRow {
  id: string; room_id: string; measurement_key: string; value_mm: number; revision: number;
  source_drawing_id: string; source_drawing_revision: string; source_note: string; verified_at: string;
}
export interface DrawingEvidence { id: string; drawing_ref: string; revision: string; voided_at: string | null }
export interface RoomEvidence { id: string; name: string; active: boolean }
export interface PolicyEvidence { id: string; title: string; kind: string; revision: number; body: string; approved_at: string }

const terms: Record<MeasurementKey, RegExp> = {
  'ceiling-height': /ceiling|pendant|height/i,
  'clear-height': /clear height|headroom|obstruction|bulkhead|beam|sloped|eaves/i,
  'clear-width': /width|wide|doorway|circulation/i,
  'room-length': /length|wall run|room depth/i
};
export function selectMeasuredEvidence({ records, drawings, rooms, selectedRoom, task }: {
  records: MeasurementRow[]; drawings: DrawingEvidence[]; rooms: RoomEvidence[];
  selectedRoom: string | null; task: string;
}) {
  const usableRooms = new Map(rooms.filter((room) => room.active).map((room) => [room.id, room.name]));
  const currentDrawings = new Map(drawings.filter((drawing) => !drawing.voided_at).map((drawing) => [drawing.id, drawing]));
  const selectedKeys = Object.entries(terms).filter(([, pattern]) => pattern.test(task)).map(([key]) => key);
  return records.flatMap((row) => {
    const room = usableRooms.get(row.room_id);
    const source = currentDrawings.get(row.source_drawing_id);
    if (!room || (selectedRoom && row.room_id !== selectedRoom) || !source || source.revision !== row.source_drawing_revision
      || !Object.hasOwn(measurementLabels, row.measurement_key) || (selectedKeys.length && !selectedKeys.includes(row.measurement_key))) return [];
    return [{ id: row.id, revision: row.revision, roomId: row.room_id, room,
      metric: row.measurement_key, valueMm: row.value_mm, verifiedAt: row.verified_at,
      evidence: row.source_note, source: { id: source.id, reference: source.drawing_ref, revision: source.revision } }];
  }).sort((a,b) => b.verifiedAt.localeCompare(a.verifiedAt) || a.id.localeCompare(b.id)).slice(0, 12);
}

const policyTopics = [
  [/survey|measure|dimension/i, 'survey'],
  [/approval|sign[- ]off|issue/i, 'approval'],
  [/supplier|deliver|purchas|order/i, 'procurement'],
  [/install|site work/i, 'installation']
] as const;
export function relevantPolicyTerms(task: string): string[] {
  return policyTopics.filter(([phrase]) => phrase.test(task)).map(([, term]) => term).slice(0, 2);
}
