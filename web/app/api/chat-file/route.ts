import { recordSecurityFailure } from '../../../lib/security-alerts';
import { recordSecurityEvent } from '../../../lib/security-events';
import { recordSessionTouch } from '../../../lib/session-touch';
import { sessionClient, systemClient } from '../../../lib/supabase';
import { cleanChatFileName } from '../../../lib/chat';
import { fileBucket } from '../../../lib/intake-files';

export const dynamic = 'force-dynamic';

const chatPath = /^chat\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]{1,5})?$/;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif']);

const noStore = { 'Cache-Control': 'private, no-store' };
const refuse = (status: number) => new Response(null, { status, headers: noStore });

async function authorizeChatFile() {
  try {
    const db = await sessionClient();
    const { data, error } = await db.auth.getClaims();
    const claims = data?.claims;
    if (error || !claims?.sub || typeof claims.session_id !== 'string' || !claims.session_id) return refuse(401);
    if (claims.aal !== 'aal2') return refuse(403);

    // A service-signed file URL needs an explicit, current session proof.
    const session = await db.rpc('studio_auth_session_active');
    if (session.error) {
      await recordSecurityFailure('session', 'active', session.error);
      return refuse(503);
    }
    if (session.data !== true) {
      if (session.data === false) await recordSecurityEvent(db, 'session_denied', { surface: 'session' });
      return refuse(401);
    }

    const { data: member, error: memberError } = await db.from('studio_members').select('role')
      .eq('user_id', claims.sub).eq('enabled', true).maybeSingle();
    if (memberError) return refuse(503);
    if (member?.role !== 'owner') return refuse(403);
    await recordSessionTouch(db);
    return null;
  } catch {
    return refuse(503);
  }
}

/** A private download for a file attached to the owners' chat. */
export async function GET(request: Request) {
  const denied = await authorizeChatFile();
  if (denied) return denied;

  const url = new URL(request.url);
  const path = url.searchParams.get('path') ?? '';
  if (!chatPath.test(path)) return refuse(400);
  const name = cleanChatFileName(url.searchParams.get('name')) || 'attachment';
  const storage = systemClient().storage.from(fileBucket);
  const folder = path.slice(0, path.lastIndexOf('/'));
  const file = path.slice(path.lastIndexOf('/') + 1);
  const { data: rows } = await storage.list(folder, { search: file, limit: 100 });
  const stored = rows?.find((row) => row.name === file);
  const type = (stored?.metadata as { mimetype?: string } | null)?.mimetype ?? '';
  const inline = url.searchParams.get('inline') === '1' && imageTypes.has(type);

  // Only a stored image may render in the page. Everything else downloads.
  const { data: signed } = await storage.createSignedUrl(path, 60, inline ? undefined : { download: name });
  if (!signed) return refuse(503);
  return new Response(null, {
    status: 302,
    headers: { Location: signed.signedUrl, ...noStore }
  });
}
