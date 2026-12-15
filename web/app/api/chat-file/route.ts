import { authSessionActive } from '../../../lib/access';
import { recordSessionTouch } from '../../../lib/session-touch';
import { sessionClient, systemClient } from '../../../lib/supabase';
import { cleanChatFileName } from '../../../lib/chat';
import { fileBucket } from '../../../lib/intake-files';

export const dynamic = 'force-dynamic';

const chatPath = /^chat\/[0-9a-f-]{36}\/[0-9a-f-]{36}(\.[a-z0-9]{1,5})?$/;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif']);

/** A private download for a file the owner attached to the chat. */
export async function GET(request: Request) {
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return new Response(null, { status: 401 });
  if (!(await authSessionActive(db, data?.claims?.session_id))) return new Response(null, { status: 401 });
  await recordSessionTouch(db);
  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', userId).eq('enabled', true).maybeSingle();
  if (member?.role !== 'owner') return new Response(null, { status: 403 });

  const url = new URL(request.url);
  const path = url.searchParams.get('path') ?? '';
  if (!chatPath.test(path)) return new Response(null, { status: 400 });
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
  if (!signed) return new Response(null, { status: 503 });
  return new Response(null, {
    status: 302,
    headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' }
  });
}
