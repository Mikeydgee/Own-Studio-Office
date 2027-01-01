export type MaterialApprovalState = 'approved' | 'pending' | 'archived';

export interface MaterialRecord {
  id: string;
  projectId: string | null;
  name: string;
  supplier: string | null;
  code: string | null;
  finish: string | null;
  fireRating: string | null;
  fireSource: string | null;
  slipRating: string | null;
  slipSource: string | null;
  careNotes: string | null;
  installationNotes: string | null;
  sourceUrl: string | null;
  approvalState: MaterialApprovalState;
}

export interface MaterialInput {
  id?: string;
  projectId: string | null;
  name: string;
  supplier: string | null;
  code: string | null;
  finish: string | null;
  fireRating: string | null;
  fireSource: string | null;
  slipRating: string | null;
  slipSource: string | null;
  careNotes: string | null;
  installationNotes: string | null;
  sourceUrl: string | null;
  approvalState: MaterialApprovalState;
}

const controlCharacters = /[\u0000-\u001f\u007f]/;
const approvalStates = new Set<string>(['approved', 'pending', 'archived']);

function nullableText(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const clean = value.trim();
  if (!clean) return null;
  if (clean.length > max || controlCharacters.test(clean)) return undefined;
  return clean;
}

function validSourceUrl(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const clean = value.trim();
  if (!clean) return null;
  if (clean.length > 2048 || controlCharacters.test(clean)) return undefined;
  try {
    const url = new URL(clean);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return undefined;
    return clean;
  } catch {
    return undefined;
  }
}

/** Validate a material record before save. Returns plain, specific problems. */
export function validateMaterialInput(input: MaterialInput): string[] {
  const problems: string[] = [];
  if (!input || typeof input !== 'object') return ['The material is missing.'];
  if (input.id !== undefined && (typeof input.id !== 'string' || !input.id.trim() || input.id.length > 80)) {
    problems.push('The material id is not valid.');
  }
  if (input.projectId !== null && (typeof input.projectId !== 'string' || !input.projectId.trim() || input.projectId.length > 80)) {
    problems.push('The project id is not valid.');
  }
  if (typeof input.name !== 'string' || input.name.trim().length < 1 || input.name.trim().length > 160 || controlCharacters.test(input.name)) {
    problems.push('Name must be 1 to 160 characters without control characters.');
  }
  if (!approvalStates.has(input.approvalState)) problems.push('Choose a valid approval state.');

  const fields: [keyof MaterialInput, string, number][] = [
    ['supplier', 'Supplier', 120],
    ['code', 'Product code', 120],
    ['finish', 'Finish', 160],
    ['fireRating', 'Fire rating', 80],
    ['fireSource', 'Fire rating source', 300],
    ['slipRating', 'Slip rating', 80],
    ['slipSource', 'Slip rating source', 300],
    ['careNotes', 'Care notes', 2000],
    ['installationNotes', 'Installation notes', 2000]
  ];
  for (const [key, label, max] of fields) {
    if (nullableText(input[key], max) === undefined) {
      problems.push(`${label} must be ${max} characters or fewer without control characters.`);
    }
  }
  if (validSourceUrl(input.sourceUrl) === undefined) {
    problems.push('Source link must be a valid HTTPS address of 2048 characters or fewer.');
  }

  const fireRating = nullableText(input.fireRating, 80);
  const fireSource = nullableText(input.fireSource, 300);
  const slipRating = nullableText(input.slipRating, 80);
  const slipSource = nullableText(input.slipSource, 300);
  if (fireRating && !fireSource) problems.push('Add a source for the fire rating.');
  if (slipRating && !slipSource) problems.push('Add a source for the slip rating.');
  return problems;
}

/** Return a clean input, or null when any validation problem remains. */
export function cleanMaterialInput(input: MaterialInput): MaterialInput | null {
  if (validateMaterialInput(input).length) return null;
  return {
    ...(input.id !== undefined ? { id: input.id.trim() } : {}),
    projectId: input.projectId === null ? null : input.projectId.trim(),
    name: input.name.trim(),
    supplier: nullableText(input.supplier, 120) ?? null,
    code: nullableText(input.code, 120) ?? null,
    finish: nullableText(input.finish, 160) ?? null,
    fireRating: nullableText(input.fireRating, 80) ?? null,
    fireSource: nullableText(input.fireSource, 300) ?? null,
    slipRating: nullableText(input.slipRating, 80) ?? null,
    slipSource: nullableText(input.slipSource, 300) ?? null,
    careNotes: nullableText(input.careNotes, 2000) ?? null,
    installationNotes: nullableText(input.installationNotes, 2000) ?? null,
    sourceUrl: validSourceUrl(input.sourceUrl) ?? null,
    approvalState: input.approvalState
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function rowText(row: Record<string, unknown>, key: string, max: number): string | null | undefined {
  if (!(key in row) && key === 'project_id') return null;
  return nullableText(row[key], max);
}

/** Map an untrusted database row to a material record. Invalid rows become null. */
export function materialFromRow(value: unknown): MaterialRecord | null {
  const row = record(value);
  if (!row) return null;
  const id = typeof row.id === 'string' ? row.id.trim() : '';
  const name = nullableText(row.name, 160);
  const approvalState = typeof row.approval_state === 'string' && approvalStates.has(row.approval_state)
    ? row.approval_state as MaterialApprovalState : null;
  if (!id || !name || !approvalState) return null;
  const projectId = row.project_id === null || row.project_id === undefined
    ? null : (typeof row.project_id === 'string' && row.project_id.trim() ? row.project_id.trim() : null);
  const fields = {
    supplier: rowText(row, 'supplier', 120),
    code: rowText(row, 'code', 120),
    finish: rowText(row, 'finish', 160),
    fireRating: rowText(row, 'fire_rating', 80),
    fireSource: rowText(row, 'fire_source', 300),
    slipRating: rowText(row, 'slip_rating', 80),
    slipSource: rowText(row, 'slip_source', 300),
    careNotes: rowText(row, 'care_notes', 2000),
    installationNotes: rowText(row, 'installation_notes', 2000),
    sourceUrl: validSourceUrl(row.source_url)
  };
  if (Object.values(fields).some((field) => field === undefined)) return null;
  return {
    id,
    projectId,
    name,
    supplier: fields.supplier ?? null,
    code: fields.code ?? null,
    finish: fields.finish ?? null,
    fireRating: fields.fireRating ?? null,
    fireSource: fields.fireSource ?? null,
    slipRating: fields.slipRating ?? null,
    slipSource: fields.slipSource ?? null,
    careNotes: fields.careNotes ?? null,
    installationNotes: fields.installationNotes ?? null,
    sourceUrl: fields.sourceUrl ?? null,
    approvalState
  };
}
