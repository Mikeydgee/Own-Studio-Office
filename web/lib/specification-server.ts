import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { generateText } from './model.ts';
import {
  cleanMaterialInput, materialFromRow, validateMaterialInput, type MaterialInput, type MaterialRecord
} from './materials.ts';
import {
  buildSpecPack, editSpecSection, parseSpecDraft, parseSpecPayload, specApprovalProblems, specDraftPrompt,
  specSectionKeys, type SpecPackPayload, type SpecSectionKey
} from './specification.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function safeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/configured model cannot read images|vision/i.test(message)) {
    return 'The configured model cannot read images. Choose a vision model such as deepseek-flash.';
  }
  if (/not configured/i.test(message)) return 'AI drafting is not set up yet. The deterministic pack can still be built.';
  if (/budget/i.test(message)) return 'The monthly model limit has been reached. The deterministic pack can still be built.';
  return 'The specification pack could not be built. Check the project sources and try again.';
}

interface ProjectRow {
  id: string; title: string; description?: string | null; rooms?: string[] | null;
  location?: string | null; version?: number | null;
}
interface DrawingRow { id: string; drawing_ref: string; revision: string }
interface RoomRow { id: string; name: string }
interface MeasurementRow { id: string; room_id: string; measurement_key: string; value_mm: number; source_note?: string | null }
interface SourcingRow {
  id: string; room: string; title: string; supplier?: string | null; status?: string; voided_at?: string | null;
}

/**
 * Build a numbered specification draft. The deterministic builder always runs.
 * Optional AI narrative is ignored when the model is missing, over budget or
 * returns invalid output, so a pack can still be produced without a model.
 */
