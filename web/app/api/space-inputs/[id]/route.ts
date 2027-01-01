import { requireMember } from '../../../../lib/access';
import { fileBucket } from '../../../../lib/intake-files';
import { isEnquiryId } from '../../../../lib/studio';
import { systemClient } from '../../../../lib/supabase';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/** Redirects a signed-in member to a short-lived copy of the private space input. */
export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404, headers: noStore });
  const { data: input, error } = await db.from('studio_space_inputs')
    .select('file_path,media_type,name').eq('id', id).maybeSingle();
  if (error || !input || typeof input.file_path !== 'string') {
    return new Response(null, { status: 404, headers: noStore });
  }
  const { data: signed, error: signError } = await systemClient().storage.from(fileBucket)
    .createSignedUrl(input.file_path, 60);
  if (signError || !signed?.signedUrl) return new Response(null, { status: 503, headers: noStore });
  return new Response(null, {
    status: 302,
    headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' }
  });
}
