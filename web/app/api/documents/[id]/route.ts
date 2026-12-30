import { requireMember } from '../../../../lib/access';
import { fileBucket } from '../../../../lib/intake-files';
import { systemClient } from '../../../../lib/supabase';
import { isEnquiryId } from '../../../../lib/studio';

export const dynamic = 'force-dynamic';

// The studio opens the stored copy, not a fresh render. Row rules keep this
// owner-only, so a staff session sees nothing.
export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404 });
  const { data: document } = await db.from('studio_issued_documents')
    .select('storage_path,number').eq('id', id).maybeSingle();
  if (!document) return new Response(null, { status: 404 });
  const { data: signed } = await systemClient().storage.from(fileBucket)
    .createSignedUrl(document.storage_path, 60, { download: `${document.number}.pdf` });
  if (!signed) return new Response(null, { status: 503 });
  return new Response(null, { status: 302, headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' } });
}
