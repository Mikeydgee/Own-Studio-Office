import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import layouts from '../../../../../../brand/documents/Desk/catalogue.json';
import type { ClientHandoverBundle } from '../../../../../../lib/client-handover';
import { handoverReference, renderClientHandoverPdf } from '../../../../../../lib/client-handover-pdf';
import { isUuid } from '../../../../../../lib/client-portal';
import { clientViewerEnabled } from '../../../../../../lib/client-viewer';
import { studioAuthConfigured } from '../../../../../../lib/config';
import { formRevision } from '../../../../../../lib/record-revision';
import { sessionClient } from '../../../../../../lib/supabase';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(_: Request, { params }: { params: Promise<{ id: string; revision: string }> }) {
  const { id, revision } = await params;
  const expected = formRevision(revision);
  const missing = () => new Response(null, { status: 404, headers });
  if (!clientViewerEnabled() || !studioAuthConfigured() || !isUuid(id) || expected === null) return missing();
  const db = await sessionClient();
  const auth = await db.auth.getClaims();
  if (auth.error || !auth.data?.claims?.sub) return missing();
  const view = await db.rpc('studio_client_handover_bundle', { p_project: id, p_owner: false });
  const handover = (view.data as ClientHandoverBundle | null)?.handover;
  if (view.error || !handover || handover.revision !== expected) return missing();
  try {
    const layout = layouts.project_handover;
    const [master, face] = await Promise.all([
      readFile(join(process.cwd(),'brand/documents/PDF/21-project_handover.pdf')),
      readFile(join(process.cwd(),'brand/documents/Desk/R.ttf'))
    ]);
    const pdf = await renderClientHandoverPdf(layout, master, face, id, handover);
    return new Response(new Uint8Array(pdf), { headers: {
      ...headers, 'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="own-handover-${handoverReference(id, expected)}.pdf"`
    } });
  } catch {
    return new Response('The PDF could not be produced. The full issued handover is available in your Client Viewer.',
      { status: 422, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}
