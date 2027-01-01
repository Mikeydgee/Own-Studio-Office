/**
 * Bounded, read-only views of saved space reviews and imagery readings for
 * prompts. Stored JSON is untrusted: validate every field, cap every list and
 * never throw on a malformed row.
 */

export const spaceReviewContextLabels = ['seen', 'measured', 'stated in brief', 'assumed', 'regulation'] as const;
export type SpaceReviewContextLabel = typeof spaceReviewContextLabels[number];

export interface SpaceReviewContextPoint {
  text: string;
  label: SpaceReviewContextLabel;
  source: string;
}

export interface SpaceReviewContextDirection {
  name: string;
  briefReading: SpaceReviewContextPoint;
  layoutMoves: SpaceReviewContextPoint[];
  tradeOffs: SpaceReviewContextPoint[];
  questions: string[];
}

export interface BoundedSpaceReview {
  id: string;
  roomId: string | null;
  evidenceSummary: string;
  constraints: SpaceReviewContextPoint[];
  opportunities: SpaceReviewContextPoint[];
  directions: SpaceReviewContextDirection[];
  missingInformation: string[];
  sourceInputIds: string[];
  confirmedAt: string;
  caveat: string;
}

export interface BoundedSpaceReading {
  id: string;
  kind: 'room-photo' | 'plan';
  name: string;
  roomId: string | null;
  summary: string;
  roomType: string;
  probableUse: string;
  observed: string[];
  unclear: string[];
}

export const spaceReviewCaveat =
  'Confirmed brief directions from imagery are unconfirmed imagery unless a point is explicitly labelled measured; never treat them as measured facts or compliance approval.';

const labels = new Set<string>(spaceReviewContextLabels);
const maxPoint = 240;
const maxSource = 160;
const maxSummary = 600;
const maxDirections = 3;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : null;
}

function point(value: unknown): SpaceReviewContextPoint | null {
  const row = record(value);
  if (!row) return null;
  const label = typeof row.label === 'string' && labels.has(row.label) ? row.label as SpaceReviewContextLabel : null;
  const pointText = text(row.text, maxPoint);
  const source = text(row.source, maxSource);
  if (!label || !pointText || !source) return null;
  return { text: pointText, label, source };
}

function points(value: unknown, limit = 6): SpaceReviewContextPoint[] | null {
  if (!Array.isArray(value) || value.length > 24) return null;
  const out: SpaceReviewContextPoint[] = [];
  for (const row of value) {
    const clean = point(row);
    if (!clean) return null;
    out.push(clean);
  }
  return out.slice(0, limit);
}

function strings(value: unknown, limit = 6, max = maxPoint): string[] | null {
  if (!Array.isArray(value) || value.length > 24) return null;
  const out: string[] = [];
  for (const row of value) {
    const clean = text(row, max);
    if (!clean) return null;
    out.push(clean);
  }
  return out.slice(0, limit);
}

function direction(value: unknown): SpaceReviewContextDirection | null {
  const row = record(value);
  if (!row) return null;
  const name = text(row.name, 120);
  const briefReading = point(row.briefReading);
  const layoutMoves = points(row.layoutMoves);
  const tradeOffs = points(row.tradeOffs);
  const questions = strings(row.questions);
  if (!name || !briefReading || !layoutMoves || !tradeOffs || !questions) return null;
  return { name, briefReading, layoutMoves, tradeOffs, questions };
}

function rowPayload(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    return null;
  }
}

