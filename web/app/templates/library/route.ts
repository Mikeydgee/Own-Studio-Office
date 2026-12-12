import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import catalogue from '../../../brand/emails/catalogue.json';
import { requireMember } from '../../../lib/access';
import { previewEmail } from '../../../lib/brand-mail';

export async function GET(request: Request) {
  const { owner } = await requireMember();
  const params = new URL(request.url).searchParams;
  const key = params.get('key') ?? '';
  const entry = Object.values(catalogue).find((item) => item.key === key);
  if (!entry || !owner) return new Response(null, { status: 404 });

  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  if (params.get('format') === 'font') {
    const font = await readFile(join(process.cwd(), 'brand/documents/Desk/R.ttf'));
    headers.set('Content-Type', 'font/ttf');
    return new Response(new Uint8Array(font), { headers });
  }
  if (params.get('format') === 'pdf') {
    if (!('pdf' in entry)) return new Response(null, { status: 404 });
    const bytes = await readFile(join(process.cwd(), 'brand/documents/PDF', entry.pdf));
    headers.set('Content-Type', 'application/pdf');
    headers.set('Content-Disposition', `inline; filename="master-${entry.pdf}"`);
    return new Response(new Uint8Array(bytes), { headers });
  }

  const [html, sample] = await Promise.all([
    readFile(join(process.cwd(), 'brand/emails/templates', entry.key + '.html'), 'utf8'),
    readFile(join(process.cwd(), 'brand/emails/examples', entry.key + '.json'), 'utf8')
  ]);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'");
  const banner = '<p style="text-align:center;font:14px Arial;color:#625D56">Sample · Pending approval · Links disabled</p>';
  return new Response(previewEmail(html, JSON.parse(sample)).replace(/<body[^>]*>/, '$&' + banner), { headers });
}
