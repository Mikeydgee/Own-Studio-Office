import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface OutOfScopeInvoicePdfInput {
  reference: string;
  projectTitle: string;
  clientName: string;
  issuedOn: string;
  dueOn: string;
  lines: { description: string; amount_pence: number }[];
  totalPence: number;
  reason: string;
  contractTitle: string;
  draft: boolean;
}

const pageWidth = 595;
const pageHeight = 842;
const margin = 44;
const contentWidth = pageWidth - margin * 2;
const logo = readFileSync(join(process.cwd(), 'brand/wordmark.rgb.zlib'));
const ink = '0.153 0.141 0.122';
const clay = '0.612 0.369 0.188';
const bottom = 190;

function enc(value: string) {
  let out = '';
  for (const char of value) {
    if (char === '\\' || char === '(' || char === ')') out += `\\${char}`;
    else if (char === '·') out += '\\267';
    else if (char === '£') out += '\\243';
    else if (char === '–' || char === '—') out += '-';
    else if (char === '’' || char === '‘') out += "'";
    else if (char === '“' || char === '”') out += '"';
    else if (char === '…') out += '...';
    else if (char === '\n' || char === '\r' || char === '\t') out += ' ';
    else if (char === '&') out += '&';
    else if (char.charCodeAt(0) >= 32 && char.charCodeAt(0) <= 126) out += char;
    else out += '?';
  }
  return out;
}

const width = (value: string, size: number, bold = false) =>
  value.length * size * (bold ? 0.56 : 0.52);

function wrap(value: string, size: number, maxWidth = contentWidth, bold = false) {
  const words = value.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (width(next, size, bold) <= maxWidth || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

const penceFormat = new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2
});
function amountText(pence: number) {
  return pence % 100 === 0 ? `£${(pence / 100).toLocaleString('en-GB')}` : penceFormat.format(pence / 100);
}

