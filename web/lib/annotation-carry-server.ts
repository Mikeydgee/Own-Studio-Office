import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { matchAnnotations, type CarryMark } from './annotation-carry.ts';
import type { AnnotationKind } from './drawing-annotations.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AnnotationCarryOutcome {
  ok: boolean;
  carried: number;
  stale: number;
  skippedResolved: number;
  error?: string;
}

interface AnnotationRow {
  id: string;
  x: number;
  y: number;
  kind: AnnotationKind;
  text: string;
  status: 'open' | 'resolved';
  created_at?: string | null;
  carried_from_annotation_id?: string | null;
}

interface CarryRow {
  old_annotation_id: string;
  state: 'carried' | 'stale';
  new_annotation_id: string | null;
}

function toMark(row: AnnotationRow): CarryMark | null {
  if (!row || typeof row.id !== 'string' || !row.id) return null;
  if (typeof row.x !== 'number' || typeof row.y !== 'number') return null;
  if (!['issue', 'question', 'check', 'note'].includes(row.kind)) return null;
  if (typeof row.text !== 'string' || !row.text.trim()) return null;
  if (row.status !== 'open' && row.status !== 'resolved') return null;
  return { id: row.id, x: row.x, y: row.y, kind: row.kind, text: row.text, status: row.status };
}

/**
 * Copy open marks from one revision to a newer drawing revision. Existing
 * marks on the old drawing are never changed. Matched marks are linked as
 * carried; unmatched old open marks are recorded as stale in the carry table.
 * Idempotent for the same target revision.
 */
