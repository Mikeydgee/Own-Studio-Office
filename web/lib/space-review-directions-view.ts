export const briefReviewLabels = ['seen', 'measured', 'stated in brief', 'assumed', 'regulation'] as const;
export type BriefReviewLabel = typeof briefReviewLabels[number];

export interface BriefReviewRecord {
  id: string;
  project_id?: string;
  room_id: string | null;
  status: string;
  payload: unknown;
  source_input_ids?: unknown;
  model?: string | null;
  prompt_version?: string | null;
  created_at: string;
  confirmed_at?: string | null;
  confirmed_by?: string | null;
}

export interface BriefReviewRoom {
  id: string;
  name: string;
  active?: boolean;
}

export interface BriefReviewPointView {
  text: string;
  label: BriefReviewLabel;
  source: string;
}

export interface BriefDirectionView {
  name: string;
  briefReading: BriefReviewPointView;
  layoutMoves: BriefReviewPointView[];
  tradeOffs: BriefReviewPointView[];
  questions: string[];
}

export interface BriefReviewView {
  id: string;
  roomId: string | null;
  roomName: string;
  status: 'draft' | 'confirmed';
  statusLabel: string;
  confirmedLabel: string | null;
  evidenceSummary: string;
  constraints: BriefReviewPointView[];
  opportunities: BriefReviewPointView[];
  missingInformation: string[];
  directions: BriefDirectionView[];
  sourceCount: number;
  createdAt: string;
  confirmedAt: string | null;
}

export interface BriefReviewsView {
  confirmed: BriefReviewView | null;
  draft: BriefReviewView | null;
  empty: boolean;
}

const knownLabels = new Set<string>(briefReviewLabels);
const maxText = 300;
const maxSource = 120;
const maxSummary = 600;
const maxQuestion = 240;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.slice(0, limit);
}

function point(value: unknown): BriefReviewPointView | null {
  const row = record(value);
  if (!row) return null;
  const cleanText = text(row.text, maxText);
  const label = typeof row.label === 'string' && knownLabels.has(row.label) ? row.label as BriefReviewLabel : null;
  const source = text(row.source, maxSource);
  if (!cleanText || !label || !source) return null;
  return { text: cleanText, label, source };
}

function points(value: unknown, limit: number): BriefReviewPointView[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, limit).flatMap((row) => {
    const item = point(row);
    return item ? [item] : [];
  });
}

function questions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((row) => {
    const clean = text(row, maxQuestion);
    return clean ? [clean] : [];
  });
}

function direction(value: unknown): BriefDirectionView | null {
  const row = record(value);
  if (!row) return null;
  const name = text(row.name, 100);
  const briefReading = point(row.briefReading);
  if (!name || !briefReading) return null;
  return {
    name,
    briefReading,
    layoutMoves: points(row.layoutMoves, 8),
    tradeOffs: points(row.tradeOffs, 8),
    questions: questions(row.questions)
  };
}

function sourceCount(recordRow: BriefReviewRecord, payload: Record<string, unknown>): number {
  const raw = Array.isArray(recordRow.source_input_ids) ? recordRow.source_input_ids
    : Array.isArray(payload.sourceInputIds) ? payload.sourceInputIds : [];
  return Math.min(12, new Set(raw.filter((item): item is string => typeof item === 'string' && item.length > 0)).size);
}

function reviewView(recordRow: BriefReviewRecord, rooms: Map<string, string>): BriefReviewView | null {
  if (!recordRow || (recordRow.status !== 'draft' && recordRow.status !== 'confirmed')) return null;
  if (typeof recordRow.id !== 'string' || !recordRow.id.trim()) return null;
  const payload = record(recordRow.payload);
  if (!payload) return null;
  const evidenceSummary = text(payload.evidenceSummary, maxSummary);
  const rawDirections = Array.isArray(payload.directions) ? payload.directions.slice(0, 3) : [];
  const directions = rawDirections.flatMap((row) => {
    const item = direction(row);
    return item ? [item] : [];
  });
  if (!evidenceSummary || directions.length < 2) return null;
  const missingInformation = Array.isArray(payload.missingInformation)
    ? payload.missingInformation.slice(0, 12).flatMap((row) => {
      const clean = text(row, maxQuestion);
      return clean ? [clean] : [];
    })
    : [];
  const roomId = typeof recordRow.room_id === 'string' && recordRow.room_id ? recordRow.room_id : null;
  const status = recordRow.status;
  return {
    id: recordRow.id,
    roomId,
    roomName: roomId ? (rooms.get(roomId) ?? 'Room not found') : 'General project',
    status,
    statusLabel: status === 'confirmed' ? 'Confirmed review' : 'Draft review',
    confirmedLabel: status === 'confirmed' ? 'Confirmed by studio owner' : null,
    evidenceSummary,
    constraints: points(payload.constraints, 12),
    opportunities: points(payload.opportunities, 12),
    missingInformation,
    directions,
    sourceCount: sourceCount(recordRow, payload),
    createdAt: text(recordRow.created_at, 60),
    confirmedAt: status === 'confirmed' ? text(recordRow.confirmed_at, 60) || null : null
  };
}

function newestFirst(a: BriefReviewRecord, b: BriefReviewRecord): number {
  const left = typeof a.created_at === 'string' ? a.created_at : '';
  const right = typeof b.created_at === 'string' ? b.created_at : '';
  return right.localeCompare(left) || String(b.id).localeCompare(String(a.id));
}

/**
 * Display state for brief directions. A newer draft sits beside the previous
 * confirmed review. Bad stored payloads are skipped, never thrown or shown raw.
 */
export function spaceReviewDirectionsView(reviews: BriefReviewRecord[], rooms: BriefReviewRoom[]): BriefReviewsView {
  const roomNames = new Map(rooms.filter((room) => room && typeof room.id === 'string' && typeof room.name === 'string')
    .map((room) => [room.id, text(room.name, 110) || 'Room']));
  const rows = (Array.isArray(reviews) ? reviews : []).filter((row) => record(row)).slice().sort(newestFirst);
  const confirmed = rows.find((row) => row.status === 'confirmed') ?? null;
  const draft = rows.find((row) => row.status === 'draft') ?? null;
  const confirmedView = confirmed ? reviewView(confirmed, roomNames) : null;
  const draftView = draft ? reviewView(draft, roomNames) : null;
  return { confirmed: confirmedView, draft: draftView, empty: !confirmedView && !draftView };
}
