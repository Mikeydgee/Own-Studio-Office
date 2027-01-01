import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  compareRevisions, spaceReadingSnapshot,
  type RevisionComparison, type RevisionSnapshot
} from './revision-compare.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const openingMetric = /window|door|escape|opening|purge|threshold/i;
const houseOnlyMetric = /stair|headroom|guard|balustrade|rise|going/i;

export interface RevisionOption {
  id: string;
  label: string;
  kind: 'drawing' | 'space-reading';
  revision?: string | null;
}

export type RevisionComparisonResult =
  | {
    ok: true;
    mode: 'drawings' | 'space-readings' | 'none';
    options: RevisionOption[];
    fromId: string | null;
    toId: string | null;
    comparison: RevisionComparison;
  }
  | { ok: false; error: string };

interface DrawingFileRow {
  id: string;
  drawing_issue_id: string;
  revision: string;
  name: string;
  created_at: string;
}
interface DrawingIssueRow {
  id: string;
  drawing_ref: string;
  revision: string;
  issued_on?: string | null;
  voided_at?: string | null;
}
interface MeasurementRow {
  id: string;
  room_id: string;
  measurement_key: string;
  value_mm: number;
  source_drawing_id: string;
  source_drawing_revision?: string | null;
}
interface RoomRow { id: string; name: string; active?: boolean | null }
interface CheckRow { drawing_file_id: string; numeric_values?: unknown; created_at?: string | null; status?: string | null }
interface SpaceInputRow { id: string; name: string; kind: string; reading: unknown; created_at: string }
interface NumericValue { metric: string; value: number; unit: string }

function text(value: unknown, limit = 160): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseNumericValues(raw: unknown): NumericValue[] {
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(value)) return [];
  const out: NumericValue[] = [];
  for (const entry of value.slice(0, 100)) {
    const row = record(entry);
    const metric = text(row?.metric, 60);
    const unit = text(row?.unit, 20);
    const amount = row?.value;
    if (!metric || !unit || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) continue;
    out.push({ metric, value: amount, unit });
  }
  return out;
}

function isMillimetres(unit: string): boolean {
  return /^(mm|millimetres?|millimeters?)$/i.test(unit.trim());
}

function latestCheckValues(checks: CheckRow[], fileId: string): NumericValue[] {
  const rows = checks.filter((row) => row.drawing_file_id === fileId)
    .sort((a, b) => text(b.created_at, 40).localeCompare(text(a.created_at, 40)));
  for (const row of rows) {
    const values = parseNumericValues(row.numeric_values);
    if (values.length) return values;
  }
  return [];
}

function buildingSnapshot(
  file: DrawingFileRow, issue: DrawingIssueRow,
  measurements: MeasurementRow[], rooms: Map<string, string>, checks: CheckRow[]
): RevisionSnapshot {
  const labels = [`${issue.drawing_ref}`, `Rev ${issue.revision}`, file.name]
    .map((item) => text(item, 200)).filter(Boolean);
  // Drawing names often already carry the revision; keep the set tight but explicit.
  const drawingLabels = [...new Set(labels)];
  const relevant = measurements.filter((measurement) => measurement.source_drawing_id === issue.id);
  const roomNames = [...new Set(relevant.map((measurement) => rooms.get(measurement.room_id) ?? '').filter(Boolean))];
  const dimensions: RevisionSnapshot['dimensions'] = relevant.flatMap((measurement) => {
    const valueMm = Number(measurement.value_mm);
    if (!Number.isFinite(valueMm) || valueMm <= 0) return [];
    const room = rooms.get(measurement.room_id) ?? 'Room to confirm';
    return [{
      key: `measurement:${measurement.room_id}:${measurement.measurement_key}`,
      label: text(measurement.measurement_key, 100) || 'measurement',
      valueMm,
      room
    }];
  });
  const openings: RevisionSnapshot['openings'] = [];
  const readingValues = latestCheckValues(checks, file.id);
  readingValues.forEach((item, index) => {
    if (!isMillimetres(item.unit)) return;
    const key = `reading:${item.metric.toLowerCase()}:${index}`;
    if (openingMetric.test(item.metric) && !houseOnlyMetric.test(item.metric)) {
      const height = /height/i.test(item.metric);
      openings.push({
        key,
        label: text(item.metric, 120) || 'Opening reading',
        ...(height ? { heightMm: item.value } : { widthMm: item.value }),
        location: null
      });
    } else if (!houseOnlyMetric.test(item.metric) || openingMetric.test(item.metric)) {
      dimensions.push({
        key,
        label: text(item.metric, 120) || 'Drawing reading',
        valueMm: item.value,
        room: null
      });
    }
  });
  return {
    id: file.id,
    label: `${issue.drawing_ref} · Rev ${issue.revision} · ${file.name}`.slice(0, 240),
    kind: 'drawing',
    revision: issue.revision,
    rooms: roomNames.slice(0, 100),
    dimensions: dimensions.slice(0, 200),
    openings: openings.slice(0, 100),
    drawingLabels: drawingLabels.slice(0, 60)
  };
}

function pickIds(
  options: RevisionOption[], fromId: string | null | undefined, toId: string | null | undefined
): { fromId: string | null; toId: string | null } {
  const available = new Set(options.map((option) => option.id));
  const defaultTo = options[0]?.id ?? null;
  const defaultFrom = options[1]?.id ?? null;
  const to = typeof toId === 'string' && available.has(toId) ? toId : defaultTo;
  const from = typeof fromId === 'string' && available.has(fromId) ? fromId : defaultFrom;
  return { fromId: from, toId: to };
}

