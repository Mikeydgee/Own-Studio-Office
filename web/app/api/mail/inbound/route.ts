import { Webhook } from 'svix';
import { inboundConfigured } from '../../../../lib/config';
import { messageId, threadReferences } from '../../../../lib/mail-thread';
import { isEmail } from '../../../../lib/studio';
import { systemClient } from '../../../../lib/supabase';

export const maxDuration = 25;

function bareAddress(value: string) {
  return (value.match(/<([^<>]+)>\s*$/)?.[1] ?? value).trim().toLowerCase();
}

export async function POST(request: Request) {
  if (!inboundConfigured()) return new Response(null, { status: 503 });
  if (Number(request.headers.get('content-length')) > 250_000) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 250_000) return new Response(null, { status: 413 });

  let event: { type?: string; data?: { email_id?: string; to?: string[]; from?: string; subject?: string } };
  try {
    new Webhook(process.env.RESEND_WEBHOOK_SECRET!).verify(raw, {
      'svix-id': request.headers.get('svix-id') ?? '',
      'svix-timestamp': request.headers.get('svix-timestamp') ?? '',
      'svix-signature': request.headers.get('svix-signature') ?? ''
    });
    event = JSON.parse(raw) as typeof event;
  } catch {
    return new Response(null, { status: 401 });
  }
  if (event?.type !== 'email.received') return new Response(null, { status: 204 });
  const payload = event.data;
  if (!payload?.email_id || !/^[\da-f-]{36}$/i.test(payload.email_id) || !Array.isArray(payload.to)) {
    return new Response(null, { status: 400 });
  }
  const recipient = process.env.STUDIO_INBOUND_ADDRESS!.trim().toLowerCase();
  if (!payload.to.some((address) => typeof address === 'string' && bareAddress(address) === recipient)) {
    return new Response(null, { status: 204 });
  }
  const db = systemClient();
  const sourceEvent = `resend:${payload.email_id}`;
  const { data: existing, error: checkError } = await db.from('studio_tasks').select('id').eq('source_event', sourceEvent).maybeSingle();
  if (checkError) return new Response(null, { status: 503 });
  if (existing) return new Response(null, { status: 204 });

  let email: { text?: string; from?: string; subject?: string; message_id?: string; headers?: Record<string, unknown> };
  try {
    const response = await fetch(`https://api.resend.com/emails/receiving/${payload.email_id}`, {
      headers: { authorization: `Bearer ${process.env.RESEND_RECEIVE_API_KEY}` },
      signal: AbortSignal.timeout(12_000)
    });
    if (!response.ok) return new Response(null, { status: 503 });
    email = await response.json();
  } catch {
    return new Response(null, { status: 503 });
  }
  const sender = bareAddress(email.from ?? payload.from ?? '');
  const headers = Object.fromEntries(Object.entries(email.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  const parent = messageId(email.message_id) ?? messageId(headers['message-id']);
  const { error } = await db.from('studio_tasks').upsert({
    title: (email.subject ?? payload.subject ?? '').trim().slice(0, 160) || 'New studio email',
    detail: email.text?.trim().slice(0, 8000) || 'This message has no plain-text part. Review the original in Resend.',
    lane: 'Studio',
    agent: 'pam',
    status: 'review',
    source_email: isEmail(sender) ? sender : null,
    inbound_message_id: parent,
    inbound_references: parent ? threadReferences(headers.references ?? headers['in-reply-to'], parent) : null,
    source_event: sourceEvent
  }, { onConflict: 'source_event', ignoreDuplicates: true });
  // Inbound messages await a staff decision before any content is sent to AI.
  return new Response(null, { status: error ? 503 : 204 });
}
