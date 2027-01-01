export type RevisionCategory = 'rooms' | 'dimensions' | 'openings' | 'drawingLabels';

export const revisionCategories: readonly RevisionCategory[] = ['rooms', 'dimensions', 'openings', 'drawingLabels'];

export const revisionCategoryLabels: Record<RevisionCategory, string> = {
  rooms: 'Rooms',
  dimensions: 'Dimensions',
  openings: 'Openings',
  drawingLabels: 'Drawing labels'
};

export interface RevisionSnapshot {
  id: string;
  label: string;
  kind: 'drawing' | 'space-reading';
  revision?: string | null;
  rooms: string[];
  dimensions: { key: string; label: string; valueMm: number; room?: string | null }[];
  openings: { key: string; label: string; widthMm?: number | null; heightMm?: number | null; location?: string | null }[];
  drawingLabels: string[];
}

export interface ChangeRow {
  key: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface CategoryDiff {
  added: ChangeRow[];
  removed: ChangeRow[];
  changed: ChangeRow[];
}

export interface RevisionComparison {
  status: 'identical' | 'different' | 'missing' | 'empty';
  mode: 'drawings' | 'space-readings' | 'none';
  summary: string;
  from: { id: string; label: string } | null;
  to: { id: string; label: string } | null;
  categories: Record<RevisionCategory, CategoryDiff>;
  counts: { added: number; removed: number; changed: number };
  identical: boolean;
  missing: string[];
}

const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const maxRows = 200;

function clean(value: unknown, limit = 300): string {
  if (typeof value !== 'string') return '';
  return value.replace(controlCharacters, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function keyOf(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function emptyDiff(): CategoryDiff {
  return { added: [], removed: [], changed: [] };
}

function emptyCategories(): Record<RevisionCategory, CategoryDiff> {
  return {
    rooms: emptyDiff(),
    dimensions: emptyDiff(),
    openings: emptyDiff(),
    drawingLabels: emptyDiff()
  };
}

function formatMm(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return `${Number.isInteger(value) ? value : Number(value.toFixed(2))} mm`;
}

function formatOpening(row: { widthMm?: number | null; heightMm?: number | null }): string {
  const parts: string[] = [];
  const width = formatMm(row.widthMm);
  const height = formatMm(row.heightMm);
  if (width) parts.push(`width ${width}`);
  if (height) parts.push(`height ${height}`);
  return parts.length ? parts.join('; ') : 'size to confirm';
}

function safeSnapshot(snapshot: RevisionSnapshot | null | undefined): RevisionSnapshot | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const id = clean(snapshot.id, 100);
  if (!id) return null;
  return {
    id,
    label: clean(snapshot.label, 240) || id,
    kind: snapshot.kind === 'space-reading' ? 'space-reading' : 'drawing',
    revision: snapshot.revision === null || snapshot.revision === undefined ? null : clean(snapshot.revision, 40),
    rooms: Array.isArray(snapshot.rooms) ? snapshot.rooms.map((room) => clean(room, 140)).filter(Boolean) : [],
    dimensions: Array.isArray(snapshot.dimensions) ? snapshot.dimensions : [],
    openings: Array.isArray(snapshot.openings) ? snapshot.openings : [],
    drawingLabels: Array.isArray(snapshot.drawingLabels) ? snapshot.drawingLabels.map((label) => clean(label, 200)).filter(Boolean) : []
  };
}

function roomMap(rooms: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const room of rooms) {
    const cleanRoom = clean(room, 140);
    const key = keyOf(cleanRoom);
    if (cleanRoom && key && !map.has(key)) map.set(key, cleanRoom);
  }
  return map;
}

function dimensionMap(rows: RevisionSnapshot['dimensions']): Map<string, { key: string; label: string; value: string; sort: string }> {
  const map = new Map<string, { key: string; label: string; value: string; sort: string }>();
  for (const raw of rows) {
    const row = record(raw);
    if (!row) continue;
    const room = clean(row.room, 140);
    const label = clean(row.label, 200);
    const valueMm = finite(row.valueMm);
    if (!label || valueMm === null || valueMm <= 0 || valueMm > 1_000_000) continue;
    const baseKey = clean(row.key, 200) || `${room || 'unassigned'}|${label}`;
    const key = keyOf(baseKey);
    if (!key || map.has(key)) continue;
    map.set(key, {
      key,
      label: room ? `${room} · ${label}` : label,
      value: formatMm(valueMm) ?? 'to confirm',
      sort: `${label}|${key}`
    });
  }
  return map;
}

function openingMap(rows: RevisionSnapshot['openings']): Map<string, { key: string; label: string; value: string; sort: string }> {
  const map = new Map<string, { key: string; label: string; value: string; sort: string }>();
  for (const raw of rows) {
    const row = record(raw);
    if (!row) continue;
    const location = clean(row.location, 140);
    const label = clean(row.label, 200);
    if (!label) continue;
    const widthMm = finite(row.widthMm);
    const heightMm = finite(row.heightMm);
    const valid = (value: number | null, limit: number) => value === null || (value > 0 && value <= limit);
    if (!valid(widthMm, 1_000_000) || !valid(heightMm, 1_000_000)) continue;
    const baseKey = clean(row.key, 200) || `${location || 'unassigned'}|${label}`;
    const key = keyOf(baseKey);
    if (!key || map.has(key)) continue;
    map.set(key, {
      key,
      label: location ? `${location} · ${label}` : label,
      value: formatOpening({ widthMm, heightMm }),
      sort: `${label}|${key}`
    });
  }
  return map;
}

function labelMap(labels: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of labels) {
    const label = clean(raw, 240);
    const key = keyOf(label);
    if (label && key && !map.has(key)) map.set(key, label);
  }
  return map;
}

function diffMaps(
  before: Map<string, { label: string; value: string }>,
  after: Map<string, { label: string; value: string }>,
  changedValues: boolean
): CategoryDiff {
  const added: ChangeRow[] = [];
  const removed: ChangeRow[] = [];
  const changed: ChangeRow[] = [];
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => {
    const left = `${before.get(a)?.label ?? after.get(a)?.label ?? ''}|${a}`;
    const right = `${before.get(b)?.label ?? after.get(b)?.label ?? ''}|${b}`;
    return left.localeCompare(right);
  });
  for (const key of keys) {
    const oldRow = before.get(key);
    const newRow = after.get(key);
    if (!oldRow && newRow) {
      added.push({ key, label: newRow.label, before: null, after: newRow.value });
    } else if (oldRow && !newRow) {
      removed.push({ key, label: oldRow.label, before: oldRow.value, after: null });
    } else if (oldRow && newRow && changedValues && oldRow.value !== newRow.value) {
      changed.push({ key, label: newRow.label || oldRow.label, before: oldRow.value, after: newRow.value });
    }
  }
  return { added: added.slice(0, maxRows), removed: removed.slice(0, maxRows), changed: changed.slice(0, maxRows) };
}

