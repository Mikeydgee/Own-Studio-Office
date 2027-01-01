import { requireMember } from '../../../../../lib/access';
import { parseSpecPayload } from '../../../../../lib/specification';
import { buildSpecPdf, type SpecPdfStatus } from '../../../../../lib/specification-pdf';
import { isEnquiryId } from '../../../../../lib/studio';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };
const statuses = new Set<SpecPdfStatus>(['draft', 'approved', 'superseded']);

/** Private PDF export of a saved specification pack. Staff can read and export. */
export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const { db } = await requireMember();
  const { id } = await context.params;
  if (!isEnquiryId(id)) return new Response(null, { status: 404, headers: noStore });
  const { data: pack, error } = await db.from('studio_spec_packs')
    .select('id,project_id,version,status,payload').eq('id', id).maybeSingle();
  if (error) return new Response(null, { status: 503, headers: noStore });
  if (!pack || typeof pack.project_id !== 'string') return new Response(null, { status: 404, headers: noStore });
  const status = typeof pack.status === 'string' && statuses.has(pack.status as SpecPdfStatus)
    ? pack.status as SpecPdfStatus : null;
  const payload = status ? parseSpecPayload(pack.payload, pack.project_id) : null;
  if (!status || !payload) return new Response(null, { status: 422, headers: noStore });
  try {
    const bytes = await buildSpecPdf(payload, status);
    const version = Number.isSafeInteger(Number(pack.version)) ? Number(pack.version) : payload.version;
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="specification-v${version}-${status}.pdf"`,
        'Cache-Control': 'private, no-store'
      }
    });
  } catch {
    return new Response(null, { status: 503, headers: noStore });
  }
}
