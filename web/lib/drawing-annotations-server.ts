import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  annotationKinds, sortAnnotations, validAnnotationInput, type AnnotationKind, type DrawingAnnotation
} from './drawing-annotations.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kindSet = new Set<string>(annotationKinds);

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  if (!text || text.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
  return text;
}

function normalise(value: unknown): DrawingAnnotation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const text = cleanText(row.text);
  const problem = validAnnotationInput({ x: row.x, y: row.y, kind: row.kind, text });
  if (problem || !text || typeof row.id !== 'string' || !row.id) return null;
  if (row.status !== 'open' && row.status !== 'resolved') return null;
  return {
    id: row.id,
    x: row.x as number,
    y: row.y as number,
    kind: row.kind as AnnotationKind,
    text,
    status: row.status,
    ...(typeof row.created_at === 'string' ? { created_at: row.created_at } : {})
  };
}

/** Add one numbered mark. Staff and the owner can add marks to a drawing they can read. */
export async function addDrawingAnnotation(db: SupabaseClient, input: {
  drawingFileId: string;
  x: number;
  y: number;
  kind: AnnotationKind;
  text: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!uuidPattern.test(input.drawingFileId)) return { ok: false, error: 'That drawing could not be found.' };
  const problem = validAnnotationInput(input);
  const text = cleanText(input.text);
  if (problem || !text) return { ok: false, error: problem ?? 'Annotation is not valid.' };
  const { data, error } = await db.from('studio_drawing_annotations').insert({
    drawing_file_id: input.drawingFileId,
    x: input.x,
    y: input.y,
    kind: input.kind,
    text,
    status: 'open'
  }).select('id').single();
  if (error || !data) return { ok: false, error: 'The mark could not be saved. Check the drawing and try again.' };
  return { ok: true, id: data.id as string };
}

/** Owner only: edit, resolve or reopen one mark. */
export async function updateDrawingAnnotation(db: SupabaseClient, input: {
  id: string;
  text?: string;
  kind?: AnnotationKind;
  status?: 'open' | 'resolved';
}, owner: boolean): Promise<{ ok: boolean; error?: string }> {
  if (!owner) return { ok: false, error: 'Only the studio owner can change a mark.' };
  if (!uuidPattern.test(input.id)) return { ok: false, error: 'That mark could not be found.' };
  const patch: Record<string, unknown> = {};
  if (input.kind !== undefined) {
    if (!kindSet.has(input.kind)) return { ok: false, error: 'Choose issue, question, check or note.' };
    patch.kind = input.kind;
  }
  if (input.status !== undefined) {
    if (input.status !== 'open' && input.status !== 'resolved') return { ok: false, error: 'Choose open or resolved.' };
    patch.status = input.status;
  }
  if (input.text !== undefined) {
    const text = cleanText(input.text);
    if (!text) return { ok: false, error: 'Enter a note of 1 to 1000 characters without control characters.' };
    patch.text = text;
  }
  if (!Object.keys(patch).length) return { ok: false, error: 'Choose a change to save.' };
  patch.updated_at = new Date().toISOString();
  const { data, error } = await db.from('studio_drawing_annotations').update(patch)
    .eq('id', input.id).select('id').maybeSingle();
  if (error || !data) return { ok: false, error: 'The mark could not be updated.' };
  return { ok: true };
}

/** Owner only: remove one mark. */
export async function deleteDrawingAnnotation(db: SupabaseClient, id: string, owner: boolean): Promise<boolean> {
  if (!owner || !uuidPattern.test(id)) return false;
  const { data, error } = await db.from('studio_drawing_annotations').delete()
    .eq('id', id).select('id').maybeSingle();
  return !error && Boolean(data);
}

/** Bounded read of marks for one drawing. Bad rows are skipped, never thrown. */
export async function listDrawingAnnotations(db: SupabaseClient, drawingFileId: string): Promise<DrawingAnnotation[]> {
  if (!uuidPattern.test(drawingFileId)) return [];
  const { data, error } = await db.from('studio_drawing_annotations')
    .select('id,x,y,kind,text,status,created_at').eq('drawing_file_id', drawingFileId)
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(200);
  if (error || !Array.isArray(data)) return [];
  const rows = data.flatMap((row) => {
    const clean = normalise(row);
    return clean ? [clean] : [];
  });
  return sortAnnotations(rows).slice(0, 200);
}
