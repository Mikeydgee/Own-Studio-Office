import { workerConfigured } from '../../../lib/config';
import { verifyBriefSignature } from '../../../lib/signed-event';
import { studioDate } from '../../../lib/studio';
import { systemClient } from '../../../lib/supabase';

export const maxDuration = 15;

export async function POST(request: Request) {
  const secret = process.env.STUDIO_BRIEF_WEBHOOK_SECRET;
  if (!workerConfigured() || !secret || secret.length < 32) return new Response(null, { status: 503 });
  if (Number(request.headers.get('content-length')) > 16000) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16000) return new Response(null, { status: 413 });
  if (!verifyBriefSignature(secret, request.headers.get('x-own-timestamp') ?? '', raw, request.headers.get('x-own-signature') ?? '')) {
    return new Response(null, { status: 401 });
  }
  let event: Partial<Record<'eventId' | 'reference' | 'title' | 'summary' | 'reviewBy', unknown>>;
  try {
    event = JSON.parse(raw);
    if (!event || typeof event !== 'object' || Array.isArray(event)) return new Response(null, { status: 400 });
  } catch {
    return new Response(null, { status: 400 });
  }
  const { eventId, reference, title, summary, reviewBy } = event;
  const deadline = typeof reviewBy === 'string' ? studioDate(reviewBy) : null;
  if (typeof eventId !== 'string' || !/^[a-z0-9_-]{1,120}$/i.test(eventId) ||
      typeof reference !== 'string' || !reference.trim() || reference.length > 200 ||
      typeof title !== 'string' || !title.trim() || title.length > 160 ||
      typeof summary !== 'string' || !summary.trim() || summary.length > 8000 ||
      (reviewBy !== undefined && !deadline)) {
    return new Response(null, { status: 400 });
  }
  const { error } = await systemClient().from('studio_tasks').upsert({
    title: title.trim(), detail: summary.trim(), agent: 'pam', lane: 'eDesign',
    due_at: deadline, source_ref: reference.trim(), source_event: `brief:${eventId}`, status: 'review'
  }, { onConflict: 'source_event', ignoreDuplicates: true });
  return new Response(null, { status: error ? 503 : 204 });
}
