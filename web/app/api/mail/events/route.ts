import { Webhook } from 'svix';
import { resendEventsConfigured } from '../../../../lib/config';
import { deliveryStatus, eventAddresses, eventAt, suppressionDetail, type ResendEvent } from '../../../../lib/mail-events';
import { systemClient } from '../../../../lib/supabase';

export const maxDuration = 25;

export async function POST(request: Request) {
  if (!resendEventsConfigured()) return new Response(null, { status: 503 });
  if (Number(request.headers.get('content-length')) > 100_000) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 100_000) return new Response(null, { status: 413 });

  let event: ResendEvent;
  try {
    new Webhook(process.env.RESEND_EVENTS_WEBHOOK_SECRET!).verify(raw, {
      'svix-id': request.headers.get('svix-id') ?? '',
      'svix-timestamp': request.headers.get('svix-timestamp') ?? '',
      'svix-signature': request.headers.get('svix-signature') ?? ''
    });
    event = JSON.parse(raw) as ResendEvent;
  } catch {
    return new Response(null, { status: 401 });
  }

  const type = typeof event.type === 'string' ? event.type : '';
  const status = deliveryStatus(type);
  if (!status) return new Response(null, { status: 204 });
  const providerId = typeof event.data?.email_id === 'string' ? event.data.email_id : '';
  if (!/^[\da-f-]{36}$/i.test(providerId)) return new Response(null, { status: 400 });

  const db = systemClient();
  const { data: row, error } = await db.from('studio_outbox')
    .select('id,recipient').eq('provider_id', providerId).maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (!row) return new Response(null, { status: 204 });

  const at = eventAt(event.created_at);
  const { error: updateError } = await db.from('studio_outbox')
    .update({ delivery_status: status, delivery_event_at: at }).eq('id', row.id);
  if (updateError) return new Response(null, { status: 503 });

  if (status === 'bounced' || status === 'complained') {
    const detail = suppressionDetail(event, status);
    for (const address of eventAddresses(event, row.recipient)) {
      const { error: suppressionError } = await db.from('studio_email_suppressions').upsert({
        address,
        reason: status === 'bounced' ? 'bounced' : 'complained',
        provider_id: providerId,
        detail,
        updated_at: at
      }, { onConflict: 'address' });
      if (suppressionError) return new Response(null, { status: 503 });
    }
  }

  return new Response(null, { status: 204 });
}
