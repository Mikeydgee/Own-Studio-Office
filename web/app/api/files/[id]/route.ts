import { requireMember } from '../../../../lib/access';
import { fileBucket } from '../../../../lib/intake-files';
import { isEnquiryId } from '../../../../lib/studio';
import { systemClient } from '../../../../lib/supabase';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404 });
  const { data: visible } = await db.from('studio_files').select('id').eq('id', id).maybeSingle();
  if (!visible) return new Response(null, { status: 404 });
  const system = systemClient();
  const { data: file } = await system.from('studio_files').select('path,name,task_id,message_id').eq('id', id)
    .gt('expires_at', new Date().toISOString()).maybeSingle();
  if (!file || (!file.task_id && !file.message_id)) return new Response(null, { status: 404 });
  const { data: signed } = await system.storage.from(fileBucket).createSignedUrl(file.path, 60, { download: file.name });
  if (!signed) return new Response(null, { status: 503 });
  return new Response(null, { status: 302, headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' } });
}
