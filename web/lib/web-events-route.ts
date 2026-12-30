import { takeAuthAttempt } from './auth-throttle.ts';
import {
  WEB_EVENT_MAX_BYTES, parseWebEventPayload, recordWebEvent, webEventOriginAllowed
} from './web-measurement.ts';

const NO_STORE = { 'Cache-Control': 'no-store' };

export type WebEventsRpc = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

function reply(status: number) {
  return new Response(null, { status, headers: NO_STORE });
}

/**
 * Pure request handler for POST /api/events. The route passes the configured
 * service client and resolved client address. Only allowlisted, same-origin,
 * small JSON bodies are stored; nothing raw is logged.
 */
export async function handleWebEventRequest(
  request: Request,
  options: { configured: boolean; db: WebEventsRpc | null; address: string }
): Promise<Response> {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!webEventOriginAllowed(origin, host, request.headers.get('sec-fetch-site'))) return reply(403);

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > WEB_EVENT_MAX_BYTES) return reply(413);
  let text: string;
  try {
    text = await request.text();
  } catch {
    return reply(400);
  }
  if (new TextEncoder().encode(text).length > WEB_EVENT_MAX_BYTES) return reply(413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reply(400);
  }
  const parsed = parseWebEventPayload(body);
  if (!parsed.ok) return reply(400);

  if (!options.configured || !options.db) return reply(204);
  try {
    const limit = await takeAuthAttempt(options.db, 'webEvent', options.address);
    if (limit === 'limited') return reply(429);
    const saved = await recordWebEvent(options.db, parsed.value);
    return reply(saved ? 204 : 503);
  } catch {
    return reply(503);
  }
}
