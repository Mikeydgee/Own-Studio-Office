import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const asset = (name: string) => readFileSync(join(process.cwd(), 'brand/emails/assets', name));
// The review masters use the compact wordmark. Runtime email carries the light
// and dark lockups inline, so the reader's mail app shows the right one for its mode.
const logo = asset('own.png').toString('base64');
const logoLight = asset('own-light.png').toString('base64');
const logoDark = asset('own-dark.png').toString('base64');

export function escapeMail(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Keep links in approved copy usable, including private booking and portal links.
function messageLine(line: string) {
  return line.split(/(https:\/\/[^\s<>"']+)/gi).map((part, index) => {
    const escaped = escapeMail(part);
    if (index % 2 === 0 || !URL.canParse(part)) return escaped;
    return `<a class="dr-link" style="color:#7f4427;text-decoration:underline" href="${escaped}">${escaped}</a>`;
  }).join('');
}

// A line of the form "Open the task: https://…" becomes the email's action.
const ACTION_LINE = /^([^:<>]{1,60}):[ \t]+(https:\/\/\S+)$/;

function actionLink(label: string, url: string) {
  const safeLabel = escapeMail(label.trim());
  const safeUrl = escapeMail(url);
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0 8px"><tr>`
    + `<td class="dr-button" bgcolor="#8d4f2c" style="border-radius:8px;background-color:#8d4f2c">`
    + `<a class="dr-button" href="${safeUrl}" style="display:inline-block;padding:13px 22px;border-radius:8px;background-color:#8d4f2c;font:700 13.5px/1.2 Arial,Helvetica,sans-serif;letter-spacing:.02em;color:#faf8f3;text-decoration:none">${safeLabel} &rarr;</a>`
    + `</td></tr></table>`
    + `<p class="dr-faint" style="margin:0 0 4px;font:12px/19px Arial,Helvetica,sans-serif;color:#6f6255;overflow-wrap:anywhere">`
    + `<a class="dr-link" href="${safeUrl}" style="color:#7f4427;text-decoration:underline">${safeUrl}</a></p>`;
}

function messageBody(text: string) {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (lines.length && lines[lines.length - 1] !== '') lines.push('');
      continue;
    }
    const action = ACTION_LINE.exec(line);
    if (action && URL.canParse(action[2])) {
      lines.push(actionLink(action[1], action[2]));
      continue;
    }
    lines.push(`<span class="dr-ink">${messageLine(raw)}</span>`);
  }
  return lines.join('<br>');
}

export interface BrandMailOptions {
  /** Short line shown in the inbox preview. Defaults to the first line of the message. */
  preheader?: string;
  /** Small label at the top right of the sheet. */
  label?: string;
}

