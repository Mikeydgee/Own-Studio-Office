export type RevisionCategoryKey = 'rooms' | 'dimensions' | 'openings' | 'drawingLabels';

export interface RevisionRowView {
  key: string;
  label: string;
  before: string;
  after: string;
}

export interface RevisionCategoryView {
  key: RevisionCategoryKey;
  label: string;
  added: RevisionRowView[];
  removed: RevisionRowView[];
  changed: RevisionRowView[];
  empty: boolean;
}

export interface RevisionOptionView {
  id: string;
  label: string;
  selected: boolean;
}

export interface DrawingsRevisionView {
  ok: boolean;
  error: string;
  modeLabel: string;
  status: 'identical' | 'different' | 'missing' | 'empty' | 'unavailable';
  statusLabel: string;
  summary: string;
  missing: string[];
  fromId: string;
  toId: string;
  options: RevisionOptionView[];
  categorySections: RevisionCategoryView[];
  counts: { added: number; removed: number; changed: number; carried: number; stale: number };
  carryAvailable: boolean;
  carryLabel: string;
  empty: boolean;
}

const categoryMeta: { key: RevisionCategoryKey; label: string }[] = [
  { key: 'rooms', label: 'Rooms' },
  { key: 'dimensions', label: 'Dimensions' },
  { key: 'openings', label: 'Openings' },
  { key: 'drawingLabels', label: 'Drawing labels' }
];

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown, max = 400): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Empty values display as a dash so the missing side of a change is obvious. */
function display(value: unknown): string {
  const clean = text(value, 300);
  return clean || '—';
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(Math.trunc(value), 0), 9999);
}

function rows(value: unknown): RevisionRowView[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap((entry, index) => {
    const row = record(entry);
    if (!row) return [];
    const label = text(row.label ?? row.key, 180);
    return [{
      key: text(row.key, 120) || `row-${index}`,
      label: label || 'Item',
      before: display(row.before),
      after: display(row.after)
    }];
  });
}

function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function carrySummary(raw: unknown): { available: boolean; carried: number; stale: number; label: string } {
  const carries = record(raw);
  const available = Boolean(carries && carries.ok === true);
  if (!available) {
    return {
      available: false, carried: 0, stale: 0,
      label: 'Carried-forward and stale annotation counts are unavailable.'
    };
  }
  const carried = count(carries?.carried);
  const stale = count(carries?.stale);
  return {
    available: true, carried, stale,
    label: `${countLabel(carried, 'mark', 'marks')} carried forward · ${countLabel(stale, 'stale mark', 'stale marks')}`
  };
}

function unavailable(error: string, carry: ReturnType<typeof carrySummary>): DrawingsRevisionView {
  return {
    ok: false,
    error: error || 'Revision comparison could not be loaded. Refresh and try again.',
    modeLabel: 'Revision comparison',
    status: 'unavailable',
    statusLabel: 'Comparison unavailable',
    summary: error || 'Revision comparison could not be loaded. Refresh and try again.',
    missing: [],
    fromId: '',
    toId: '',
    options: [],
    categorySections: categoryMeta.map((meta) => ({ ...meta, added: [], removed: [], changed: [], empty: true })),
    counts: { added: 0, removed: 0, changed: 0, carried: carry.carried, stale: carry.stale },
    carryAvailable: carry.available,
    carryLabel: carry.label,
    empty: true
  };
}

/**
 * Defensive view of a revision comparison and annotation carry counts.
 * Untrusted rows never throw; malformed parts become an unavailable state.
 */
