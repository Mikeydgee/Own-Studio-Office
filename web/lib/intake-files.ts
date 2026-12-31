import 'server-only';
import { createHash } from 'node:crypto';
import { attachmentLimit, wordDocument, type IntakeFile } from './attachment-input.ts';
import { systemClient } from './supabase.ts';

export const fileBucket = 'studio-files';
export interface StudioFile { id: string; name: string; media_type: string; bytes: number }
const hash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

export async function receivedIntake(sourceEvent: string) {
  const { data, error } = await systemClient().from('studio_intake_receipts').select('source_event').eq('source_event', sourceEvent).maybeSingle();
  if (error) throw new Error('Intake receipt check failed');
  return Boolean(data);
}

export async function saveIntake(entry: { source_event: string; title: string; detail: string; lane: string; [key: string]: unknown }, files: IntakeFile[]) {
  const db = systemClient();
  const paths: string[] = [];
  for (const [index, file] of files.entries()) {
    const path = `own/${hash(entry.source_event)}/${hash(`${index}:${file.name}:${file.mediaType}:${hash(file.content)}`)}`;
    const { error: stageError } = await db.from('studio_files').upsert({ path, intake_key: entry.source_event, name: file.name,
      media_type: file.mediaType, bytes: file.content.length }, { onConflict: 'path', ignoreDuplicates: true });
    if (stageError) throw new Error('File staging failed');
    const { error } = await db.storage.from(fileBucket).upload(path, file.content, { contentType: file.mediaType, upsert: false, cacheControl: '0' });
    if (error && !('statusCode' in error && Number(error.statusCode) === 409)) throw new Error('File storage failed');
    paths.push(path);
  }
  const { error } = await db.rpc('studio_finish_intake', { entry, paths });
  if (error) throw new Error('Intake could not be saved');
}

export async function removeExpiredFiles() {
  const db = systemClient();
  const now = new Date().toISOString();
  const { data, error } = await db.from('studio_files').select('id,path').lte('expires_at', now).order('expires_at').limit(50);
  if (error) throw new Error('File expiry could not be checked');
  if (!data.length) return 0;
  const { error: storageError } = await db.storage.from(fileBucket).remove(data.map((file) => file.path));
  if (storageError) throw new Error('Expired files could not be removed');
  const { error: recordError } = await db.from('studio_files').delete().in('id', data.map((file) => file.id)).lte('expires_at', now);
  if (recordError) throw new Error('Expired file list could not be cleared');
  return data.length;
}

export async function taskFileExcerpts(task: string) {
  const db = systemClient();
  const { data, error } = await db.from('studio_files').select('id,path,name,media_type').eq('task_id', task)
    .gt('expires_at', new Date().toISOString()).in('media_type', ['application/pdf', wordDocument]).limit(5);
  if (error) throw new Error('Attachment list unavailable');
  if (!data.length) return [];
  const { documentExcerpt } = await import('./document-text');
  let remaining = 4500;
  const excerpts = [];
  for (const file of data) {
    if (remaining <= 0) break;
    const { data: body, error: downloadError } = await db.storage.from(fileBucket).download(file.path);
    if (downloadError || !body || body.size > attachmentLimit) continue;
    const text = await documentExcerpt(file.media_type, Buffer.from(await body.arrayBuffer())).catch(() => '');
    if (!text) continue;
    excerpts.push({ id: file.id as string, file: file.name, text: text.slice(0, remaining) });
    remaining -= text.length;
  }
  return excerpts;
}
