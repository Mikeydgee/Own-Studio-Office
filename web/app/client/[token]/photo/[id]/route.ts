import { createHash } from 'node:crypto';
import { isPortalImageUrl, isPortalToken, isUuid } from '../../../../../lib/client-portal';
import { fetchPublicImage } from '../../../../../lib/pinned-image.ts';
import { workerConfigured } from '../../../../../lib/config';
import { systemClient } from '../../../../../lib/supabase';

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

  const image = await fetchPublicImage(update.image_url);
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      'content-type': image.type,
      'content-length': String(image.bytes.byteLength),
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff'
    }
  });
}
