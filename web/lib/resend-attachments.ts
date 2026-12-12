import 'server-only';
import { allowedMedia, attachmentCount, attachmentLimit, inputFile, limitedBody, type IntakeFile } from './attachment-input';
import { resendReceivingKey } from './config.ts';

export async function resendAttachments(emailId: string): Promise<{ files: IntakeFile[]; skipped: boolean }> {
  const key = resendReceivingKey();
  if (!key) throw new Error('Receiving key unavailable');
  const listed = await fetch(`https://api.resend.com/emails/receiving/${emailId}/attachments?limit=${attachmentCount}`, {
    headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000)
  });
  if (!listed.ok) throw new Error('Attachment metadata unavailable');
  const list = await listed.json() as { data?: Array<{ filename: string; content_type: string; download_url: string; size: number }>; has_more?: boolean };
  if (!Array.isArray(list.data)) throw new Error('Attachment list unavailable');
  const selection = list.data.slice(0, attachmentCount);
  let remaining = attachmentLimit;
  const candidates = selection.map((file) => {
    if (!allowedMedia.has(file.content_type) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > remaining) return null;
    const url = new URL(file.download_url);
    if (url.protocol !== 'https:' || url.hostname !== 'cdn.resend.app' || url.port || url.username || url.password) return null;
    remaining -= file.size;
    return { file, url };
  });
  const results = await Promise.all(candidates.map(async (candidate) => {
    if (!candidate) return null;
    const { file, url } = candidate;
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Attachment download failed');
    const body = await limitedBody(response.body, file.size);
    return body?.length === file.size ? inputFile(file.filename, file.content_type, body) : null;
  }));
  return { files: results.filter((file) => file !== null), skipped: Boolean(list.has_more) || results.some((file) => !file) };
}