/**
 * Deterministic comparison of two drawing revisions or two space readings.
 * Missing revisions and identical revisions are explicit states. Malformed
 * snapshots never throw and unknown values never become facts.
 */
export function compareRevisions(
  from: RevisionSnapshot | null | undefined,
  to: RevisionSnapshot | null | undefined,
  mode: 'drawings' | 'space-readings' | 'none' = 'drawings'
): RevisionComparison {
  const safeMode = mode === 'space-readings' || mode === 'none' ? mode : 'drawings';
  const left = safeSnapshot(from);
  const right = safeSnapshot(to);
  const categories = emptyCategories();
  const counts = { added: 0, removed: 0, changed: 0 };
  const missing: string[] = [];
  if (!left) missing.push('from revision');
  if (!right) missing.push('to revision');
  const fromRef = left ? { id: left.id, label: left.label } : null;
  const toRef = right ? { id: right.id, label: right.label } : null;
  if (missing.length) {
    const status = safeMode === 'none' ? 'empty' : 'missing';
    const summary = safeMode === 'none'
      ? 'No revisions are available to compare.'
      : `Cannot compare: ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} missing.`;
    return { status, mode: safeMode, summary, from: fromRef, to: toRef, categories, counts, identical: false, missing };
  }
  if (!left || !right) {
    // Unreachable: guarded by missing.length above, kept for type safety.
    return { status: 'missing', mode: safeMode, summary: 'Cannot compare: revision is missing.', from: fromRef, to: toRef, categories, counts, identical: false, missing };
  }

  categories.rooms = diffMaps(
    new Map([...roomMap(left.rooms)].map(([key, label]) => [key, { label, value: label }])),
    new Map([...roomMap(right.rooms)].map(([key, label]) => [key, { label, value: label }])),
    false
  );
  categories.dimensions = diffMaps(dimensionMap(left.dimensions), dimensionMap(right.dimensions), true);
  categories.openings = diffMaps(openingMap(left.openings), openingMap(right.openings), true);
  categories.drawingLabels = diffMaps(
    new Map([...labelMap(left.drawingLabels)].map(([key, label]) => [key, { label, value: label }])),
    new Map([...labelMap(right.drawingLabels)].map(([key, label]) => [key, { label, value: label }])),
    false
  );

  for (const category of revisionCategories) {
    counts.added += categories[category].added.length;
    counts.removed += categories[category].removed.length;
    counts.changed += categories[category].changed.length;
  }
  const identical = counts.added === 0 && counts.removed === 0 && counts.changed === 0;
  const summary = identical
    ? `No differences found between ${left.label} and ${right.label}.`
    : `${counts.added} added, ${counts.removed} removed and ${counts.changed} changed between ${left.label} and ${right.label}.`;
  return {
    status: identical ? 'identical' : 'different',
    mode: safeMode,
    summary,
    from: fromRef,
    to: toRef,
    categories,
    counts,
    identical,
    missing: []
  };
}

