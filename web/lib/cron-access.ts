import 'server-only';
import { timingSafeEqual } from 'node:crypto';

export function cronRejection(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return new Response(null, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
    ? null : new Response(null, { status: 401 });
}