export async function carryForwardAnnotations(
  db: SupabaseClient,
  fromFileId: string,
  toFileId: string,
  options: { rooms?: string[] } = {}
): Promise<AnnotationCarryOutcome> {
  const empty = { carried: 0, stale: 0, skippedResolved: 0 };
  if (!uuidPattern.test(fromFileId) || !uuidPattern.test(toFileId) || fromFileId.toLowerCase() === toFileId.toLowerCase()) {
    return { ok: false, ...empty, error: 'Choose two different drawing revisions to carry marks forward.' };
  }
  try {
    const files = await db.from('studio_drawing_files')
      .select('id,project_id').in('id', [fromFileId, toFileId]);
    if (files.error || !Array.isArray(files.data) || files.data.length !== 2) {
      return { ok: false, ...empty, error: 'That drawing revision could not be found.' };
    }
    const fromFile = files.data.find((file) => file.id === fromFileId);
    const toFile = files.data.find((file) => file.id === toFileId);
    const projectId = typeof fromFile?.project_id === 'string' ? fromFile.project_id : null;
    if (!fromFile || !toFile || !projectId || toFile.project_id !== projectId) {
      return { ok: false, ...empty, error: 'Both drawing revisions must belong to the same project.' };
    }

    const [fromResult, toResult, carriesResult, roomsResult] = await Promise.all([
      db.from('studio_drawing_annotations')
        .select('id,x,y,kind,text,status,created_at')
        .eq('drawing_file_id', fromFileId)
        .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(500),
      db.from('studio_drawing_annotations')
        .select('id,x,y,kind,text,status,created_at,carried_from_annotation_id')
        .eq('drawing_file_id', toFileId)
        .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(500),
      db.from('studio_annotation_carries')
        .select('old_annotation_id,state,new_annotation_id')
        .eq('to_drawing_file_id', toFileId).limit(1000),
      db.from('studio_project_rooms').select('name').eq('project_id', projectId).limit(100)
    ]);
    if (fromResult.error || toResult.error || carriesResult.error) {
      return { ok: false, ...empty, error: 'Drawing marks could not be loaded for carry-forward.' };
    }

    const oldRows = (Array.isArray(fromResult.data) ? fromResult.data : []) as unknown as AnnotationRow[];
    const targetRows = (Array.isArray(toResult.data) ? toResult.data : []) as unknown as AnnotationRow[];
    const carryRows = (Array.isArray(carriesResult.data) ? carriesResult.data : []) as unknown as CarryRow[];
    const oldMarks = oldRows.map(toMark).filter((mark): mark is CarryMark => Boolean(mark));
    const targetMarks = targetRows.filter((row) => !row.carried_from_annotation_id)
      .map(toMark).filter((mark): mark is CarryMark => Boolean(mark));
    const openTargetMarks = targetMarks.filter((mark) => mark.status === 'open');
    const skippedResolved = oldRows.filter((row) => row.status === 'resolved').length;
    const alreadyCarried = new Set(carryRows.map((row) => row.old_annotation_id).filter(Boolean));
    const roomLabels = [
      ...(Array.isArray(options.rooms) ? options.rooms : []),
      ...(Array.isArray(roomsResult.data) ? roomsResult.data : [])
        .map((room) => typeof room?.name === 'string' ? room.name.trim() : '')
    ].filter((name, index, all) => Boolean(name) && all.indexOf(name) === index).slice(0, 100);

    const openOldMarks = oldMarks.filter((mark) => mark.status === 'open' && !alreadyCarried.has(mark.id));
    // A freshly uploaded revision starts with no marks. Copy every open old
    // mark at the same grid position so the reviewer sees it on the new sheet.
    // When the new revision already has marks, use the nearby-room / kind /
    // similar-text matcher and record unmatched old marks as stale.
    const result = openTargetMarks.length === 0
      ? { matches: openOldMarks.map((mark) => ({ oldId: mark.id, newId: '', score: 1 })), stale: [], skippedResolved: [] }
      : matchAnnotations(oldMarks, openTargetMarks, {
        roomLabels,
        alreadyCarriedOldIds: [...alreadyCarried]
      });
    const matches = Array.isArray(result.matches) ? result.matches : [];
    const staleIds = Array.isArray(result.stale) ? result.stale : [];
    const oldById = new Map(oldRows.map((row) => [row.id, row]));
    const targetById = new Map(targetRows.map((row) => [row.id, row]));
    const createdAnnotationIds: string[] = [];
    let carried = 0;
    let stale = 0;

    for (const match of matches) {
      const oldId = match.oldId;
      const oldRow = oldById.get(oldId);
      if (!oldRow || alreadyCarried.has(oldId) || oldRow.status !== 'open') continue;
      const score = typeof match.score === 'number' && Number.isFinite(match.score)
        ? Math.min(1, Math.max(0, match.score)) : 0;
      let newAnnotationId = match.newId;
      const existingTarget = newAnnotationId ? targetById.get(newAnnotationId) : undefined;
      if (existingTarget) {
        // A matching mark already exists on the new revision. Link it without touching its position or text.
        const linked = await db.from('studio_drawing_annotations').update({
          carried_from_annotation_id: oldId, carry_state: 'carried', updated_at: new Date().toISOString()
        }).eq('id', existingTarget.id).select('id').maybeSingle();
        if (linked.error || !linked.data) {
          await cleanupCreatedAnnotations(db, createdAnnotationIds);
          return { ok: false, ...empty, error: 'Marks could not be carried forward.' };
        }
      } else {
        const inserted = await db.from('studio_drawing_annotations').insert({
          drawing_file_id: toFileId,
          x: oldRow.x,
          y: oldRow.y,
          kind: oldRow.kind,
          text: oldRow.text,
          status: 'open',
          carried_from_annotation_id: oldId,
          carry_state: 'carried'
        }).select('id').single();
        if (inserted.error || !inserted.data) {
          await cleanupCreatedAnnotations(db, createdAnnotationIds);
          return { ok: false, ...empty, error: 'Marks could not be carried forward.' };
        }
        newAnnotationId = inserted.data.id as string;
        createdAnnotationIds.push(newAnnotationId);
      }
      const carryInserted = await db.from('studio_annotation_carries').insert({
        project_id: projectId,
        from_drawing_file_id: fromFileId,
        to_drawing_file_id: toFileId,
        old_annotation_id: oldId,
        new_annotation_id: newAnnotationId,
        state: 'carried',
        score
      }).select('id').maybeSingle();
      if (carryInserted.error || !carryInserted.data) {
        await cleanupCreatedAnnotations(db, createdAnnotationIds);
        return { ok: false, ...empty, error: 'Marks could not be carried forward.' };
      }
      alreadyCarried.add(oldId);
      carried += 1;
    }

    for (const oldId of staleIds) {
      const oldRow = oldById.get(oldId);
      if (!oldRow || oldRow.status !== 'open' || alreadyCarried.has(oldId)) continue;
      const existingStale = carryRows.some((row) => row.old_annotation_id === oldId);
      if (existingStale) continue;
      const inserted = await db.from('studio_annotation_carries').upsert({
        project_id: projectId,
        from_drawing_file_id: fromFileId,
        to_drawing_file_id: toFileId,
        old_annotation_id: oldId,
        new_annotation_id: null,
        state: 'stale',
        score: 0
      }, { onConflict: 'old_annotation_id,to_drawing_file_id', ignoreDuplicates: true }).select('id').maybeSingle();
      if (inserted.error && !/duplicate|unique/i.test(inserted.error.message)) {
        return { ok: false, ...empty, carried, stale, error: 'Stale marks could not be recorded.' };
      }
      alreadyCarried.add(oldId);
      stale += 1;
    }

    return { ok: true, carried, stale, skippedResolved };
  } catch {
    return { ok: false, ...empty, error: 'Marks could not be carried forward. Try again.' };
  }
}

