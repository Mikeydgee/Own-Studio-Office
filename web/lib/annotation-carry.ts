export interface CarryMark {
  id: string;
  x: number;
  y: number;
  kind: string;
  text: string;
  status: string;
}

export interface CarryMatchOptions {
  maxDistance?: number;
  minSimilarity?: number;
  roomLabels?: string[];
  alreadyCarriedOldIds?: string[];
}

export interface CarryMatch {
  oldId: string;
  newId: string;
  score: number;
}

export interface CarryMatchResult {
  matches: CarryMatch[];
  stale: string[];
  skippedResolved: string[];
}

const stopWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or',
  'that', 'the', 'this', 'to', 'with', 'check', 'needs', 'need', 'please', 'here', 'there'
]);
const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function clean(value: unknown, limit = 1000): string {
  if (typeof value !== 'string') return '';
  return value.replace(controlCharacters, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function tokens(value: string): string[] {
  return clean(value, 2000).toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/)
    .filter((word) => word.length >= 2 && !stopWords.has(word));
}

function trigrams(value: string): Set<string> {
  const compact = ` ${clean(value, 2000).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const out = new Set<string>();
  if (compact.trim().length < 3) return out;
  for (let index = 0; index <= compact.length - 3; index += 1) out.add(compact.slice(index, index + 3));
  return out;
}

/** Similarity of two notes from 0 to 1. Exact normalised matches score 1. */
export function textSimilarity(a: string, b: string): number {
  const left = clean(a, 4000).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const right = clean(b, 4000).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!left || !right) return 0;
  if (left === right) return 1;
  const leftTokens = new Set(tokens(left));
  const rightTokens = new Set(tokens(right));
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  const union = leftTokens.size + rightTokens.size - intersection;
  const jaccard = union > 0 ? intersection / union : 1;
  const leftTri = trigrams(left);
  const rightTri = trigrams(right);
  let triIntersection = 0;
  for (const tri of leftTri) if (rightTri.has(tri)) triIntersection += 1;
  const triUnion = leftTri.size + rightTri.size - triIntersection;
  const trigramScore = triUnion > 0 ? triIntersection / triUnion : 1;
  const score = 0.65 * jaccard + 0.35 * trigramScore;
  return Math.max(0, Math.min(1, score));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectRoom(text: string, roomLabels: string[]): string | null {
  for (const room of roomLabels) {
    if (!room) continue;
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(room.toLowerCase())}([^a-z0-9]|$)`, 'i');
    if (pattern.test(text)) return room.toLowerCase();
  }
  return null;
}

function normalMark(raw: unknown): CarryMark | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = clean(row.id, 100);
  const kind = clean(row.kind, 40);
  const text = clean(row.text, 1000);
  const status = clean(row.status, 40) || 'open';
  const x = typeof row.x === 'number' && Number.isFinite(row.x) ? row.x : null;
  const y = typeof row.y === 'number' && Number.isFinite(row.y) ? row.y : null;
  if (!id || !kind || !text || x === null || y === null) return null;
  if (x < 0 || x > 1000 || y < 0 || y > 1000) return null;
  return { id, x, y, kind, text, status };
}

/**
 * Match open old marks to open marks on the new revision. Matching requires
 * the same kind, a nearby position on the 0-1000 drawing grid, similar text
 * and, when both notes name a room, the same room label. The best unique
 * pairs are chosen greedily; unmatched old open marks become stale.
 */