export function revisionChoiceLabel(snapshot: Pick<RevisionSnapshot, 'label' | 'revision'> | null | undefined): string {
  const label = clean(snapshot?.label, 200);
  const revision = clean(snapshot?.revision, 40);
  if (label && revision && !label.toLowerCase().includes(revision.toLowerCase())) return `${label} · Rev ${revision}`;
  return label || (revision ? `Rev ${revision}` : 'Revision');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toMm(numberText: string, unitText: string): number | null {
  const amount = Number(numberText.replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = unitText.toLowerCase();
  const factor = unit === 'mm' || unit.startsWith('milli') ? 1
    : unit === 'cm' || unit.startsWith('centi') ? 10 : 1000;
  const result = amount * factor;
  return Number.isFinite(result) && result >= 0.1 && result <= 1_000_000 ? result : null;
}

function collectStrings(value: unknown, depth = 0, out: { key: string; text: string }[] = [], seen = new Set<unknown>()): { key: string; text: string }[] {
  if (out.length >= 400 || depth > 8) return out;
  if (typeof value === 'string') {
    const text = clean(value, 1200);
    if (text) out.push({ key: '', text });
    return out;
  }
  if (!value || typeof value !== 'object') return out;
  if (seen.has(value)) return out;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 80)) collectStrings(item, depth + 1, out, seen);
    return out;
  }
  const row = value as Record<string, unknown>;
  for (const [key, entry] of Object.entries(row).slice(0, 120)) {
    if (typeof entry === 'string') {
      const text = clean(entry, 1200);
      if (text) out.push({ key: key.toLowerCase(), text });
    } else if (entry && typeof entry === 'object') {
      collectStrings(entry, depth + 1, out, seen);
    }
  }
  return out;
}

function extractNamedEntries(value: unknown, wanted: Set<string>, out: string[] = [], depth = 0, seen = new Set<unknown>()): string[] {
  if (out.length >= 60 || depth > 8 || !value || typeof value !== 'object') return out;
  if (seen.has(value)) return out;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 60)) extractNamedEntries(item, wanted, out, depth + 1, seen);
    return out;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 120)) {
    if (typeof entry === 'string' && wanted.has(key.toLowerCase())) {
      const text = clean(entry, 200);
      if (text) out.push(text);
    } else if (entry && typeof entry === 'object') {
      extractNamedEntries(entry, wanted, out, depth + 1, seen);
    }
  }
  return out;
}

