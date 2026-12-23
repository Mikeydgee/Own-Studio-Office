import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { workerConfigured } from '../../../../../lib/config';
import { isPortalImageUrl, isPortalToken, isPublicAddress, isUuid } from '../../../../../lib/client-portal';
import { systemClient } from '../../../../../lib/supabase';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const MAX_BYTES = 5_000_000;

export async function GET(_request: Request, { params }: {
  params: Promise<{ token: string; id: string }>;
}) {
  const { token, id } = await params;
  if (!workerConfigured() || !isPortalToken(token) || !isUuid(id)) {
    return new Response(null, { status: 404 });
  }
  const db = systemClient();
  const hash = createHash('sha256').update(token).digest('hex');
  const { data: link } = await db.from('studio_client_links')
    .select('project_id,expires_at,revoked_at').eq('token_hash', hash).maybeSingle();
  if (!link || link.revoked_at || new Date(link.expires_at).getTime() <= Date.now()) {
    return new Response(null, { status: 404 });
  }

  const { data: update } = await db.from('studio_project_updates')
    .select('image_url,visible,project_id').eq('id', id).eq('project_id', link.project_id).maybeSingle();
  if (!update?.visible || !isPortalImageUrl(update.image_url)) return new Response(null, { status: 404 });

  const url = new URL(update.image_url);
  try {
    const addresses = await lookup(url.hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      return new Response(null, { status: 404 });
    }
    const response = await fetch(url, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif' }
    });
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!response.ok || !IMAGE_TYPES.has(type)) return new Response(null, { status: 404 });
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return new Response(null, { status: 404 });
    return new Response(bytes, {
      headers: {
        'content-type': type,
        'content-length': String(bytes.byteLength),
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff'
      }
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