export function drawingsRevisionView(input: {
  comparison?: unknown;
  carries?: unknown;
  fromId?: string | null;
  toId?: string | null;
} | null | undefined): DrawingsRevisionView {
  try {
    const carry = carrySummary(input?.carries);
    const result = record(input?.comparison);
    if (!result || result.ok !== true) {
      return unavailable(text(result?.error, 500), carry);
    }
    const comparison = record(result.comparison);
    if (!comparison) return unavailable('Revision comparison could not be read.', carry);

    const mode = text(result.mode ?? comparison.mode, 40);
    const modeLabel = mode === 'drawings' ? 'Drawing revisions'
      : mode === 'space-readings' ? 'Space readings' : 'Revision comparison';
    const rawStatus = text(comparison.status, 30);
    const status: DrawingsRevisionView['status'] = rawStatus === 'identical' || rawStatus === 'different'
      || rawStatus === 'missing' || rawStatus === 'empty' ? rawStatus : 'empty';
    const missing = Array.isArray(comparison.missing)
      ? comparison.missing.slice(0, 10).map((item) => text(item, 180)).filter(Boolean) : [];

    const categories = record(comparison.categories);
    const categorySections: RevisionCategoryView[] = categoryMeta.map((meta) => {
      const bucket = record(categories?.[meta.key]) ?? record(meta.key === 'drawingLabels' ? categories?.drawing_labels : undefined);
      const added = rows(bucket?.added);
      const removed = rows(bucket?.removed);
      const changed = rows(bucket?.changed);
      return { ...meta, added, removed, changed, empty: added.length + removed.length + changed.length === 0 };
    });
    const summed = categorySections.reduce((total, section) => ({
      added: total.added + section.added.length,
      removed: total.removed + section.removed.length,
      changed: total.changed + section.changed.length
    }), { added: 0, removed: 0, changed: 0 });
    const rawCounts = record(comparison.counts);
    const diffCounts = {
      added: rawCounts && typeof rawCounts.added === 'number' ? count(rawCounts.added) : summed.added,
      removed: rawCounts && typeof rawCounts.removed === 'number' ? count(rawCounts.removed) : summed.removed,
      changed: rawCounts && typeof rawCounts.changed === 'number' ? count(rawCounts.changed) : summed.changed
    };

    const idText = (value: unknown) => typeof value === 'string' ? text(value, 120) : '';
    const serverFrom = idText(result.fromId);
    const serverTo = idText(result.toId);
    const fromRecord = record(comparison.from);
    const toRecord = record(comparison.to);
    const fromId = serverFrom || idText(fromRecord?.id) || idText(input?.fromId);
    const toId = serverTo || idText(toRecord?.id) || idText(input?.toId);
    const options: RevisionOptionView[] = Array.isArray(result.options)
      ? result.options.slice(0, 100).flatMap((entry) => {
        const option = record(entry);
        const id = idText(option?.id);
        if (!id) return [];
        const selected = option?.selected === true || id === fromId || id === toId;
        return [{ id, label: text(option?.label ?? option?.id, 200) || 'Revision', selected }];
      })
      : [];

    const statusLabel = status === 'identical' ? 'Identical'
      : status === 'different' ? 'Differences found'
        : status === 'missing' ? 'Missing revision' : 'Nothing to compare';
    const summary = text(comparison.summary, 600) || (status === 'identical'
      ? 'No differences were found between the selected revisions.'
      : status === 'missing'
        ? `Missing revision: ${missing.join(', ') || 'choose two available revisions'}.`
        : status === 'different'
          ? `${countLabel(diffCounts.added, 'item', 'items')} added, ${diffCounts.removed} removed and ${diffCounts.changed} changed.`
          : 'Upload two drawing revisions or two space readings to compare.');
    const empty = status === 'empty' || (options.length === 0 && status !== 'missing');

    return {
      ok: true,
      error: '',
      modeLabel,
      status,
      statusLabel,
      summary,
      missing,
      fromId,
      toId,
      options,
      categorySections,
      counts: { ...diffCounts, carried: carry.carried, stale: carry.stale },
      carryAvailable: carry.available,
      carryLabel: carry.label,
      empty
    };
  } catch {
    const carry = carrySummary(undefined);
    return unavailable('Revision comparison could not be loaded. Refresh and try again.', carry);
  }
}
