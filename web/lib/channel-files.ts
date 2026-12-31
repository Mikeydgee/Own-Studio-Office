import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { messageFile, messageFileCount, messageFileLimit, mediaTypeForUpload, slackFileMediaType, type ChannelFileInput } from './channels.ts';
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

export interface SlackFileRef {
  name?: unknown; mimetype?: unknown; filetype?: unknown; size?: unknown;
  url_private_download?: unknown; url_private?: unknown; mode?: unknown; is_external?: unknown;
}

/** Download files shared in Slack and upload them to the Desk site storage. */
export async function saveSlackFiles(input: { channelId: string; messageId: string; files: SlackFileRef[] }): Promise<{ saved: ChannelFileMeta[]; skipped: number }> {
  const db = systemClient();
  const saved: ChannelFileMeta[] = [];
  let skipped = 0;
  for (const file of input.files.slice(0, messageFileCount)) {
    if (file.is_external === true || file.mode === 'tombstone' || file.mode === 'hidden_by_limit') { skipped += 1; continue; }
    const media = slackFileMediaType(file.mimetype, file.filetype, file.name);
    const rawUrl = typeof file.url_private_download === 'string' ? file.url_private_download
      : typeof file.url_private === 'string' ? file.url_private : null;
    if (!media || !rawUrl || (typeof file.size === 'number' && file.size > messageFileLimit)) { skipped += 1; continue; }
    try {
      const content = await slackDownloadFile(rawUrl);
      const name = typeof file.name === 'string' ? file.name : 'slack-file';
      const valid = messageFile(name, media, content);
      if (!valid) { skipped += 1; continue; }
      const [meta] = await uploadChannelFiles(input.channelId, [valid]);
      const { error } = await db.from('studio_files').insert({
        message_id: input.messageId, intake_key: 'slack', path: meta.path, name: meta.name,
        media_type: meta.media_type, bytes: meta.bytes, expires_at: channelFileExpiry()
      });
      if (error) {
        await removeChannelUploads([meta.path]);
        skipped += 1;
        continue;
      }
      saved.push(meta);
    } catch {
      skipped += 1;
    }
  }
  if (input.files.length > messageFileCount) skipped += input.files.length - messageFileCount;
  return { saved, skipped };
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
