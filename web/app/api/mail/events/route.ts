import { Webhook } from 'svix';
import { resendEventsConfigured } from '../../../../lib/config';
import { deliveryStatus, type ResendEvent } from '../../../../lib/mail-events';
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

  if (!event || typeof event !== 'object' || Array.isArray(event)) return new Response(null, { status: 400 });
  const type = typeof event.type === 'string' ? event.type : '';
  const status = deliveryStatus(type);
  if (!status) return new Response(null, { status: 204 });
  const providerId = typeof event.data?.email_id === 'string' ? event.data.email_id.toLowerCase() : '';
  const at = typeof event.created_at === 'string' ? Date.parse(event.created_at) : NaN;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(providerId)
      || !Number.isFinite(at)) return new Response(null, { status: 400 });

  // The verified event may arrive before the outbox has saved acceptance.
  // Persist only provider ID, normalised state and timestamp, transactionally.
  const { data, error } = await systemClient().rpc('studio_record_provider_delivery', {
    p_provider: providerId, p_status: status, p_at: new Date(at).toISOString()
  });
  return new Response(null, { status: error || data !== true ? 503 : 204 });
}