/** Validate a stored confirmed review row and return a small prompt-safe copy. */
export function boundSpaceReview(row: unknown): BoundedSpaceReview | null {
  try {
    const root = record(row);
    if (!root || root.status !== 'confirmed') return null;
    const id = text(root.id, 80);
    const confirmedAt = root.confirmed_at instanceof Date
      ? root.confirmed_at.toISOString()
      : text(root.confirmed_at, 60);
    if (!id || !confirmedAt) return null;
    if (root.room_id !== null && typeof root.room_id !== 'string') return null;
    const roomId = root.room_id === null ? null : text(root.room_id, 80);
    if (root.room_id !== null && !roomId) return null;

    const payload = record(rowPayload(root.payload));
    if (!payload) return null;
    const evidenceSummary = text(payload.evidenceSummary, maxSummary);
    const constraints = points(payload.constraints);
    const opportunities = points(payload.opportunities);
    if (!evidenceSummary || !constraints || !opportunities || !Array.isArray(payload.directions)) return null;
    if (payload.directions.length < 2 || payload.directions.length > 24) return null;
    const directions: SpaceReviewContextDirection[] = [];
    for (const value of payload.directions) {
      const clean = direction(value);
      if (!clean) return null;
      directions.push(clean);
    }
    const missingInformation = strings(payload.missingInformation);
    const rawSourceIds = strings(payload.sourceInputIds, 12, 80);
    if (!missingInformation || !rawSourceIds || rawSourceIds.length < 1) return null;
    const sourceInputIds = [...new Set(rawSourceIds)];

    return {
      id, roomId, evidenceSummary, constraints, opportunities,
      directions: directions.slice(0, maxDirections),
      missingInformation, sourceInputIds, confirmedAt,
      caveat: spaceReviewCaveat
    };
  } catch {
    return null;
  }
}

function readingItems(value: unknown, status: 'seen' | 'other'): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const row = record(entry);
    const pointText = text(row?.text, maxPoint);
    if (!pointText || typeof row?.status !== 'string') continue;
    const seen = row.status === 'seen';
    if ((status === 'seen' && seen) || (status === 'other' && !seen)) out.push(pointText);
  }
  return out;
}

function uniqueCap(values: string[], limit = 8): string[] {
  return [...new Set(values)].slice(0, limit);
}

/** Validate ready imagery readings and return a small prompt-safe list. */
export function boundSpaceReadings(rows: unknown): BoundedSpaceReading[] {
  if (!Array.isArray(rows)) return [];
  const out: BoundedSpaceReading[] = [];
  for (const entry of rows) {
    try {
      if (out.length >= 6) break;
      const row = record(entry);
      if (!row) continue;
      const kind = row.kind === 'room-photo' || row.kind === 'plan' ? row.kind : null;
      const id = text(row.id, 80);
      const reading = record(row.reading);
      if (!kind || !id || !reading || reading.kind !== kind) continue;
      if (row.room_id !== null && typeof row.room_id !== 'string') continue;
      const roomId = row.room_id === null ? null : text(row.room_id, 80);
      if (row.room_id !== null && !roomId) continue;
      const name = text(row.name, 180) ?? 'Untitled image';
      const summary = text(reading.summary, maxSummary) ?? '';
      const roomType = text(reading.roomType, 120) ?? '';
      const probableUse = text(reading.probableUse, maxSummary) ?? '';

      const seen: string[] = [];
      const unclear: string[] = [];
      for (const key of ['observed', 'services', 'materials', 'constraints', 'opportunities']) {
        seen.push(...readingItems(reading[key], 'seen'));
        unclear.push(...readingItems(reading[key], 'other'));
      }
      const plan = record(reading.plan);
      if (kind === 'plan' && plan) {
        for (const key of ['rooms', 'walls', 'openings', 'stairs', 'labels']) {
          seen.push(...readingItems(plan[key], 'seen'));
          unclear.push(...readingItems(plan[key], 'other'));
        }
        if (Array.isArray(plan.dimensions)) {
          for (const dimension of plan.dimensions) {
            const item = record(dimension);
            const itemText = text(item?.text, maxPoint);
            if (!itemText) continue;
            if (item?.status === 'seen') seen.push(itemText);
            else unclear.push(itemText);
          }
        }
      }
      if (Array.isArray(reading.unclear)) {
        for (const item of reading.unclear) {
          const itemText = text(item, maxPoint);
          if (itemText) unclear.push(itemText);
        }
      }
      out.push({
        id, kind, name, roomId, summary, roomType, probableUse,
        observed: uniqueCap(seen), unclear: uniqueCap(unclear)
      });
    } catch {
      continue;
    }
  }
  return out;
}

/** A next-step pill only when readings exist and no confirmed review covers the scope. */
export function spaceReviewSuggestion(hasReadings: boolean, hasConfirmed: boolean): { label: string; prompt: string } | null {
  if (!hasReadings || hasConfirmed) return null;
  return { label: 'Build a space review', prompt: 'Build a space review from the photos and plans on this project.' };
}