/**
 * Build a comparison snapshot from an arbitrary space reading. Text readings
 * are unconfirmed observations, so extracted dimensions are labelled as
 * reading values and never treated as measured facts.
 */
export function spaceReadingSnapshot(input: {
  id: string;
  label: string;
  reading: unknown;
  roomNames?: string[];
}): RevisionSnapshot {
  const id = clean(input?.id, 100) || 'reading';
  const label = clean(input?.label, 240) || 'Space reading';
  const roomNames = Array.isArray(input?.roomNames)
    ? [...new Set(input.roomNames.map((name) => clean(name, 140)).filter(Boolean))].slice(0, 60)
    : [];
  const strings = collectStrings(input?.reading);
  const rooms = new Set<string>();

  // Structured room entries are preferred when the reading contains them.
  const structuredRooms = extractNamedEntries(input?.reading, new Set(['room', 'roomname', 'room_name']));
  for (const room of structuredRooms) rooms.add(room);
  if (record(input?.reading)?.rooms && Array.isArray(record(input?.reading)?.rooms)) {
    for (const entry of (record(input?.reading)?.rooms as unknown[]).slice(0, 60)) {
      const row = record(entry);
      const name = clean(row?.name ?? row?.room ?? row?.label ?? row?.title, 140);
      if (name) rooms.add(name);
      else if (typeof entry === 'string') {
        const text = clean(entry, 140);
        if (text) rooms.add(text);
      }
    }
  }
  for (const room of roomNames) {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(room.toLowerCase())}([^a-z0-9]|$)`, 'i');
    if (strings.some((entry) => pattern.test(entry.text))) rooms.add(room);
  }

  const dimensions: RevisionSnapshot['dimensions'] = [];
  const openings: RevisionSnapshot['openings'] = [];
  const dimensionText = /\b(\d+(?:[.,]\d+)?)\s*(mm|millimetres?|millimeters?|cm|centimetres?|centimeters?|m|metres?|meters?)\b(?!\s*(?:[²2³3]|\^[23]))/gi;
  const openingText = /\b(window|windows|door|doors|opening|openings|escape|purge|rooflight|skylight|balcony)\b/i;
  const widthText = /\bwidth\D{0,20}?(\d+(?:[.,]\d+)?)\s*(mm|cm|m|metres?|meters?)\b/i;
  const heightText = /\bheight\D{0,20}?(\d+(?:[.,]\d+)?)\s*(mm|cm|m|metres?|meters?)\b/i;

  for (let index = 0; index < strings.length; index += 1) {
    const { text } = strings[index];
    const room = roomNames.find((name) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(name.toLowerCase())}([^a-z0-9]|$)`, 'i').test(text)) ?? null;
    if (openingText.test(text)) {
      const widthMatch = text.match(widthText);
      const heightMatch = text.match(heightText);
      const widthMm = widthMatch ? toMm(widthMatch[1], widthMatch[2]) : null;
      const heightMm = heightMatch ? toMm(heightMatch[1], heightMatch[2]) : null;
      openings.push({
        key: `opening-${index}`,
        label: text.slice(0, 160),
        widthMm,
        heightMm,
        location: room
      });
      if (openings.length >= 100) break;
    }
    for (const match of text.matchAll(dimensionText)) {
      const valueMm = toMm(match[1], match[2]);
      if (valueMm === null) continue;
      dimensions.push({
        key: `dimension-${index}-${dimensions.length}`,
        label: text.slice(0, 160),
        valueMm,
        room
      });
      if (dimensions.length >= 100) break;
    }
  }

  const drawingLabels = [
    ...extractNamedEntries(input?.reading, new Set(['drawingref', 'drawing_ref', 'drawing', 'documentref', 'document_ref', 'drawinglabel', 'drawing_label']))
  ];
  const dedupedLabels = [...new Set(drawingLabels.map((entry) => clean(entry, 200)).filter(Boolean))].slice(0, 60);

  return {
    id,
    label,
    kind: 'space-reading',
    revision: null,
    rooms: [...rooms].slice(0, 100),
    dimensions: dimensions.slice(0, 100),
    openings: openings.slice(0, 100),
    drawingLabels: dedupedLabels
  };
}
