import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import catalogue from '../../../brand/emails/catalogue.json';
import { requireMember } from '../../../lib/access';
import { escapeMail, previewEmail } from '../../../lib/brand-mail';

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

  const html = await readFile(join(process.cwd(), 'brand/emails/templates', entry.key + '.html'), 'utf8');
  const sample = params.get('format') === 'sample'
    ? JSON.parse(await readFile(join(process.cwd(), 'brand/emails/examples', entry.key + '.json'), 'utf8'))
    : undefined;
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'");
  const label = sample ? 'Sample · Links disabled' : 'Email template · ' + escapeMail(entry.subject);
  const banner = `<p class="dr-banner" style="margin:0;padding:18px 14px 0;text-align:center;font:13px/19px Arial,Helvetica,sans-serif;color:#6f6255">${label}</p>`;
  return new Response(previewEmail(html, sample).replace(/<body[^>]*>/, '$&' + banner), { headers });
}
