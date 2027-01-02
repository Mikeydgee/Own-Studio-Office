import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import {
  channelUploadPath, cleanFileName, isChannelUploadPath, isMessageMediaType, messageFile, messageFileCount,
  messageFileLimit, mediaTypeForUpload, slackAttachmentProblem, slackFileMediaType, validateUploadRequests,
  type ChannelFileInput, type ChannelFileProblem, type ChannelUploadMeta, type ChannelUploadRequest,
  type ChannelUploadTicket, type MessageMediaType, type SlackAttachmentRef
} from './channels.ts';
import { attachmentLimit, wordDocument } from './attachment-input.ts';
import { fileBucket } from './intake-files.ts';
import { slackDownloadFile } from './slack.ts';
import { systemClient } from './supabase.ts';

export interface ChannelFileMeta { path: string; name: string; media_type: string; bytes: number }
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const channelFileExpiry = () => new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString();

function channelPath(channelId: string, index: number, file: ChannelFileInput) {
  const nonce = randomUUID();
  return `own/${hash(`channel:${channelId}`)}/${hash(`${nonce}:${index}:${file.name}:${file.mediaType}:${hash(file.content)}`)}`;
}

export async function removeChannelUploads(paths: string[]) {
  if (!paths.length) return;
  await systemClient().storage.from(fileBucket).remove(paths).catch(() => undefined);
}

/** Store validated images, documents and videos in the Desk site storage. */
export async function uploadChannelFiles(channelId: string, files: ChannelFileInput[]): Promise<ChannelFileMeta[]> {
  const db = systemClient();
  const uploaded: { path: string; meta: ChannelFileMeta }[] = [];
  try {
    for (const [index, file] of files.entries()) {
      const path = channelPath(channelId, index, file);
      const { error } = await db.storage.from(fileBucket).upload(path, file.content, {
        contentType: file.mediaType, upsert: false, cacheControl: '0'
      });
      if (error) throw new Error('File storage failed');
      uploaded.push({ path, meta: { path, name: file.name, media_type: file.mediaType, bytes: file.content.length } });
    }
    return uploaded.map(({ meta }) => meta);
  } catch (error) {
    await removeChannelUploads(uploaded.map(({ path }) => path));
    throw error;
  }
}

/** Read the files from a channel message form. Problems are safe notice codes. */
export async function readChannelFiles(form: FormData): Promise<{ files: ChannelFileInput[]; problem: 'toomany' | 'toolarge' | 'badfile' | null }> {
  const entries = form.getAll('files').filter((entry): entry is File => typeof entry === 'object' && entry !== null && typeof entry.arrayBuffer === 'function');
  const present = entries.filter((entry) => entry.size > 0);
  if (present.length > messageFileCount) return { files: [], problem: 'toomany' };
  const files: ChannelFileInput[] = [];
  for (const entry of present) {
    if (entry.size > messageFileLimit) return { files: [], problem: 'toolarge' };
    const media = mediaTypeForUpload(entry.name, entry.type);
    if (!media) return { files: [], problem: 'badfile' };
    const content = Buffer.from(await entry.arrayBuffer());
    const file = messageFile(entry.name, media, content);
    if (!file || file.content.length > messageFileLimit) return { files: [], problem: 'badfile' };
    files.push({ ...file, mediaType: media });
  }
  return { files, problem: null };
}

/**
 * Sign one upload URL per file so the browser sends large images and videos
 * straight to site storage. The Vercel function receives only small metadata,
 * so the 25 MB limit is no longer capped by the function request size.
 */
export async function createChannelUploadTickets(channelId: string, input: ChannelUploadRequest[]): Promise<{ tickets: ChannelUploadTicket[]; problem: ChannelFileProblem | null }> {
  const { files, problem } = validateUploadRequests(input);
  if (problem) return { tickets: [], problem };
  if (!files.length) return { tickets: [], problem: null };
  const db = systemClient();
  const tickets: ChannelUploadTicket[] = [];
  for (const file of files) {
    const path = channelUploadPath(channelId);
    const { data, error } = await db.storage.from(fileBucket).createSignedUploadUrl(path);
    if (error || !data?.signedUrl || !data.token) throw new Error('Upload URL failed');
    tickets.push({
      path, token: data.token, signedUrl: data.signedUrl, name: file.name, media_type: file.media, bytes: file.bytes
    });
  }
  return { tickets, problem: null };
}

/**
 * Check the files the browser uploaded directly, using the channel path prefix
 * and the real file bytes. Only checked files are returned for studio_post_message.
 */