async function cleanupCreatedAnnotations(db: SupabaseClient, ids: string[]) {
  if (!ids.length) return;
  await db.from('studio_drawing_annotations').delete().in('id', ids).then(() => undefined, () => undefined);
}

/**
 * Called after a new drawing revision check completes. Finds the previous
 * uploaded revision for the same drawing reference and carries open marks.
 */
export async function carryForwardForNewRevision(
  db: SupabaseClient, newFileId: string
): Promise<{ carried: number; stale: number }> {
  const none = { carried: 0, stale: 0 };
  if (!uuidPattern.test(newFileId)) return none;
  try {
    const current = await db.from('studio_drawing_files')
      .select('id,project_id,drawing_issue_id,created_at').eq('id', newFileId).maybeSingle();
    if (current.error || !current.data) return none;
    const projectId = current.data.project_id as string;
    const issueId = current.data.drawing_issue_id as string;
    const issue = await db.from('studio_drawing_issues')
      .select('id,drawing_ref').eq('id', issueId).eq('project_id', projectId).maybeSingle();
    if (issue.error || !issue.data || typeof issue.data.drawing_ref !== 'string') return none;
    const drawingRef = issue.data.drawing_ref;
    const others = await db.from('studio_drawing_files')
      .select('id,drawing_issue_id,created_at').eq('project_id', projectId)
      .neq('id', newFileId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100);
    if (others.error || !Array.isArray(others.data) || !others.data.length) return none;
    const otherIssueIds = [...new Set(others.data.map((row) => row.drawing_issue_id).filter((id): id is string => typeof id === 'string'))];
    if (!otherIssueIds.length) return none;
    const otherIssues = await db.from('studio_drawing_issues')
      .select('id,drawing_ref').in('id', otherIssueIds).eq('project_id', projectId).limit(200);
    if (otherIssues.error) return none;
    const sameRef = new Set((otherIssues.data ?? [])
      .filter((row) => row.drawing_ref === drawingRef && row.id !== issueId)
      .map((row) => row.id));
    const previous = others.data.find((row) => sameRef.has(row.drawing_issue_id));
    if (!previous || typeof previous.id !== 'string') return none;
    const result = await carryForwardAnnotations(db, previous.id, newFileId);
    return result.ok ? { carried: result.carried, stale: result.stale } : none;
  } catch {
    return none;
  }
}

/** Bounded counts for the drawings screen and revision panel. */
export async function readAnnotationCarrySummary(
  db: SupabaseClient, projectId: string
): Promise<{ ok: boolean; carried: number; stale: number; error?: string }> {
  if (!uuidPattern.test(projectId)) return { ok: false, carried: 0, stale: 0, error: 'Choose a project first.' };
  try {
    const { data, error } = await db.from('studio_annotation_carries')
      .select('id,state').eq('project_id', projectId).limit(2000);
    if (error) return { ok: false, carried: 0, stale: 0, error: 'Carry-forward records could not be loaded.' };
    const rows = Array.isArray(data) ? data : [];
    return {
      ok: true,
      carried: rows.filter((row) => row.state === 'carried').length,
      stale: rows.filter((row) => row.state === 'stale').length
    };
  } catch {
    return { ok: false, carried: 0, stale: 0, error: 'Carry-forward records could not be loaded.' };
  }
}
