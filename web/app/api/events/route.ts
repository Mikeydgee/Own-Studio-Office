import { clientAddress } from '../../../lib/auth-throttle';
import { workerConfigured } from '../../../lib/config';
import { systemClient } from '../../../lib/supabase';
import { handleWebEventRequest } from '../../../lib/web-events-route';

export const dynamic = 'force-dynamic';

/**
 * First-party, privacy-safe measurement beacon. Accepts only aggregate event
 * names, a coarse route class, bucketed vitals and a coarse device class from
 * the same origin. Anything else is rejected and nothing raw is stored.
 */
export async function POST(request: Request) {
  const configured = workerConfigured();
  const db = configured ? systemClient() : null;
  const address = clientAddress((name) => request.headers.get(name));
  return handleWebEventRequest(request, { configured, db, address });
}

export async function GET() {
  return new Response(null, { status: 405, headers: { 'Cache-Control': 'no-store', Allow: 'POST' } });
}
