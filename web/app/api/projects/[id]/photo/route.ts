import { requireMember } from '../../../../../lib/access';
import { fileBucket } from '../../../../../lib/intake-files';
import { projectPhotoMime } from '../../../../../lib/project-image';
import { isEnquiryId } from '../../../../../lib/studio';
import { systemClient } from '../../../../../lib/supabase';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/** Serves a project's uploaded photo to signed-in studio members only. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404, headers: noStore });
  const { data: project } = await db.from('studio_projects').select('cover_image_path')
    .eq('id', id).maybeSingle();
  const path = typeof project?.cover_image_path === 'string' ? project.cover_image_path : null;
  const type = projectPhotoMime(path);
  if (!path || !type) return new Response(null, { status: 404, headers: noStore });
  const { data: file, error } = await systemClient().storage.from(fileBucket).download(path);
  if (error || !file) return new Response(null, { status: 404, headers: noStore });
  const bytes = await file.arrayBuffer();
  return new Response(bytes, {
    headers: {
      'content-type': type,
      'content-length': String(bytes.byteLength),
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff'
    }
  });
}