export function brandedMail(
  subject: string,
  text: string,
  documents: { filename: string; content: string }[] = [],
  options: BrandMailOptions = {}
) {
  const body = messageBody(text);
  const heading = escapeMail(subject);
  const label = escapeMail(options.label ?? (documents.length ? 'Interior Design' : 'Studio Desk'));
  const preview = (options.preheader ?? text.split(/\r?\n/).find((line) => line.trim()) ?? '')
    .replace(/\s+/g, ' ').trim().slice(0, 140);
  const preheader = escapeMail(preview);
  const html = `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${heading}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (max-width:520px){ .pad { padding:26px 20px 24px !important; } h1 { font-size:29px !important; line-height:34px !important; } .outer { padding:14px 8px !important; } .dr-label { display:none !important; } .dr-logo { width:132px !important; height:45px !important; } }
  @media (prefers-color-scheme: dark){
    .dr-bg { background-color:#191613 !important; }
    .dr-sheet { background-color:#1d1915 !important; border-color:#3a332c !important; }
    .dr-rule { border-color:#3a332c !important; }
    .dr-ink { color:#f0ebe1 !important; }
    .dr-soft { color:#c3b8a7 !important; }
    .dr-faint { color:#a99e8e !important; }
    .dr-strong { color:#f0ebe1 !important; }
    .dr-label { color:#e2ae72 !important; }
    .dr-link { color:#e6b377 !important; }
    .dr-button { background-color:#d9a25f !important; color:#1a1612 !important; }
    .dr-logo-light { display:none !important; max-height:0 !important; overflow:hidden !important; }
    .dr-logo-dark { display:block !important; max-height:60px !important; }
  }
</style>
</head>
<body class="dr-bg" style="margin:0;padding:0;background-color:#ece6db">
<div class="dr-bg" style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${preheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="dr-bg" bgcolor="#ece6db" style="width:100%;border-collapse:collapse;background-color:#ece6db">
<tr>
<td class="outer" align="center" style="padding:32px 14px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;border-collapse:separate;text-align:left;table-layout:fixed">
<tr>
<td class="dr-sheet" bgcolor="#f8f4ec" style="padding:0;background-color:#f8f4ec;border:1px solid #cfc4b3;border-radius:10px;overflow-wrap:anywhere">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse"><tr>
<td height="4" bgcolor="#9c5e30" style="height:4px;line-height:4px;font-size:0;background-color:#9c5e30;border-radius:10px 10px 0 0">&nbsp;</td>
</tr></table>
<div class="pad" style="padding:32px 42px 30px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse"><tr>
<td valign="middle" align="left">
<img class="dr-logo dr-logo-light" src="cid:own-light-logo" width="168" height="57" alt="Own. Interior Design" style="display:block;width:168px;height:57px;border:0;outline:none;text-decoration:none">
<img class="dr-logo dr-logo-dark" src="cid:own-dark-logo" width="168" height="57" alt="Own. Interior Design" style="display:none;width:168px;height:57px;max-height:0;overflow:hidden;border:0;outline:none;text-decoration:none">
</td>
<td class="dr-label" valign="top" align="right" style="font:bold 10px/16px Arial,Helvetica,sans-serif;color:#7f4427;letter-spacing:1.8px;text-transform:uppercase;padding-top:5px">${label}</td>
</tr></table>
<div class="dr-rule" style="border-top:1px solid #cfc4b3;margin-top:22px;font-size:0;line-height:0">&nbsp;</div>
<h1 class="dr-ink" style="margin:24px 0 20px;font:normal 34px/40px Georgia,'Times New Roman',serif;letter-spacing:-0.6px;color:#27241f">${heading}</h1>
<div class="dr-ink" style="font:16px/26px Arial,Helvetica,sans-serif;color:#27241f">${body}</div>
<div class="dr-rule dr-soft" style="border-top:1px solid #cfc4b3;margin-top:28px;padding-top:18px;font:12px/19px Arial,Helvetica,sans-serif;color:#5b5245">
<a class="dr-strong" href="mailto:info@own-id.co.uk" style="color:#27241f;text-decoration:underline">info@own-id.co.uk</a> &nbsp;·&nbsp;
<a class="dr-strong" href="https://www.own-id.co.uk/" style="color:#27241f;text-decoration:underline">own-id.co.uk</a><br>
<span class="dr-faint" style="color:#6f6255">Own Interior Design Limited · Registered in England and Wales · 09488159<br>
Registered office · 30 Clumber Court, Nottingham, NG7 1EE</span></div>
</div>
</td>
</tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td>
</tr>
</table>
</body>
</html>`;
  return {
    subject, text, html,
    attachments: [
      ...documents,
      { filename: 'own-light.png', content: logoLight, content_id: 'own-light-logo', content_type: 'image/png' },
      { filename: 'own-dark.png', content: logoDark, content_id: 'own-dark-logo', content_type: 'image/png' }
    ]
  };
}

export function previewEmail(html: string, example?: Record<string, string>) {
  const source = html
    .replaceAll('cid:own-light-logo', 'data:image/png;base64,' + logoLight)
    .replaceAll('cid:own-dark-logo', 'data:image/png;base64,' + logoDark)
    .replaceAll('cid:own-logo', 'data:image/png;base64,' + logo)
    .replace(/ href="[^"]*"/g, '');
  if (example) return source.replace(/{{([a-z_]+)}}/g, (_, field) => escapeMail(example[field]));

  // Keep links inert and show each placeholder as a Drafting Room highlight.
  const bodyStart = source.indexOf('<body');
  return source.slice(0, bodyStart) + source.slice(bodyStart).replace(/{{[a-z_]+}}/g,
    (key) => `<mark class="dr-token" style="background:#eadcc4;color:#6d3a1f;overflow-wrap:anywhere">${key}</mark>`);
}
