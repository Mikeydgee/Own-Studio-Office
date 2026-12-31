import { createHash } from 'node:crypto';
import { isPortalToken, isUuid } from '../../../../../lib/client-portal';
import { fileBucket } from '../../../../../lib/intake-files';
import { systemClient } from '../../../../../lib/supabase';

export const dynamic = 'force-dynamic';

// The portal serves a copy only for the link's own project, and only after the
// studio sent it. A wrong token or another client's document is a plain 404.
export async function GET(_: Request, context: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await context.params;
  if (!isPortalToken(token) || !isUuid(id)) return new Response(null, { status: 404 });
  const hash = createHash('sha256').update(token).digest('hex');
  const { data } = await systemClient().rpc('studio_client_document', { link_hash: hash, doc: id })
    .maybeSingle<{ storage_path: string; number: string }>();
  if (!data) return new Response(null, { status: 404 });
  const { data: signed } = await systemClient().storage.from(fileBucket)
    .createSignedUrl(data.storage_path, 60, { download: `${data.number}.pdf` });
  if (!signed) return new Response(null, { status: 503 });
  return new Response(null, { status: 302, headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' } });
}
