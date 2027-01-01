'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { materialFromRow, type MaterialApprovalState, type MaterialInput } from '../../../../lib/materials';
import { specSectionKeys, type SpecSectionKey } from '../../../../lib/specification';
import {
  approveSpecPack, archiveSpecPack, deleteMaterial, generateSpecification, saveMaterial, updateSpecSection
} from '../../../../lib/specification-server';
import { isEnquiryId } from '../../../../lib/studio';

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const page = (project: string, notice: string) => `/projects/${project}/specification?notice=${notice}`;
const approvalStates = new Set<MaterialApprovalState>(['approved', 'pending', 'archived']);

function projectId(form: FormData) {
  const project = field(form, 'project');
  if (!isEnquiryId(project)) redirect('/projects');
  return project;
}

function optionalText(form: FormData, name: string) {
  const value = field(form, name);
  return value || null;
}

export async function generateSpecPackAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const result = await generateSpecification(db, project, { useModel: form.get('useModel') === 'yes' });
  redirect(page(project, result.ok ? 'generated' : 'failed'));
}

export async function updateSpecSectionAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const pack = field(form, 'pack');
  const rawKey = field(form, 'key');
  const key = specSectionKeys.includes(rawKey as SpecSectionKey) ? rawKey as SpecSectionKey : null;
  const body = String(form.get('body') ?? '');
  if (!isEnquiryId(pack) || !key || !body.trim() || body.length > 12000) redirect(page(project, 'invalid'));
  const result = await updateSpecSection(db, { id: pack, key, body });
  redirect(page(project, result.ok ? 'section-saved' : 'failed'));
}

export async function approveSpecPackAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const pack = field(form, 'pack');
  if (!isEnquiryId(pack)) redirect(page(project, 'invalid'));
  const result = await approveSpecPack(db, pack);
  if (result.ok) redirect(page(project, 'approved'));
  redirect(page(project, /only the owner|not be found/i.test(result.error ?? '') ? 'failed' : 'approval-blocked'));
}

export async function archiveSpecPackAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const pack = field(form, 'pack');
  if (!isEnquiryId(pack) || form.get('confirm') !== 'yes') redirect(page(project, 'invalid'));
  const result = await archiveSpecPack(db, pack);
  redirect(page(project, result.ok ? 'archived' : 'failed'));
}

export async function saveMaterialAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const materialId = field(form, 'material');
  if (materialId && !isEnquiryId(materialId)) redirect(page(project, 'invalid'));

  // Quick Approve/Archive forms send only the id and target state. Load the
  // existing record so the full validation still runs before an owner update.
  if (field(form, 'intent') === 'status') {
    const rawState = field(form, 'approval_state');
    if (!materialId || !approvalStates.has(rawState as MaterialApprovalState)) redirect(page(project, 'invalid'));
    const loaded = await db.from('studio_materials').select('*').eq('id', materialId).maybeSingle();
    const existing = loaded.error ? null : materialFromRow(loaded.data);
    if (!existing) redirect(page(project, 'failed'));
    const result = await saveMaterial(db, {
      id: existing.id,
      projectId: existing.projectId,
      name: existing.name,
      supplier: existing.supplier,
      code: existing.code,
      finish: existing.finish,
      fireRating: existing.fireRating,
      fireSource: existing.fireSource,
      slipRating: existing.slipRating,
      slipSource: existing.slipSource,
      careNotes: existing.careNotes,
      installationNotes: existing.installationNotes,
      sourceUrl: existing.sourceUrl,
      approvalState: rawState as MaterialApprovalState
    });
    redirect(page(project, result.ok ? 'material-saved' : 'failed'));
  }

  const rawScope = field(form, 'material_project');
  const materialProject = rawScope ? (isEnquiryId(rawScope) ? rawScope : undefined) : null;
  if (materialProject === undefined) redirect(page(project, 'invalid'));
  const rawState = field(form, 'approval_state');
  if (!approvalStates.has(rawState as MaterialApprovalState)) redirect(page(project, 'invalid'));
  const input: MaterialInput = {
    ...(materialId ? { id: materialId } : {}),
    projectId: materialProject,
    name: field(form, 'name'),
    supplier: optionalText(form, 'supplier'),
    code: optionalText(form, 'code'),
    finish: optionalText(form, 'finish'),
    fireRating: optionalText(form, 'fire_rating'),
    fireSource: optionalText(form, 'fire_source'),
    slipRating: optionalText(form, 'slip_rating'),
    slipSource: optionalText(form, 'slip_source'),
    careNotes: optionalText(form, 'care_notes'),
    installationNotes: optionalText(form, 'installation_notes'),
    sourceUrl: optionalText(form, 'source_url'),
    approvalState: rawState as MaterialApprovalState
  };
  const result = await saveMaterial(db, input);
  redirect(page(project, result.ok ? 'material-saved' : 'failed'));
}

export async function deleteMaterialAction(form: FormData) {
  const { db, owner } = await requireMember();
  const project = projectId(form);
  if (!owner) redirect(page(project, 'denied'));
  const material = field(form, 'material');
  if (!isEnquiryId(material) || form.get('confirm') !== 'yes') redirect(page(project, 'invalid'));
  const deleted = await deleteMaterial(db, material);
  redirect(page(project, deleted ? 'material-deleted' : 'failed'));
}
