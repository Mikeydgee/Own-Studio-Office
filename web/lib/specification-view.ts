import { parseSpecPayload, specApprovalProblems, type SpecPackPayload } from './specification.ts';

export interface PackView {
  id: string;
  version: number;
  status: 'draft' | 'approved' | 'superseded';
  statusLabel: string;
  payload: SpecPackPayload | null;
  versionLabel: string;
  createdAt: string;
  approvedAt: string | null;
  pdfHref: string;
  approvalProblems: string[];
  editable: boolean;
}

export interface MaterialView {
  id: string;
  projectId: string | null;
  name: string;
  supplier: string;
  code: string;
  finish: string;
  fireRating: string;
  fireSource: string;
  slipRating: string;
  slipSource: string;
  careNotes: string;
  installationNotes: string;
  sourceUrl: string;
  approvalState: string;
  statusLabel: string;
}

export interface SpecificationView {
  approved: PackView | null;
  drafts: PackView[];
  archived: PackView[];
  materials: MaterialView[];
  counts: {
    total: number;
    approved: number;
    drafts: number;
    archived: number;
    materialsTotal: number;
    materialsApproved: number;
    materialsPending: number;
    materialsArchived: number;
  };
  empty: boolean;
}

type Row = Record<string, unknown>;
type LooseParse = (raw: unknown, projectId?: string) => unknown;

function record(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
}

function text(value: unknown, max = 400): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function multiText(value: unknown, max = 2000): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function uuid(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value : null;
}

function pick(row: Row, ...names: string[]): unknown {
  for (const key of names) if (row[key] !== undefined && row[key] !== null) return row[key];
  return null;
}

const packStatuses = new Set(['draft', 'approved', 'superseded']);
const packStatusLabels: Record<string, string> = {
  draft: 'Draft for review',
  approved: 'Approved specification',
  superseded: 'Archived or replaced'
};

const materialStates = new Set(['approved', 'pending', 'archived']);
const materialStateLabels: Record<string, string> = {
  approved: 'Approved',
  pending: 'Pending approval',
  archived: 'Archived'
};

function validPayload(raw: unknown, projectId: string | null): SpecPackPayload | null {
  // parseSpecPayload is the single strict schema gate. Casting keeps this view
  // compatible if the helper takes an optional second project-id argument.
  try {
    const parsed = (parseSpecPayload as unknown as LooseParse)(raw, projectId ?? undefined);
    const row = record(parsed);
    if (!row) return null;
    if (projectId && typeof row.projectId === 'string' && row.projectId !== projectId) return null;
    if (!Array.isArray(row.sections) || !Array.isArray(row.materials)) return null;
    return parsed as SpecPackPayload;
  } catch {
    return null;
  }
}

function packView(row: Row): PackView | null {
  const id = uuid(row.id);
  const projectId = uuid(pick(row, 'project_id', 'projectId'));
  const rawVersion = Number(pick(row, 'version'));
  const status = typeof row.status === 'string' && packStatuses.has(row.status)
    ? row.status as PackView['status'] : null;
  if (!id || !status || !Number.isSafeInteger(rawVersion) || rawVersion < 1) return null;
  const payload = validPayload(row.payload, projectId);
  const createdAt = text(pick(row, 'created_at', 'createdAt'), 60);
  const approvedAtRaw = text(pick(row, 'approved_at', 'approvedAt'), 60);
  return {
    id,
    version: rawVersion,
    status,
    statusLabel: packStatusLabels[status],
    payload,
    versionLabel: `Version ${rawVersion} · ${packStatusLabels[status]}`,
    createdAt,
    approvedAt: status === 'approved' || status === 'superseded' ? approvedAtRaw || null : null,
    pdfHref: `/api/spec-packs/${id}/pdf`,
    // Approval problems come from the pure approval helper;
    // an unreadable payload is itself a blocking problem.
    approvalProblems: payload ? specApprovalProblems(payload) : ['The specification payload is missing or could not be read.'],
    editable: status === 'draft' && Boolean(payload)
  };
}

function materialView(row: Row): MaterialView | null {
  const id = uuid(row.id);
  const name = text(row.name, 160);
  if (!id || !name) return null;
  const approvalState = typeof row.approval_state === 'string' && materialStates.has(row.approval_state)
    ? row.approval_state : typeof row.approvalState === 'string' && materialStates.has(row.approvalState)
      ? row.approvalState : 'pending';
  const sourceUrl = text(pick(row, 'source_url', 'sourceUrl'), 2048);
  return {
    id,
    projectId: uuid(pick(row, 'project_id', 'projectId')),
    name,
    supplier: text(row.supplier, 120),
    code: text(row.code, 120),
    finish: text(row.finish, 160),
    fireRating: text(pick(row, 'fire_rating', 'fireRating'), 80),
    fireSource: text(pick(row, 'fire_source', 'fireSource'), 300),
    slipRating: text(pick(row, 'slip_rating', 'slipRating'), 80),
    slipSource: text(pick(row, 'slip_source', 'slipSource'), 300),
    careNotes: multiText(pick(row, 'care_notes', 'careNotes'), 2000),
    installationNotes: multiText(pick(row, 'installation_notes', 'installationNotes'), 2000),
    sourceUrl: /^https:\/\//i.test(sourceUrl) ? sourceUrl : '',
    approvalState,
    statusLabel: materialStateLabels[approvalState]
  };
}

function newestFirst(a: PackView, b: PackView): number {
  return b.version - a.version || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

/** Defensive view of specification packs and material records for the screen. */
export function specificationView(
  packsInput: unknown, materialsInput: unknown, _rooms?: unknown
): SpecificationView {
  const packs = (Array.isArray(packsInput) ? packsInput : [])
    .flatMap((entry) => {
      const row = record(entry);
      const view = row ? packView(row) : null;
      return view ? [view] : [];
    })
    .sort(newestFirst)
    .slice(0, 60);
  const materials = (Array.isArray(materialsInput) ? materialsInput : [])
    .flatMap((entry) => {
      const row = record(entry);
      const view = row ? materialView(row) : null;
      return view ? [view] : [];
    })
    .sort((a, b) => Number(b.approvalState === 'approved') - Number(a.approvalState === 'approved')
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, 200);

  const approved = packs.find((pack) => pack.status === 'approved') ?? null;
  const drafts = packs.filter((pack) => pack.status === 'draft');
  const archived = packs.filter((pack) => pack.status === 'superseded');
  const counts = {
    total: packs.length,
    approved: approved ? 1 : 0,
    drafts: drafts.length,
    archived: archived.length,
    materialsTotal: materials.length,
    materialsApproved: materials.filter((item) => item.approvalState === 'approved').length,
    materialsPending: materials.filter((item) => item.approvalState === 'pending').length,
    materialsArchived: materials.filter((item) => item.approvalState === 'archived').length
  };
  return {
    approved,
    drafts,
    archived,
    materials,
    counts,
    empty: packs.length === 0 && materials.length === 0
  };
}