export async function generateSpecification(
  db: SupabaseClient,
  projectId: string,
  options: { useModel?: boolean } = {}
): Promise<{ ok: true; id: string; payload: SpecPackPayload } | { ok: false; error: string }> {
  if (!uuidPattern.test(projectId)) return { ok: false, error: 'Choose a project first.' };
  try {
    const project = await db.from('studio_projects')
      .select('id,title,description,rooms,location,version').eq('id', projectId).maybeSingle();
    if (project.error || !project.data) return { ok: false, error: 'The project could not be opened.' };
    const projectRow = project.data as ProjectRow;

    const [drawings, spaceReview, measurements, rooms, sourcing, materials, latest] = await Promise.all([
      db.from('studio_drawing_issues').select('id,drawing_ref,revision')
        .eq('project_id', projectId).is('voided_at', null)
        .order('issued_on', { ascending: false }).order('id', { ascending: false }).limit(100),
      db.from('studio_space_reviews').select('id,payload,confirmed_at')
        .eq('project_id', projectId).eq('status', 'confirmed')
        .order('confirmed_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle(),
      db.from('studio_project_measurements').select('id,room_id,measurement_key,value_mm,source_note')
        .eq('project_id', projectId).order('verified_at', { ascending: false }).limit(100),
      db.from('studio_project_rooms').select('id,name').eq('project_id', projectId).limit(100),
      db.from('studio_sourcing_items').select('id,room,title,supplier,status,voided_at')
        .eq('project_id', projectId).order('created_at', { ascending: false }).limit(500),
      db.from('studio_materials').select('*')
        .eq('approval_state', 'approved').or(`project_id.eq.${projectId},project_id.is.null`).limit(200),
      db.from('studio_spec_packs').select('version').eq('project_id', projectId)
        .order('version', { ascending: false }).limit(1).maybeSingle()
    ]);
    const coreError = drawings.error || spaceReview.error || measurements.error || rooms.error
      || sourcing.error || materials.error || latest.error;
    if (coreError) return { ok: false, error: 'Some project sources could not be loaded. Try again before building a specification.' };

    const drawingRows = (drawings.data ?? []) as DrawingRow[];
    const measurementRows = (measurements.data ?? []) as MeasurementRow[];
    const roomNames = new Map(((rooms.data ?? []) as RoomRow[]).map((room) => [room.id, room.name]));
    const sourcingRows = ((sourcing.data ?? []) as SourcingRow[]).filter((item) => !item.voided_at);
    const materialRows: MaterialRecord[] = ((materials.data ?? []) as unknown[])
      .map((row) => materialFromRow(row))
      .filter((row): row is MaterialRecord => Boolean(row));
    const latestVersion = Number(record(latest.data)?.version ?? 0);
    const nextVersion = (Number.isFinite(latestVersion) && latestVersion > 0 ? latestVersion : 0) + 1;

    const reviewRow = record(spaceReview.data);
    const reviewPayload = record(reviewRow?.payload);
    const spaceReviewInput = reviewRow && typeof reviewRow.id === 'string' && typeof reviewRow.confirmed_at === 'string'
      ? {
        id: reviewRow.id,
        evidenceSummary: typeof reviewPayload?.evidenceSummary === 'string' ? reviewPayload.evidenceSummary : '',
        directions: reviewPayload?.directions,
        confirmedAt: reviewRow.confirmed_at
      }
      : null;

    const revisionLabel = drawingRows[0]?.revision
      ? `Drawing revision ${drawingRows[0].revision}`
      : `Project version ${projectRow.version ?? 1}`;
    const id = randomUUID();

    let draft: { technicalSpecification?: string; contractorInstallationNotes?: string } | undefined;
    if (options.useModel) {
      try {
        const output = await generateText(
          id,
          specDraftPrompt(),
          JSON.stringify({
            project: {
              title: projectRow.title,
              description: projectRow.description ?? null,
              rooms: projectRow.rooms ?? [],
              location: projectRow.location ?? null,
              version: projectRow.version ?? 1
            },
            revisionLabel,
            drawings: drawingRows.map((drawing) => ({ reference: drawing.drawing_ref, revision: drawing.revision })),
            approvedMaterials: materialRows,
            sourcingItems: sourcingRows.map((item) => ({
              room: item.room, title: item.title, supplier: item.supplier ?? null, status: item.status ?? null
            })),
            measurements: measurementRows.map((row) => ({
              room: roomNames.get(row.room_id) ?? 'Room to confirm',
              metric: row.measurement_key, valueMm: row.value_mm, source: row.source_note ?? null
            }))
          }),
          2200,
          true
        );
        draft = parseSpecDraft(output) ?? undefined;
      } catch {
        // The deterministic pack is the safe fallback when optional drafting fails.
        draft = undefined;
      }
    }

    const payload = buildSpecPack({
      project: {
        id: projectRow.id, title: projectRow.title, description: projectRow.description ?? null,
        rooms: projectRow.rooms ?? [], location: projectRow.location ?? null, version: projectRow.version ?? 1
      },
      revisionLabel,
      drawings: drawingRows.map((drawing) => ({ id: drawing.id, drawingRef: drawing.drawing_ref, revision: drawing.revision })),
      spaceReview: spaceReviewInput,
      measurements: measurementRows.map((row) => ({
        id: row.id,
        room: roomNames.get(row.room_id) ?? 'Room to confirm',
        metric: row.measurement_key,
        valueMm: row.value_mm,
        source: typeof row.source_note === 'string' && row.source_note.trim() ? row.source_note.trim() : 'source to confirm'
      })),
      sourcingItems: sourcingRows.map((item) => ({
        id: item.id, room: item.room, title: item.title, supplier: item.supplier ?? null,
        status: item.status ?? 'proposed', voided_at: item.voided_at ?? null
      })),
      materials: materialRows,
      ...(draft ? { draft } : {}),
      generatedAt: new Date().toISOString()
    });

    const saved = await db.from('studio_spec_packs').insert({
      id,
      project_id: projectId,
      version: nextVersion,
      status: 'draft',
      payload,
      sources: payload.sources
    }).select('id').single();
    if (saved.error || !saved.data) {
      return { ok: false, error: 'The specification draft could not be saved. Only the owner can build a pack, and a new version must not clash.' };
    }
    return { ok: true, id, payload };
  } catch (caught) {
    return { ok: false, error: safeFailure(caught) };
  }
}

/** Owner approval. A draft with missing sources or unresolved assumptions is refused. */
export async function approveSpecPack(db: SupabaseClient, id: string): Promise<{ ok: boolean; error?: string }> {
  if (!uuidPattern.test(id)) return { ok: false, error: 'That specification pack could not be found.' };
  try {
    const loaded = await db.from('studio_spec_packs').select('id,status,payload,project_id').eq('id', id).maybeSingle();
    if (loaded.error || !loaded.data) return { ok: false, error: 'That specification pack could not be found.' };
    const row = loaded.data as { status?: string; payload?: unknown; project_id?: string };
    if (row.status !== 'draft') return { ok: false, error: 'Only a draft specification pack can be approved.' };
    const payload = parseSpecPayload(row.payload, row.project_id);
    if (!payload) return { ok: false, error: 'The specification draft is not valid and cannot be approved.' };
    const problems = specApprovalProblems(payload);
    if (problems.length) return { ok: false, error: `Approval blocked: ${problems.join(' ')}`.slice(0, 500) };
    const approved = await db.rpc('studio_spec_pack_approve', { target: id }).maybeSingle();
    if (approved.error || !approved.data) {
      return { ok: false, error: 'Only the owner can approve a draft specification pack.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'The specification pack could not be approved. Try again.' };
  }
}

/** Owner archive of a draft or approved pack. */
export async function archiveSpecPack(db: SupabaseClient, id: string): Promise<{ ok: boolean; error?: string }> {
  if (!uuidPattern.test(id)) return { ok: false, error: 'That specification pack could not be found.' };
  try {
    const archived = await db.rpc('studio_spec_pack_archive', { target: id }).maybeSingle();
    if (archived.error || archived.data !== true) {
      return { ok: false, error: 'Only the owner can archive a current specification pack.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'The specification pack could not be archived. Try again.' };
  }
}

/** Owner edit of one draft section. */
export async function updateSpecSection(
  db: SupabaseClient, input: { id: string; key: SpecSectionKey; body: string }
): Promise<{ ok: boolean; error?: string }> {
  if (!uuidPattern.test(input.id) || !specSectionKeys.includes(input.key)) {
    return { ok: false, error: 'Choose a specification section and try again.' };
  }
  try {
    const loaded = await db.from('studio_spec_packs').select('id,status,payload,project_id').eq('id', input.id).maybeSingle();
    if (loaded.error || !loaded.data) return { ok: false, error: 'That specification draft could not be found.' };
    const row = loaded.data as { status?: string; payload?: unknown; project_id?: string };
    if (row.status !== 'draft') return { ok: false, error: 'Only a draft section can be edited.' };
    const payload = parseSpecPayload(row.payload, row.project_id);
    if (!payload) return { ok: false, error: 'The specification draft is not valid.' };
    const edited = editSpecSection(payload, input.key, input.body);
    if (!edited) return { ok: false, error: 'Enter section text between 1 and 12,000 characters.' };
    const saved = await db.from('studio_spec_packs')
      .update({ payload: edited, updated_at: new Date().toISOString() })
      .eq('id', input.id).eq('status', 'draft').select('id').maybeSingle();
    if (saved.error || !saved.data) return { ok: false, error: 'Only the owner can edit a draft specification.' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'The section could not be saved. Try again.' };
  }
}

/** Owner create or update of a material record. */
export async function saveMaterial(
  db: SupabaseClient, input: MaterialInput & { id?: string }
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (input.projectId !== null && !uuidPattern.test(input.projectId)) {
    return { ok: false, error: 'Choose a valid project or studio-wide material.' };
  }
  const problems = validateMaterialInput(input);
  if (problems.length) return { ok: false, error: problems.join(' ').slice(0, 400) };
  const clean = cleanMaterialInput(input);
  if (!clean) return { ok: false, error: 'Check the material details and rating sources.' };
  if (clean.id !== undefined && !uuidPattern.test(clean.id)) {
    return { ok: false, error: 'That material record could not be found.' };
  }
  let updatedBy: string | null = null;
  try {
    const user = await db.auth.getUser();
    updatedBy = user.data.user?.id ?? null;
  } catch {
    updatedBy = null;
  }
  const row = {
    project_id: clean.projectId,
    name: clean.name,
    supplier: clean.supplier,
    code: clean.code,
    finish: clean.finish,
    fire_rating: clean.fireRating,
    fire_source: clean.fireSource,
    slip_rating: clean.slipRating,
    slip_source: clean.slipSource,
    care_notes: clean.careNotes,
    installation_notes: clean.installationNotes,
    source_url: clean.sourceUrl,
    approval_state: clean.approvalState,
    updated_by: updatedBy,
    updated_at: new Date().toISOString()
  };
  try {
    if (clean.id) {
      const updated = await db.from('studio_materials').update(row).eq('id', clean.id).select('id').maybeSingle();
      if (updated.error || !updated.data) {
        return { ok: false, error: 'The material could not be saved. Only the owner can change materials.' };
      }
      return { ok: true, id: updated.data.id as string };
    }
    const inserted = await db.from('studio_materials').insert(row).select('id').single();
    if (inserted.error || !inserted.data) {
      return { ok: false, error: 'The material could not be saved. Only the owner can add materials.' };
    }
    return { ok: true, id: inserted.data.id as string };
  } catch {
    return { ok: false, error: 'The material could not be saved. Try again.' };
  }
}

/** Owner delete of a material record. */
export async function deleteMaterial(db: SupabaseClient, id: string): Promise<boolean> {
  if (!uuidPattern.test(id)) return false;
  try {
    const removed = await db.from('studio_materials').delete().eq('id', id).select('id').maybeSingle();
    return !removed.error && Boolean(removed.data);
  } catch {
    return false;
  }
}
