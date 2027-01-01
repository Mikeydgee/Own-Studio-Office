export const regulationNations = {
  england: 'England',
  wales: 'Wales',
  scotland: 'Scotland',
  'northern-ireland': 'Northern Ireland'
} as const;
export type RegulationNationKey = keyof typeof regulationNations;

export const regulationBuildingScopes = { domestic: 'Domestic', commercial: 'Commercial', all: 'Domestic and commercial' } as const;
export const regulationUseScopes = { residential: 'Residential', commercial: 'Commercial', all: 'All uses' } as const;
export const regulationStatuses = { current: 'Current', superseded: 'Superseded', withdrawn: 'Withdrawn' } as const;
export const regulationApprovalStates = { approved: 'Approved for advice', pending: 'Waiting for approval', archived: 'Archived' } as const;

export interface RegulationLibraryRow {
  id: string;
  nation: RegulationNationKey | 'unknown';
  nationLabel: string;
  buildingScope: string;
  buildingLabel: string;
  useScope: string;
  useLabel: string;
  topic: string;
  part: string;
  title: string;
  versionLabel: string;
  effectiveDate: string;
  status: string;
  statusLabel: string;
  officialUrl: string | null;
  summary: string;
  lastChecked: string;
  approvalState: string;
  approvalLabel: string;
}

export interface RegulationLibraryView {
  rows: RegulationLibraryRow[];
  counts: { total: number; approved: number; pending: number; archived: number };
  nationCounts: Record<RegulationNationKey | 'unknown', number>;
  empty: boolean;
  hasInvalid: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function pick(row: Record<string, unknown>, camel: string, snake: string): unknown {
  return row[camel] !== undefined ? row[camel] : row[snake];
}

function officialUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 300) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function label(map: Record<string, string>, value: string, fallback: string): string {
  return Object.hasOwn(map, value) ? map[value] : fallback;
}

function normalise(value: unknown): RegulationLibraryRow | null {
  const row = record(value);
  if (!row) return null;
  const id = text(row.id, 80);
  const title = text(row.title, 160);
  const part = text(row.part, 40);
  const versionLabel = text(pick(row, 'versionLabel', 'version_label'), 120);
  const nationKey = text(row.nation, 40).toLowerCase();
  const buildingScope = text(pick(row, 'buildingScope', 'building_scope'), 30).toLowerCase() || 'all';
  const useScope = text(pick(row, 'useScope', 'use_scope'), 30).toLowerCase() || 'all';
  const status = text(row.status, 30).toLowerCase() || 'current';
  const approvalState = text(pick(row, 'approvalState', 'approval_state'), 30).toLowerCase() || 'pending';
  if (!id || !title || !part || !versionLabel) return null;
  const nation = Object.hasOwn(regulationNations, nationKey) ? nationKey as RegulationNationKey : 'unknown';
  return {
    id,
    nation,
    nationLabel: nation === 'unknown' ? 'Unknown nation' : regulationNations[nation],
    buildingScope: Object.hasOwn(regulationBuildingScopes, buildingScope) ? buildingScope : 'unknown',
    buildingLabel: label(regulationBuildingScopes, buildingScope, 'Unknown building scope'),
    useScope: Object.hasOwn(regulationUseScopes, useScope) ? useScope : 'unknown',
    useLabel: label(regulationUseScopes, useScope, 'Unknown use'),
    topic: text(row.topic, 80),
    part,
    title,
    versionLabel,
    effectiveDate: text(pick(row, 'effectiveDate', 'effective_date'), 40),
    status: Object.hasOwn(regulationStatuses, status) ? status : 'unknown',
    statusLabel: label(regulationStatuses, status, 'Status not recorded'),
    officialUrl: officialUrl(row.official_url !== undefined ? row.official_url : pick(row, 'officialUrl', 'official_url')),
    summary: text(row.summary, 600),
    lastChecked: text(pick(row, 'lastChecked', 'last_checked'), 40),
    approvalState: Object.hasOwn(regulationApprovalStates, approvalState) ? approvalState : 'unknown',
    approvalLabel: label(regulationApprovalStates, approvalState, 'Approval not recorded')
  };
}

/** Defensive view of the regulation library table. Unknown rows are skipped, never thrown. */
export function regulationLibraryView(rows: unknown): RegulationLibraryView {
  const source = Array.isArray(rows) ? rows : [];
  const out: RegulationLibraryRow[] = [];
  for (const entry of source) {
    const row = normalise(entry);
    if (row) out.push(row);
  }
  out.sort((a, b) => a.nationLabel.localeCompare(b.nationLabel) || a.part.localeCompare(b.part)
    || a.versionLabel.localeCompare(b.versionLabel) || a.id.localeCompare(b.id));
  const counts = { total: out.length, approved: 0, pending: 0, archived: 0 };
  const nationCounts: Record<RegulationNationKey | 'unknown', number> = {
    england: 0, wales: 0, scotland: 0, 'northern-ireland': 0, unknown: 0
  };
  for (const row of out) {
    nationCounts[row.nation] += 1;
    if (row.approvalState === 'approved') counts.approved += 1;
    else if (row.approvalState === 'pending') counts.pending += 1;
    else if (row.approvalState === 'archived') counts.archived += 1;
  }
  return { rows: out, counts, nationCounts, empty: out.length === 0, hasInvalid: out.length < source.length };
}

export function filterRegulationRows(rows: RegulationLibraryRow[], filter: {
  nation?: string | null; building?: string | null; use?: string | null; approval?: string | null;
}): RegulationLibraryRow[] {
  const nation = filter.nation?.trim() ?? '';
  const building = filter.building?.trim() ?? '';
  const use = filter.use?.trim() ?? '';
  const approval = filter.approval?.trim() ?? '';
  return rows.filter((row) => {
    if (nation && row.nation !== nation) return false;
    if (building && building !== 'all' && row.buildingScope !== building && row.buildingScope !== 'all') return false;
    if (use && use !== 'all' && row.useScope !== use && row.useScope !== 'all') return false;
    if (approval && row.approvalState !== approval) return false;
    return true;
  });
}
