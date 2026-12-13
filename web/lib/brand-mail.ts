import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const logo = readFileSync(join(process.cwd(), 'brand/emails/assets/own.png')).toString('base64');

export function escapeMail(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Keep links in approved copy usable, including private booking and portal links.
function messageLine(line: string) {
  return line.split(/(https:\/\/[^\s<>"']+)/gi).map((part, index) => {
    const escaped = escapeMail(part);
    if (index % 2 === 0 || !URL.canParse(part)) return escaped;
    return `<a style="color:#9C5E30" href="${escaped}">${escaped}</a>`;
  }).join('');
}

export function brandedMail(subject: string, text: string, documents: { filename: string; content: string }[] = []) {
  const body = text.split(/\r?\n/).map(messageLine).join('<br>');
  const heading = escapeMail(subject);
  const html = `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading}</title>
<style>@media(max-width:520px){.pad{padding:24px 20px!important}h1{font-size:31px!important;line-height:36px!important}.outer{padding:12px 6px!important}}</style>
</head><body style="margin:0;background:#F4F1EA">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td class="outer" align="center" bgcolor="#F4F1EA" style="padding:28px 14px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;text-align:left;table-layout:fixed">
<tr><td class="pad" bgcolor="#FFFFFF" style="padding:36px 42px 30px;overflow-wrap:anywhere">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td width="104"><img width="100" height="24" alt="own." src="cid:own-logo" style="display:block;border:0"></td>
<td align="right" style="font:bold 11px/16px Arial,sans-serif;color:#9C5E30;letter-spacing:1.65px;text-transform:uppercase">${documents.length ? 'Interior Design' : 'Studio Desk'}</td>
</tr></table>
<div style="border-top:1px solid #C7BFB3;margin-top:24px"></div>
<h1 style="font:normal 37px/43px Georgia,'Times New Roman',serif;letter-spacing:-0.8px;color:#27241F;margin:27px 0 22px">${heading}</h1>
<div style="font:16px/25px Arial,Helvetica,sans-serif;color:#27241F">${body}</div>
<div style="border-top:1px solid #C7BFB3;margin-top:25px;padding-top:18px;font:12px/19px Arial,Helvetica,sans-serif;color:#625D56">
<a style="color:#27241F" href="mailto:info@own-id.co.uk">info@own-id.co.uk</a> &nbsp; / &nbsp;
<a style="color:#27241F" href="https://www.own-id.co.uk/">own-id.co.uk</a><br><br>
Own Interior Design Limited · Registered in England and Wales · 09488159<br>
Registered office · 30 Clumber Court, Nottingham, NG7 1EE</div>
</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
  return {
    subject, text, html,
    attachments: [...documents, { filename: 'own.png', content: logo, content_id: 'own-logo', content_type: 'image/png' }]
  };
}

export function previewEmail(html: string, example?: Record<string, string>) {
  const source = html.replaceAll('cid:own-logo', 'data:image/png;base64,' + logo)
    .replace(/ href="[^"]*"/g, '');
  if (example) return source.replace(/{{([a-z_]+)}}/g, (_, field) => escapeMail(example[field]));

  // Keep action links inert and expose the URL field beside the button.
  const withFields = html.includes('href="{{action_url}}"')
    ? source.replace('</a>', '</a><div style="background:white;padding:6px">{{action_url}}</div>')
    : source;
  const bodyStart = withFields.indexOf('<body');
  return withFields.slice(0, bodyStart) + withFields.slice(bodyStart).replace(/{{[a-z_]+}}/g,
    (key) => `<mark style="background:#f1e5dd;color:#794528;overflow-wrap:anywhere">${key}</mark>`);
}
