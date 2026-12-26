import 'server-only';
import { randomUUID } from 'node:crypto';
import { fileBucket } from './intake-files';
import { systemClient } from './supabase';
import {
  isProjectPhotoType, projectPhotoExtension, projectPhotoLimit, projectPhotoPath, projectPhotoSignature
} from './project-image';

export type ProjectPhotoUpload = { ok: true; path: string } | { ok: false; reason: 'invalid' | 'failed' };

export function hasProjectPhotoFile(file: FormDataEntryValue | null): file is File {
  return typeof File !== 'undefined' && file instanceof File && file.size > 0;
}

/** Validate the uploaded photo, then store it in the private studio-files bucket. */
export async function storeProjectPhoto(project: string, file: FormDataEntryValue | null): Promise<ProjectPhotoUpload> {
  if (!hasProjectPhotoFile(file) || file.size > projectPhotoLimit || !isProjectPhotoType(file.type)) {
    return { ok: false, reason: 'invalid' };
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!bytes.length || bytes.length > projectPhotoLimit || !projectPhotoSignature(file.type, bytes)) {
    return { ok: false, reason: 'invalid' };
  }
  const path = `projects/${project}/${randomUUID()}.${projectPhotoExtension[file.type]}`;
  const { error } = await systemClient().storage.from(fileBucket).upload(path, bytes, {
    contentType: file.type, upsert: false, cacheControl: '3600'
  });
  if (error) return { ok: false, reason: 'failed' };
  return { ok: true, path };
}

/** Remove an old project photo. A storage failure must not undo a saved record. */
export async function removeProjectPhoto(path?: string | null) {
  if (!path || !projectPhotoPath.test(path)) return;
  await systemClient().storage.from(fileBucket).remove([path]).catch(() => undefined);
}
