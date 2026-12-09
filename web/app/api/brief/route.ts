import { workerConfigured } from '../../../lib/config';
import { verifyBriefSignature } from '../../../lib/signed-event';
import { attachmentCount, attachmentLimit, inputFile, limitedBody, type IntakeFile } from '../../../lib/attachment-input';
import { receivedIntake, saveIntake } from '../../../lib/intake-files';
import { studioDate } from '../../../lib/studio';

export const maxDuration = 30;
const bodyLimit = Math.ceil(attachmentLimit / 3) * 4 + 16000;

export async function POST(request: Request) {
  const secret = process.env.STUDIO_BRIEF_WEBHOOK_SECRET;
  if (!workerConfigured() || !secret || secret.length < 32) return new Response(null, { status: 503 });
  if (Number(request.headers.get('content-length')) > bodyLimit) return new Response(null, { status: 413 });
  const body = await limitedBody(request.body, bodyLimit);
  if (!body) return new Response(null, { status: 413 });
  const raw = body.toString('utf8');
  if (!body.equals(Buffer.from(raw))) return new Response(null, { status: 400 });
  if (!verifyBriefSignature(secret, request.headers.get('x-own-timestamp') ?? '', raw, request.headers.get('x-own-signature') ?? '')) {
    return new Response(null, { status: 401 });
  }
  let event: Partial<Record<'eventId' | 'reference' | 'title' | 'summary' | 'reviewBy' | 'attachments', unknown>>;
  try {
    event = JSON.parse(raw);
    if (!event || typeof event !== 'object' || Array.isArray(event)) return new Response(null, { status: 400 });
  } catch {
    return new Response(null, { status: 400 });
  }
  const { eventId, reference, title, summary, reviewBy, attachments } = event;
  const deadline = typeof reviewBy === 'string' ? studioDate(reviewBy) : null;
  if (typeof eventId !== 'string' || !/^[a-z0-9_-]{1,120}$/i.test(eventId) ||
      typeof reference !== 'string' || !reference.trim() || reference.length > 200 ||
      typeof title !== 'string' || !title.trim() || title.length > 160 ||
      typeof summary !== 'string' || !summary.trim() || summary.length > 8000 ||
      (reviewBy !== undefined && !deadline)) {
    return new Response(null, { status: 400 });
  }
  if (attachments !== undefined && (!Array.isArray(attachments) || attachments.length > attachmentCount)) return new Response(null, { status: 400 });
  const files: IntakeFile[] = [];
  let size = 0;
  for (const item of attachments ?? []) {
    if (!item || typeof item.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.base64) || item.base64.length % 4 !== 0) {
      return new Response(null, { status: 400 });
    }
    const bytes = Buffer.from(item.base64, 'base64');
    size += bytes.length;
    if (size > attachmentLimit) return new Response(null, { status: 413 });
    const file = inputFile(item.name, item.mediaType, bytes);
    if (!file) return new Response(null, { status: 415 });
    files.push(file);
  }
  const sourceEvent = `brief:${eventId}`;
  try {
    if (!await receivedIntake(sourceEvent)) await saveIntake({ title: title.trim(), detail: summary.trim(), lane: 'eDesign',
      due_at: deadline, source_ref: reference.trim(), source_event: sourceEvent }, files);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
