import { requireMember } from '../../../../lib/access';
import { fileBucket } from '../../../../lib/intake-files';
import { systemClient } from '../../../../lib/supabase';
import { isEnquiryId } from '../../../../lib/studio';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404 });
  const { data: document } = await db.from('studio_quote_documents')
    .select('storage_path,version').eq('id', id).maybeSingle();
  if (!document) return new Response(null, { status: 404 });
  const { data: signed } = await systemClient().storage.from(fileBucket)
    .createSignedUrl(document.storage_path, 60, { download: `Own-quote-v${document.version}.pdf` });
  if (!signed) return new Response(null, { status: 503 });
  return new Response(null, { status: 302, headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' } });
}
