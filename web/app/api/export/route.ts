import { requireMember } from '../../../lib/access';
import { asCsv } from '../../../lib/export';

export const dynamic = 'force-dynamic';
const sections = ['tasks', 'approvals', 'history'] as const;
type Section = typeof sections[number];

export async function GET(request: Request) {
  const { db, owner } = await requireMember();
  if (!owner) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const format = params.get('format') ?? 'json';
  const section = params.get('section') as Section | null;
  if (format !== 'json' && (format !== 'csv' || !section || !sections.includes(section))) {
    return new Response(null, { status: 400 });
  }
  const { data, error } = await db.rpc('studio_export');
  if (error || !data) return new Response(null, { status: 503 });
  const isCsv = format === 'csv' && section;
  return new Response(isCsv ? asCsv(data[section]) : JSON.stringify(data, null, 2), { headers: {
    'Content-Type': isCsv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="studio-desk-${isCsv ? `${section}.csv` : 'export.json'}"`,
    'Cache-Control': 'private, no-store'
  } });
}
