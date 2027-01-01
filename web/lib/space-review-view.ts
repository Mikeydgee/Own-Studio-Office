import { readingObserved, readingUnclear, type SpaceInputKind, type SpaceReading } from './space-vision.ts';

export interface SpaceReviewRoom {
  id: string;
  name: string;
  active?: boolean;
}

export interface SpaceReviewInput {
  id: string;
  project_id?: string;
  room_id: string | null;
  kind: SpaceInputKind;
  name: string;
  media_type: string;
  bytes: number;
  status: string;
  reading: unknown;
  reading_error?: string | null;
  created_at: string;
}

export interface SpaceInputView {
  id: string;
  kind: SpaceInputKind;
  kindLabel: string;
  name: string;
  roomName: string;
  status: string;
  statusLabel: string;
  error: string | null;
  previewHref: string;
  summary: string | null;
  roomType: string | null;
  probableUse: string | null;
  planMeasured: string | null;
  planMeasuredLabel: string | null;
  observed: string[];
  unclear: string[];
}

export interface SpaceReviewView {
  inputs: SpaceInputView[];
  counts: { total: number; uploaded: number; reading: number; ready: number; failed: number };
  empty: boolean;
  hasFailed: boolean;
}

const statusLabels: Record<string, string> = {
  uploaded: 'Waiting for reading',
  reading: 'Reading in progress',
  ready: 'Reading ready',
  failed: 'Reading failed'
};

const kindLabels: Record<SpaceInputKind, string> = {
  'room-photo': 'Room photo',
  plan: 'Floor plan'
};

const measuredLabels: Record<string, string> = {
  measured: 'Measured plan',
  unmeasured: 'Unmeasured plan or sketch',
  unknown: 'Plan type not confirmed'
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readingFor(input: SpaceReviewInput): SpaceReading | null {
  if (input.status !== 'ready' || !input.reading || typeof input.reading !== 'object' || Array.isArray(input.reading)) return null;
  const raw = input.reading as Record<string, unknown>;
  if (raw.kind !== input.kind) return null;
  return raw as unknown as SpaceReading;
}

function planMeasured(reading: SpaceReading | null): string | null {
  if (!reading || reading.kind !== 'plan') return null;
  const plan = (reading as unknown as { plan?: { measured?: unknown } | null }).plan;
  const measured = text(plan?.measured);
  return measured && Object.hasOwn(measuredLabels, measured) ? measured : 'unknown';
}

function listFromHelper(read: (reading: SpaceReading) => unknown, reading: SpaceReading | null): string[] {
  if (!reading) return [];
  try {
    const value = read(reading);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim()).slice(0, 40)
      : [];
  } catch {
    return [];
  }
}

/** Plain state for the project space review screen. Failed or missing readings never show stale output. */
export function spaceReviewView(inputs: SpaceReviewInput[], rooms: SpaceReviewRoom[]): SpaceReviewView {
  const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
  const counts = { total: inputs.length, uploaded: 0, reading: 0, ready: 0, failed: 0 };
  const rows: SpaceInputView[] = inputs.map((input) => {
    const kind: SpaceInputKind = input.kind === 'plan' ? 'plan' : 'room-photo';
    const status = Object.hasOwn(statusLabels, input.status) ? input.status : 'uploaded';
    if (Object.hasOwn(counts, status) && status !== 'total') counts[status as keyof typeof counts] += 1;
    const reading = readingFor({ ...input, kind });
    const measured = reading ? planMeasured(reading) : null;
    const rawReading = reading as unknown as Record<string, unknown> | null;
    const error = status === 'failed' ? (text(input.reading_error) ?? 'The reading did not complete. Try again.') : null;
    return {
      id: input.id,
      kind,
      kindLabel: kindLabels[kind],
      name: text(input.name) ?? 'Untitled file',
      roomName: input.room_id ? (roomNames.get(input.room_id) ?? 'Room not found') : 'General project',
      status,
      statusLabel: statusLabels[status],
      error,
      previewHref: `/api/space-inputs/${input.id}`,
      summary: text(rawReading?.summary),
      roomType: text(rawReading?.roomType),
      probableUse: text(rawReading?.probableUse),
      planMeasured: measured,
      planMeasuredLabel: measured ? measuredLabels[measured] : null,
      observed: listFromHelper(readingObserved, reading),
      unclear: listFromHelper(readingUnclear, reading)
    };
  });
  return {
    inputs: rows,
    counts,
    empty: rows.length === 0,
    hasFailed: counts.failed > 0
  };
}
