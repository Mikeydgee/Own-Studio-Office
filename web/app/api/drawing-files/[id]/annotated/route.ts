import { requireMember } from '../../../../../lib/access';
import { buildAnnotatedDrawingPdf } from '../../../../../lib/drawing-annotations';
import { listDrawingAnnotations } from '../../../../../lib/drawing-annotations-server';
import { fileBucket } from '../../../../../lib/intake-files';
import { isEnquiryId } from '../../../../../lib/studio';
import { systemClient } from '../../../../../lib/supabase';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

function safeFileName(name: unknown, revision: unknown): string {
  const base = typeof name === 'string' && name.trim() ? name.trim().replace(/\.[a-z0-9]{1,5}$/i, '') : 'drawing';
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'drawing';
  const rev = typeof revision === 'string' && revision.trim()
    ? `-${revision.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20)}` : '';
  return `${clean}${rev}-marked.pdf`;
}

/** Return a flattened marked PDF. The stored original is never modified. */
export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404, headers: noStore });
  const { data: drawing, error } = await db.from('studio_drawing_files')
    .select('id,name,file_path,media_type,revision,project_id,drawing_issue_id')
    .eq('id', id).maybeSingle();
  if (error || !drawing || typeof drawing.file_path !== 'string') {
    return new Response(null, { status: 404, headers: noStore });
  }
  const annotations = await listDrawingAnnotations(db, id);
  let original: Buffer;
  try {
    const { data: file, error: downloadError } = await systemClient().storage.from(fileBucket)
      .download(drawing.file_path);
    if (downloadError || !file) return new Response(null, { status: 503, headers: noStore });
    original = Buffer.from(await file.arrayBuffer());
  } catch {
    return new Response(null, { status: 503, headers: noStore });
  }
  try {
    const marked = await buildAnnotatedDrawingPdf({
      bytes: original,
      mediaType: String(drawing.media_type ?? ''),
      fileName: String(drawing.name ?? 'drawing'),
      annotations
    });
    return new Response(new Uint8Array(marked.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${safeFileName(drawing.name, drawing.revision)}"`,
        'Content-Length': String(marked.bytes.length),
        'Cache-Control': 'private, no-store',
        'X-Drawing-Revision': encodeURIComponent(String(drawing.revision ?? '')),
        'X-Drawing-Issue': encodeURIComponent(String(drawing.drawing_issue_id ?? ''))
      }
    });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'The marked PDF could not be created.';
    return new Response(message, {
      status: 422,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', ...noStore }
    });
  }
}