/**
 * Build a deterministic comparison for two drawing revisions on a project.
 * When no drawing files exist, the two latest ready space readings are used
 * instead. Missing or malformed evidence returns a clear empty or error state.
 */
export async function revisionComparisonFor(
  db: SupabaseClient, projectId: string, fromId?: string | null, toId?: string | null
): Promise<RevisionComparisonResult> {
  if (!uuidPattern.test(projectId)) return { ok: false, error: 'Choose a project first.' };
  try {
    const [filesResult, issuesResult, roomsResult] = await Promise.all([
      db.from('studio_drawing_files')
        .select('id,drawing_issue_id,revision,name,created_at').eq('project_id', projectId)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100),
      db.from('studio_drawing_issues')
        .select('id,drawing_ref,revision,issued_on,voided_at').eq('project_id', projectId).limit(500),
      db.from('studio_project_rooms').select('id,name').eq('project_id', projectId).limit(100)
    ]);
    if (filesResult.error || issuesResult.error) {
      return { ok: false, error: 'Drawing revisions could not be loaded.' };
    }
    const issues = new Map(((issuesResult.data ?? []) as DrawingIssueRow[]).map((issue) => [issue.id, issue]));
    const files = ((filesResult.data ?? []) as DrawingFileRow[]).filter((file) => {
      const issue = issues.get(file.drawing_issue_id);
      return Boolean(issue && !issue.voided_at);
    });

    if (files.length > 0) {
      const fileIds = files.map((file) => file.id);
      const [measurementsResult, checksResult] = await Promise.all([
        db.from('studio_project_measurements')
          .select('id,room_id,measurement_key,value_mm,source_drawing_id,source_drawing_revision')
          .eq('project_id', projectId).limit(200),
        db.from('studio_drawing_checks')
          .select('drawing_file_id,numeric_values,created_at,status').in('drawing_file_id', fileIds)
          .order('created_at', { ascending: false }).limit(400)
      ]);
      if (measurementsResult.error || checksResult.error) {
        return { ok: false, error: 'Revision evidence could not be loaded.' };
      }
      if (roomsResult.error) return { ok: false, error: 'Project rooms could not be loaded.' };
      const roomNames = new Map(((roomsResult.data ?? []) as RoomRow[]).map((room) => [room.id, room.name]));
      const measurements = (measurementsResult.data ?? []) as MeasurementRow[];
      const checks = (checksResult.data ?? []) as CheckRow[];
      const snapshots = files.map((file) => {
        const issue = issues.get(file.drawing_issue_id)!;
        return buildingSnapshot(file, issue, measurements, roomNames, checks);
      });
      const options: RevisionOption[] = files.map((file, index) => {
        const issue = issues.get(file.drawing_issue_id)!;
        return {
          id: file.id,
          label: snapshots[index].label,
          kind: 'drawing' as const,
          revision: issue.revision
        };
      });
      const selected = pickIds(options, fromId, toId);
      const snapshotById = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
      const comparison = compareRevisions(
        selected.fromId ? snapshotById.get(selected.fromId) ?? null : null,
        selected.toId ? snapshotById.get(selected.toId) ?? null : null,
        'drawings'
      );
      return { ok: true, mode: 'drawings', options, fromId: selected.fromId, toId: selected.toId, comparison };
    }

    const readingsResult = await db.from('studio_space_inputs')
      .select('id,name,kind,reading,created_at').eq('project_id', projectId)
      .not('reading', 'is', null)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(20);
    if (readingsResult.error) return { ok: false, error: 'Space readings could not be loaded.' };
    const readings = (readingsResult.data ?? []) as SpaceInputRow[];
    if (!readings.length) {
      const comparison = compareRevisions(null, null, 'none');
      return { ok: true, mode: 'none', options: [], fromId: null, toId: null, comparison };
    }
    if (roomsResult.error) return { ok: false, error: 'Project rooms could not be loaded.' };
    const roomList = ((roomsResult.data ?? []) as RoomRow[]).map((room) => room.name).filter((name): name is string => typeof name === 'string');
    const options: RevisionOption[] = readings.map((row) => ({
      id: row.id,
      label: `${text(row.name, 120) || 'Space reading'} · ${row.kind === 'plan' ? 'Plan' : 'Room photo'} · ${text(row.created_at, 10)}`,
      kind: 'space-reading' as const,
      revision: null
    }));
    const snapshots = readings.map((row, index) => spaceReadingSnapshot({
      id: row.id,
      label: options[index].label,
      reading: row.reading,
      roomNames: roomList
    }));
    const selected = pickIds(options, fromId, toId);
    const snapshotById = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
    const comparison = compareRevisions(
      selected.fromId ? snapshotById.get(selected.fromId) ?? null : null,
      selected.toId ? snapshotById.get(selected.toId) ?? null : null,
      'space-readings'
    );
    return { ok: true, mode: 'space-readings', options, fromId: selected.fromId, toId: selected.toId, comparison };
  } catch {
    return { ok: false, error: 'Revision comparison could not be loaded. Try again.' };
  }
}

export { compareRevisions };