function dateText(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

class Sheet {
  pages: string[] = [];
  private current: string[] = [];
  y = pageHeight - margin;

  constructor() { this.start(); }

  start() {
    this.current.push('q 90 0 0 21.46 44 783 cm /Logo Do Q');
    this.label(490, 793, 'ACCOUNTS');
    this.muted(400, 779, 'Interior design studio  /  Nottingham', 9);
    this.rule(760);
    this.rule(76);
    this.text(margin, 58, 'info@own-id.co.uk', 9, true);
    this.right(pageWidth - margin, 58, 'own-id.co.uk', 9, true);
    this.muted(margin, 40, 'Own Interior Design Limited  /  Registered in England and Wales  /  09488159', 8);
    this.muted(margin, 28, 'Registered office  /  30 Clumber Court, Nottingham, NG7 1EE', 8);
    this.y = 714;
  }

  currentTitle(value: string) {
    this.current.push(`BT /F3 37 Tf ${ink} rg 1 0 0 1 ${margin} ${this.y} Tm (${enc(value)}) Tj ET`);
  }

  label(x: number, y: number, value: string) {
    this.current.push(`BT /F2 8 Tf ${clay} rg 1 0 0 1 ${x} ${y} Tm (${enc(value.toUpperCase())}) Tj ET`);
  }

  band(y: number, height: number, colour: string) {
    this.current.push(`${colour} rg ${margin} ${y} ${contentWidth} ${height} re f`);
  }

  text(x: number, y: number, value: string, size: number, bold = false) {
    this.current.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${ink} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${enc(value)}) Tj ET`);
  }

  right(x: number, y: number, value: string, size: number, bold = false) {
    this.text(x - width(value, size, bold), y, value, size, bold);
  }

  rule(y: number, tone = '0.85 0.84 0.81') {
    this.current.push(`${tone} rg ${margin} ${y.toFixed(2)} ${contentWidth} 0.7 re f`);
  }

  muted(x: number, y: number, value: string, size: number) {
    this.current.push(`BT /F1 ${size} Tf 0.36 0.34 0.31 rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${enc(value)}) Tj ET`);
  }

  need(height: number, continued = 'Invoice continued') {
    if (this.y - height < bottom) {
      this.pages.push(this.current.join('\n'));
      this.current = [];
      this.start();
      this.text(margin, this.y, 'Own. Interior Design', 12, true);
      this.muted(margin, this.y - 13, continued, 8);
      this.y -= 34;
    }
  }

  line(gap = 14) { this.y -= gap; }

  finish() {
    this.pages.push(this.current.join('\n'));
    return this.pages;
  }
}

/** Build the out-of-scope invoice (or draft bill) as an inline PDF. */
export function buildOutOfScopeInvoicePdf(input: OutOfScopeInvoicePdfInput): Uint8Array {
  const sheet = new Sheet();
  const rightEdge = pageWidth - margin;
  const draft = input.draft;
  const title = draft ? 'Draft bill' : 'Invoice';

  sheet.currentTitle(title);
  sheet.right(rightEdge, sheet.y, draft ? 'DRAFT - not yet issued' : input.reference, 10, draft);
  sheet.y -= 33;
  sheet.label(margin, sheet.y, 'Project');
  sheet.label(rightEdge - 130, sheet.y, 'Issue date');
  sheet.text(rightEdge - 130, sheet.y - 18, draft ? 'Not yet issued' : dateText(input.issuedOn), 10);
  for (const line of wrap(input.projectTitle, 11, contentWidth - 165, true)) {
    sheet.line();
    sheet.text(margin, sheet.y - 4, line, 11, true);
  }
  sheet.line(16);
  sheet.rule(sheet.y);
  sheet.line(19);
  sheet.label(margin, sheet.y, 'Customer');
  sheet.label(rightEdge - 130, sheet.y, 'Payment due');
  sheet.text(rightEdge - 130, sheet.y - 18, draft ? `On issue (${dateText(input.dueOn)})` : dateText(input.dueOn), 10);
  for (const line of wrap(input.clientName, 11, contentWidth - 165)) {
    sheet.line();
    sheet.text(margin, sheet.y - 4, line, 11);
  }
  sheet.line();
  sheet.muted(margin, sheet.y - 4, draft ? 'Reference: assigned when the owner approves' : `Reference: ${input.reference}`, 9);
  sheet.line(28);

  sheet.label(margin, sheet.y, 'Separate agreement');
  sheet.y -= 17;
  for (const line of wrap(input.contractTitle, 10, contentWidth - 40)) {
    sheet.need(14);
    sheet.text(margin, sheet.y, line, 10);
    sheet.y -= 14;
  }
  sheet.y -= 6;
  sheet.label(margin, sheet.y, 'Why this is outside the agreed scope');
  sheet.y -= 17;
  for (const line of wrap(input.reason, 9.5)) {
    sheet.need(13);
    sheet.muted(margin, sheet.y, line, 9.5);
    sheet.y -= 13;
  }
  sheet.y -= 12;

  sheet.need(60);
  sheet.band(sheet.y - 10, 28, '0.957 0.945 0.918');
  sheet.label(margin + 10, sheet.y, 'Additional work');
  sheet.label(rightEdge - 76, sheet.y, 'Amount');
  sheet.line(30);
  for (const entry of input.lines) {
    const lines = wrap(entry.description, 10, contentWidth - 130);
    const height = lines.length * 14 + 17;
    sheet.need(height);
    sheet.right(rightEdge - 10, sheet.y, amountText(entry.amount_pence), 10);
    lines.forEach((line, index) => {
      if (index > 0) sheet.need(14);
      sheet.text(margin + 10, sheet.y, line, 10);
      sheet.line();
    });
    sheet.rule(sheet.y + 4);
    sheet.line(13);
  }
  sheet.need(40);
  sheet.line(9);
  sheet.band(sheet.y - 12, 34, '0.929 0.910 0.878');
  sheet.text(margin + 10, sheet.y, 'Total additional fee', 11, true);
  sheet.right(rightEdge - 10, sheet.y, amountText(input.totalPence), 12, true);

  sheet.y = 152;
  const terms = draft
    ? ['This is a draft bill for review. It is not an invoice and no payment is due until the studio owner approves it and sends the separate agreement.']
    : ['Payment terms: due by the date shown above.', 'This invoice relates only to the separate additional-works agreement named above and does not change the fee for the main appointment.'];
  for (const line of wrap(terms.join(' '), 8.5).slice(0, 4)) {
    sheet.muted(margin, sheet.y, line, 8.5);
    sheet.y -= 11;
  }
  sheet.muted(margin, 94, 'Own. Interior Design', 8);
  sheet.right(rightEdge, 94, draft ? 'Draft bill' : input.reference, 8);

  const pages = sheet.finish();

  const objects: string[] = [];
  const titleFont = 5 + pages.length * 2;
  const total = titleFont + 1;
  const pageObjects = pages.map((_, index) => 5 + index * 2);

  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageObjects.map((num) => `${num} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pages.forEach((content, index) => {
    const pageNum = 5 + index * 2;
    const contentNum = pageNum + 1;
    objects[pageNum - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] `
      + `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 ${titleFont} 0 R >> /XObject << /Logo ${total} 0 R >> >> /Contents ${contentNum} 0 R >>`;
    objects[contentNum - 1] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });

  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>');
  objects.push('<< /Type /XObject /Subtype /Image /Width 520 /Height 124 /ColorSpace /DeviceRGB '
    + `/BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.length} >>\nstream\n${logo.toString('latin1')}\nendstream`);

  let body = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets[index] = Buffer.byteLength(body, 'latin1');
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, 'latin1'));
}
