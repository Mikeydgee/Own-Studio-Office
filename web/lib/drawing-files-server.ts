import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fileBucket } from './intake-files.ts';
import { cleanDrawingName, drawingExtensions, drawingFileLimit, drawingFileType } from './drawing-files.ts';
import { systemClient } from './supabase.ts';

export interface DrawingUploadCandidate {
  name: string;
  type?: string;
  size?: number;
  content?: Buffer;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}

export type DrawingUploadResult = { ok: true; id: string } | { ok: false; error: string };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fileBytes(file: DrawingUploadCandidate | File): Promise<Buffer | null> {
  const candidate = file as DrawingUploadCandidate;
  if (Buffer.isBuffer(candidate.content)) return candidate.content;
  if (typeof candidate.arrayBuffer === 'function') {
    try {
      return Buffer.from(await candidate.arrayBuffer());
    } catch {
      return null;
    }
  }
  return null;
}

/** Store one drawing file against an active drawing issue on the project. */
export async function uploadDrawingFile(db: SupabaseClient, input: {
  projectId: string;
  drawingIssueId: string;
  file: DrawingUploadCandidate | File;
}): Promise<DrawingUploadResult> {
  const { projectId, drawingIssueId, file } = input;
  if (!uuidPattern.test(projectId) || !uuidPattern.test(drawingIssueId)) {
    return { ok: false, error: 'Choose a project and drawing issue first.' };
  }
  const issue = await db.from('studio_drawing_issues').select('id,revision,voided_at')
    .eq('id', drawingIssueId).eq('project_id', projectId).maybeSingle();
  if (issue.error || !issue.data) return { ok: false, error: 'That drawing issue could not be found on this project.' };
  if (issue.data.voided_at) return { ok: false, error: 'That drawing issue was marked as recorded in error.' };
  const revision = typeof issue.data.revision === 'string' ? issue.data.revision.trim() : '';
  if (!revision) return { ok: false, error: 'That drawing issue has no revision.' };
  const name = cleanDrawingName(file.name);
  if (!name) return { ok: false, error: 'Give the drawing a name and try again.' };
  const bytes = await fileBytes(file);
  if (!bytes || !bytes.length) return { ok: false, error: 'The drawing file is empty.' };
  if (bytes.length > drawingFileLimit) return { ok: false, error: 'Choose a drawing file under 25 MB.' };
  const mediaType = drawingFileType(bytes);
  if (!mediaType) return { ok: false, error: 'Use a PDF, JPEG, PNG or WebP drawing file.' };
  const id = randomUUID();
  const projectPath = projectId.toLowerCase();
  const path = `drawings/${projectPath}/${randomUUID()}.${drawingExtensions[mediaType]}`;
  const storage = systemClient();
  const { error: uploadError } = await storage.storage.from(fileBucket)
    .upload(path, bytes, { contentType: mediaType, upsert: false, cacheControl: '0' });
  if (uploadError) return { ok: false, error: 'The drawing could not be stored. Try again.' };
  const { data, error } = await db.from('studio_drawing_files').insert({
    id, project_id: projectPath, drawing_issue_id: drawingIssueId, revision, file_path: path, name,
    media_type: mediaType, bytes: bytes.length, check_status: 'unchecked'
  }).select('id').single();
  if (error || !data) {
    await storage.storage.from(fileBucket).remove([path]).catch(() => undefined);
    return { ok: false, error: 'The drawing could not be saved. Only the studio owner can upload drawings.' };
  }
  return { ok: true, id: data.id as string };
}

/** Owner-only removal. The stored object goes after the row is removed. */
export async function deleteDrawingFile(db: SupabaseClient, fileId: string, owner: boolean): Promise<boolean> {
  if (!owner || !uuidPattern.test(fileId)) return false;
  const { data: row, error } = await db.from('studio_drawing_files').select('id,file_path').eq('id', fileId).maybeSingle();
  if (error || !row) return false;
  const removed = await db.from('studio_drawing_files').delete().eq('id', fileId).select('id').maybeSingle();
  if (removed.error || !removed.data) return false;
  await systemClient().storage.from(fileBucket).remove([row.file_path as string]).catch(() => undefined);
  return true;
}