export function matchAnnotations(
  oldMarks: CarryMark[],
  newMarks: CarryMark[],
  options: CarryMatchOptions = {}
): CarryMatchResult {
  const maxDistance = typeof options?.maxDistance === 'number' && Number.isFinite(options.maxDistance)
    ? Math.min(Math.max(options.maxDistance, 0), 1000) : 180;
  const minSimilarity = typeof options?.minSimilarity === 'number' && Number.isFinite(options.minSimilarity)
    ? Math.min(Math.max(options.minSimilarity, 0), 1) : 0.55;
  const roomLabels = Array.isArray(options?.roomLabels)
    ? [...new Set(options.roomLabels.map((room) => clean(room, 80).toLowerCase()).filter(Boolean))].slice(0, 100)
    : [];
  const alreadyCarried = new Set(Array.isArray(options?.alreadyCarriedOldIds)
    ? options.alreadyCarriedOldIds.filter((id): id is string => typeof id === 'string').map((id) => clean(id, 100))
    : []);

  const oldRows = (Array.isArray(oldMarks) ? oldMarks : []).map(normalMark)
    .filter((mark): mark is CarryMark => mark !== null);
  const newRows = (Array.isArray(newMarks) ? newMarks : []).map(normalMark)
    .filter((mark): mark is CarryMark => mark !== null && mark.status === 'open');

  const skippedResolved: string[] = [];
  const openOld: CarryMark[] = [];
  const seenOld = new Set<string>();
  for (const mark of oldRows) {
    if (seenOld.has(mark.id)) continue;
    seenOld.add(mark.id);
    if (mark.status === 'resolved') {
      skippedResolved.push(mark.id);
      continue;
    }
    if (mark.status !== 'open') continue;
    if (alreadyCarried.has(mark.id)) continue;
    openOld.push(mark);
  }

  const candidates: { oldId: string; newId: string; score: number }[] = [];
  for (const oldMark of openOld) {
    const oldRoom = roomLabels.length ? detectRoom(oldMark.text, roomLabels) : null;
    for (const newMark of newRows) {
      if (oldMark.kind !== newMark.kind) continue;
      const distance = Math.hypot(oldMark.x - newMark.x, oldMark.y - newMark.y);
      if (distance > maxDistance) continue;
      const newRoom = roomLabels.length ? detectRoom(newMark.text, roomLabels) : null;
      if (oldRoom && newRoom && oldRoom !== newRoom) continue;
      const similarity = textSimilarity(oldMark.text, newMark.text);
      if (similarity < minSimilarity) continue;
      const roomBonus = oldRoom && newRoom && oldRoom === newRoom ? 0.08 : 0;
      const proximityBonus = maxDistance > 0 ? (1 - distance / maxDistance) * 0.05 : 0.05;
      const score = Math.round(Math.min(1, similarity + roomBonus + proximityBonus) * 10_000) / 10_000;
      candidates.push({ oldId: oldMark.id, newId: newMark.id, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.oldId.localeCompare(b.oldId) || a.newId.localeCompare(b.newId));

  const usedOld = new Set<string>();
  const usedNew = new Set<string>();
  const matches: CarryMatch[] = [];
  for (const candidate of candidates) {
    if (usedOld.has(candidate.oldId) || usedNew.has(candidate.newId)) continue;
    usedOld.add(candidate.oldId);
    usedNew.add(candidate.newId);
    matches.push(candidate);
  }
  matches.sort((a, b) => a.oldId.localeCompare(b.oldId) || a.newId.localeCompare(b.newId));
  const stale = openOld.filter((mark) => !usedOld.has(mark.id)).map((mark) => mark.id).sort((a, b) => a.localeCompare(b));
  skippedResolved.sort((a, b) => a.localeCompare(b));
  return { matches, stale, skippedResolved };
}

/** Counts for the drawings screen: copied marks, stale old marks and originals. */
export function carryCounts(
  annotations: { id: string; status?: string; carry_state?: string | null; carried_from_annotation_id?: string | null }[],
  carries: { old_annotation_id: string; state: string; new_annotation_id?: string | null }[]
): { carried: number; stale: number; openOriginal: number; resolved: number } {
  const rows = Array.isArray(annotations) ? annotations.filter((row) => row && typeof row.id === 'string') : [];
  const carryRows = Array.isArray(carries) ? carries.filter((row) => row && typeof row.state === 'string') : [];
  let carried = 0;
  let openOriginal = 0;
  let resolved = 0;
  for (const row of rows) {
    const isCarried = row.carry_state === 'carried' || Boolean(row.carried_from_annotation_id);
    if (isCarried) carried += 1;
    if (row.status === 'resolved') resolved += 1;
    if (row.status === 'open' && !isCarried) openOriginal += 1;
  }
  const staleIds = new Set<string>();
  for (const row of carryRows) {
    if (row.state === 'stale') staleIds.add(row.old_annotation_id || 'stale');
  }
  return { carried, stale: staleIds.size, openOriginal, resolved };
}
