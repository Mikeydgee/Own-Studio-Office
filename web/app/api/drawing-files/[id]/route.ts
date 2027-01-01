import { requireMember } from '../../../../lib/access';
import { fileBucket } from '../../../../lib/intake-files';
import { isEnquiryId } from '../../../../lib/studio';
import { systemClient } from '../../../../lib/supabase';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/** Redirect a signed-in member to a short-lived copy of the private drawing file. */
export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404, headers: noStore });
  const { data: drawing, error } = await db.from('studio_drawing_files')
    .select('file_path,media_type,name').eq('id', id).maybeSingle();
  if (error || !drawing || typeof drawing.file_path !== 'string') {
    return new Response(null, { status: 404, headers: noStore });
  }
  const { data: signed, error: signError } = await systemClient().storage.from(fileBucket)
    .createSignedUrl(drawing.file_path, 60);
  if (signError || !signed?.signedUrl) return new Response(null, { status: 503, headers: noStore });
  return new Response(null, {
    status: 302,
    headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' }
  });
}
