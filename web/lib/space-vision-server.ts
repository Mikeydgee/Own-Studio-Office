import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveModelSettings } from './ai-providers.ts';
import { fileBucket } from './intake-files.ts';
import { generateText } from './model.ts';
import { parseSpaceReading, spaceInputLimit, spaceReadingPrompt, type SpaceInputKind, type SpaceReading } from './space-vision.ts';
import { systemClient } from './supabase.ts';
import { cleanImageLabel, visionImageType } from './vision-image.ts';

export interface SpaceUploadCandidate {
  name: string;
  type?: string;
  size?: number;
  content?: Buffer;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}

export type SpaceUploadResult = { ok: true; id: string } | { ok: false; error: string };
export type SpaceReadResult = { ok: true; reading: SpaceReading } | { ok: false; error: string };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const extension: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function cleanFileName(value: unknown) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}/\\]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 180);
}

async function fileBytes(file: SpaceUploadCandidate | File): Promise<Buffer | null> {
  const candidate = file as SpaceUploadCandidate;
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

/** Store one client photo or plan image. Bytes decide the type, never the filename. */
export async function uploadSpaceInput(db: SupabaseClient, input: {
  projectId: string;
  roomId?: string | null;
  kind: SpaceInputKind;
  file: SpaceUploadCandidate | File;
}): Promise<SpaceUploadResult> {
  const { projectId, roomId, kind, file } = input;
  if (!uuidPattern.test(projectId) || (kind !== 'room-photo' && kind !== 'plan')) {
    return { ok: false, error: 'Choose a project and an image kind.' };
  }
  if (roomId && !uuidPattern.test(roomId)) return { ok: false, error: 'Choose a room from this project.' };
  const project = await db.from('studio_projects').select('id').eq('id', projectId).maybeSingle();
  if (project.error || !project.data) return { ok: false, error: 'The project could not be opened.' };
  if (roomId) {
    const room = await db.from('studio_project_rooms').select('id').eq('id', roomId)
      .eq('project_id', projectId).eq('active', true).maybeSingle();
    if (room.error || !room.data) return { ok: false, error: 'That room is not active on this project.' };
  }
  const name = cleanFileName(file.name);
  if (!name) return { ok: false, error: 'Give the image a name and try again.' };
  const bytes = await fileBytes(file);
  if (!bytes || !bytes.length) return { ok: false, error: 'The image is empty.' };
  if (bytes.length > spaceInputLimit) return { ok: false, error: 'Choose an image under 12 MB.' };
  const mediaType = visionImageType(bytes);
  if (!mediaType) return { ok: false, error: 'Use a JPEG, PNG or WebP image.' };
  const id = randomUUID();
  const path = `projects/${projectId}/space/${randomUUID()}.${extension[mediaType]}`;
  const storage = systemClient();
  const { error: uploadError } = await storage.storage.from(fileBucket)
    .upload(path, bytes, { contentType: mediaType, upsert: false, cacheControl: '0' });
  if (uploadError) return { ok: false, error: 'The image could not be stored. Try again.' };
  const { data, error } = await db.from('studio_space_inputs').insert({
    id, project_id: projectId, room_id: roomId || null, kind, file_path: path, name,
    media_type: mediaType, bytes: bytes.length, status: 'uploaded'
  }).select('id').single();
  if (error || !data) {
    await storage.storage.from(fileBucket).remove([path]).catch(() => undefined);
    return { ok: false, error: 'The image could not be saved. Try again.' };
  }
  return { ok: true, id: data.id as string };
}

function safeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/configured model cannot read images|vision/i.test(message)) return 'The configured model cannot read images. Choose a vision model such as deepseek-flash.';
  if (/not configured/i.test(message)) return 'Image reading is not set up yet. Add the model key in Integrations.';
  if (/budget/i.test(message)) return 'The monthly model limit has been reached. Try again next month.';
  return 'The image could not be read. Check the image and try again.';
}

async function recordFailure(db: SupabaseClient, id: string, message: string) {
  await db.from('studio_space_inputs').update({
    status: 'failed', reading_error: message.slice(0, 500), reading_at: new Date().toISOString()
  }).eq('id', id).then(() => undefined, () => undefined);
}

interface SpaceInputRow {
  id: string; project_id: string; room_id: string | null; kind: SpaceInputKind;
  file_path: string; name: string; media_type: string; bytes: number; status: string;
}

/** Run the DeepSeek image reading pass and save the validated reading. */
export async function readSpaceInput(db: SupabaseClient, inputId: string): Promise<SpaceReadResult> {
  if (!uuidPattern.test(inputId)) return { ok: false, error: 'That image could not be found.' };
  const { data, error } = await db.from('studio_space_inputs')
    .select('id,project_id,room_id,kind,file_path,name,media_type,bytes,status')
    .eq('id', inputId).maybeSingle();
  if (error || !data) return { ok: false, error: 'That image could not be found.' };
  const row = data as SpaceInputRow;
  if (row.kind !== 'room-photo' && row.kind !== 'plan') return { ok: false, error: 'That image kind is not supported.' };
  if (row.bytes < 1 || row.bytes > spaceInputLimit) return { ok: false, error: 'That image is too large to read.' };
  const started = await db.from('studio_space_inputs').update({
    status: 'reading', reading_error: null, reading_at: null
  }).eq('id', row.id);
  if (started.error) return { ok: false, error: 'The image status could not be updated.' };
  try {
    const { data: file, error: downloadError } = await systemClient().storage.from(fileBucket).download(row.file_path);
    if (downloadError || !file) throw new Error('image unavailable');
    if (file.size > spaceInputLimit) throw new Error('image too large');
    const content = Buffer.from(await file.arrayBuffer());
    if (!content.length || content.length > spaceInputLimit) throw new Error('image too large');
    const mediaType = visionImageType(content);
    if (!mediaType) throw new Error('unsupported image');
    const settings = resolveModelSettings(process.env);
    const output = await generateText(
      row.id,
      spaceReadingPrompt(row.kind),
      JSON.stringify({
        fileName: row.name, kind: row.kind, projectId: row.project_id, roomId: row.room_id, mediaType
      }),
      1800,
      true,
      [{ mediaType, data: content, label: cleanImageLabel(row.name) }]
    );
    const reading = parseSpaceReading(output, row.kind);
    if (!reading) {
      const message = 'The image reading could not be understood. Try again.';
      await recordFailure(db, row.id, message);
      return { ok: false, error: message };
    }
    const saved = await db.from('studio_space_inputs').update({
      status: 'ready', reading, reading_model: settings?.model ?? null, reading_error: null, reading_at: new Date().toISOString()
    }).eq('id', row.id);
    if (saved.error) return { ok: false, error: 'The image reading could not be saved. Try again.' };
    return { ok: true, reading };
  } catch (caught) {
    const message = safeFailure(caught);
    await recordFailure(db, row.id, message);
    return { ok: false, error: message };
  }
}

/** Owner-only removal. The stored object goes after the row is removed. */
export async function deleteSpaceInput(db: SupabaseClient, inputId: string, owner: boolean): Promise<boolean> {
  if (!owner || !uuidPattern.test(inputId)) return false;
  const { data: row, error } = await db.from('studio_space_inputs').select('id,file_path').eq('id', inputId).maybeSingle();
  if (error || !row) return false;
  const removed = await db.from('studio_space_inputs').delete().eq('id', inputId).select('id').maybeSingle();
  if (removed.error || !removed.data) return false;
  await systemClient().storage.from(fileBucket).remove([row.file_path as string]).catch(() => undefined);
  return true;
}