export async function claimChannelUploads(channelId: string, input: unknown): Promise<ChannelUploadMeta[]> {
  if (!Array.isArray(input) || input.length > messageFileCount) throw new Error('Invalid uploads');
  if (!input.length) return [];
  const db = systemClient();
  const validPaths: string[] = [];
  const metas: ChannelUploadMeta[] = [];
  const seen = new Set<string>();
  try {
    for (const raw of input) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid upload');
      const item = raw as Record<string, unknown>;
      const path = item.path;
      if (!isChannelUploadPath(channelId, path) || seen.has(path)) throw new Error('Invalid upload path');
      const name = typeof item.name === 'string' ? cleanFileName(item.name) : '';
      const media = item.media_type;
      const bytes = typeof item.bytes === 'number' && Number.isInteger(item.bytes) ? item.bytes : NaN;
      if (!name || !isMessageMediaType(media) || !Number.isFinite(bytes) || bytes < 1 || bytes > messageFileLimit) {
        throw new Error('Invalid upload metadata');
      }
      seen.add(path);
      validPaths.push(path);
      const { data, error } = await db.storage.from(fileBucket).download(path);
      if (error || !data) throw new Error('Upload missing');
      if (data.size > messageFileLimit) throw new Error('Upload too large');
      const content = Buffer.from(await data.arrayBuffer());
      if (content.length !== bytes) throw new Error('Upload size mismatch');
      const file = messageFile(name, media as MessageMediaType, content);
      if (!file) throw new Error('Invalid upload content');
      metas.push({ path, name: file.name, media_type: media as MessageMediaType, bytes: content.length });
    }
    return metas;
  } catch (error) {
    await removeChannelUploads(validPaths);
    throw error;
  }
}

/** Remove signed uploads that were not attached to a message. */
export async function discardChannelUploads(channelId: string, input: unknown) {
  if (!Array.isArray(input)) return;
  const paths = input.slice(0, messageFileCount + 1).filter((path): path is string => isChannelUploadPath(channelId, path));
  await removeChannelUploads(paths);
}

export type SlackFileRef = SlackAttachmentRef;

/** Download files shared in Slack and upload them to the Desk site storage. */
export async function saveSlackFiles(input: { channelId: string; messageId: string; files: SlackFileRef[] }): Promise<{ saved: ChannelFileMeta[]; skipped: number; unsaved: string[] }> {
  const db = systemClient();
  const saved: ChannelFileMeta[] = [];
  const unsaved: string[] = [];
  let skipped = 0;
  for (const [index, file] of input.files.entries()) {
    const rawName = typeof file.name === 'string' && file.name.trim() ? file.name : 'file';
    const name = cleanFileName(rawName).slice(0, 80) || 'file';
    const problem = slackAttachmentProblem(file, index);
    if (problem) { skipped += 1; unsaved.push(problem); continue; }
    const media = slackFileMediaType(file.mimetype, file.filetype, file.name)!;
    const rawUrl = typeof file.url_private_download === 'string' ? file.url_private_download
      : typeof file.url_private === 'string' ? file.url_private : '';
    if (!rawUrl) { skipped += 1; unsaved.push(`${name} (not available)`); continue; }
    try {
      const content = await slackDownloadFile(rawUrl);
      const valid = messageFile(typeof file.name === 'string' ? file.name : 'slack-file', media, content);
      if (!valid) { skipped += 1; unsaved.push(`${name} (could not be saved)`); continue; }
      const [meta] = await uploadChannelFiles(input.channelId, [valid]);
      const { error } = await db.from('studio_files').insert({
        message_id: input.messageId, intake_key: 'slack', path: meta.path, name: meta.name,
        media_type: meta.media_type, bytes: meta.bytes, expires_at: channelFileExpiry()
      });
      if (error) {
        await removeChannelUploads([meta.path]);
        skipped += 1;
        unsaved.push(`${name} (could not be saved)`);
        continue;
      }
      saved.push(meta);
    } catch {
      skipped += 1;
      unsaved.push(`${name} (could not be saved)`);
    }
  }
  return { saved, skipped, unsaved };
}

/** Read short PDF or Word excerpts from a message's files for an agent reply. */
export async function messageFileExcerpts(messageId: string) {
  const db = systemClient();
  const { data, error } = await db.from('studio_files').select('path,name,media_type').eq('message_id', messageId)
    .in('media_type', ['application/pdf', wordDocument]).order('name').limit(2);
  if (error || !data?.length) return [];
  const { documentExcerpt } = await import('./document-text');
  let remaining = 4000;
  const excerpts: { file: string; text: string }[] = [];
  for (const file of data) {
    if (remaining <= 0) break;
    const { data: body, error: downloadError } = await db.storage.from(fileBucket).download(file.path);
    if (downloadError || !body || body.size > attachmentLimit) continue;
    const text = await documentExcerpt(file.media_type, Buffer.from(await body.arrayBuffer())).catch(() => '');
    if (!text) continue;
    excerpts.push({ file: file.name, text: text.slice(0, remaining) });
    remaining -= text.length;
  }
  return excerpts;
}
