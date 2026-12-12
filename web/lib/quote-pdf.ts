import type { QuoteItem } from './quote-document.ts';
import { formatPounds } from './growth.ts';

export interface QuotePdfInput {
  reference: string;
  clientName: string;
  projectTitle: string;
  scope: string;
  items: QuoteItem[];
  totalPence: number;
  sentOn: string;
  validUntil: string;
  version: number;
}

const pageWidth = 595;
const pageHeight = 842;
const margin = 56;
const contentWidth = pageWidth - margin * 2;
const bottom = 190;

/** Only the characters in the WinAnsi text set are used. Everything else is
 * replaced, so the PDF never contains a byte the base font cannot show. */
function enc(value: string) {
  let out = '';
  for (const char of value) {
    if (char === '\\' || char === '(' || char === ')') out += `\\${char}`;
    else if (char === '£') out += '\\243';
    else if (char === '–' || char === '—') out += '-';
    else if (char === '’' || char === '‘') out += "'";
    else if (char === '“' || char === '”') out += '"';
    else if (char === '…') out += '...';
    else if (char === '\n' || char === '\r' || char === '\t') out += ' ';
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

class Sheet {
  pages: string[] = [];
  private current: string[] = [];
  y = pageHeight - margin;

  constructor() { this.start(); }

  start() {
    this.y = pageHeight - margin;
  }

  text(x: number, y: number, value: string, size: number, bold = false) {
    this.current.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${enc(value)}) Tj ET`);
  }

  right(x: number, y: number, value: string, size: number, bold = false) {
    this.text(x - width(value, size, bold), y, value, size, bold);
  }

  rule(y: number, tone = '0.85 0.84 0.81') {
    this.current.push(`${tone} rg ${margin} ${y.toFixed(2)} ${contentWidth} 0.7 re f`);
  }

  /** Text in a grey tone keeps the labels quiet. */
  muted(x: number, y: number, value: string, size: number) {
    this.current.push(`BT /F1 ${size} Tf 0.36 0.34 0.31 rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${enc(value)}) Tj ET`);
  }

  /** Start a new page when the next block no longer fits. */
  need(height: number) {
    if (this.y - height < bottom) {
      this.pages.push(this.current.join('\n'));
      this.current = [];
      this.start();
      this.text(margin, this.y, 'Own. Interior Design', 12, true);
      this.muted(margin, this.y - 13, 'Quote continued', 8);
      this.y -= 34;
    }
  }

  line(gap = 14) {
    this.y -= gap;
  }

  finish() {
    this.pages.push(this.current.join('\n'));
    return this.pages;
  }
}

function dateText(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(date);
}

export function buildQuotePdf(input: QuotePdfInput): Uint8Array {
  const sheet = new Sheet();
  const rightEdge = pageWidth - margin;

  // Header
  sheet.text(margin, sheet.y, 'Own. Interior Design', 21, true);
  sheet.muted(margin, sheet.y - 14, 'Studio Desk', 9);
  sheet.right(rightEdge, sheet.y, 'PROPOSAL', 9, true);
  sheet.muted(rightEdge - 74, sheet.y - 14, `Version ${input.version}`, 9);
  sheet.rule(sheet.y - 26);
  sheet.y -= 44;

  // Client and dates
  sheet.muted(margin, sheet.y, 'Prepared for', 8);
  sheet.text(margin, sheet.y - 17, input.clientName, 13, true);
  sheet.muted(margin, sheet.y - 33, input.projectTitle, 10);
  if (input.reference) sheet.muted(margin, sheet.y - 47, input.reference, 9);
  sheet.muted(rightEdge - 120, sheet.y, 'Date', 8);
  sheet.text(rightEdge - 120, sheet.y - 17, dateText(input.sentOn), 10);
  sheet.muted(rightEdge - 120, sheet.y - 33, 'Valid until', 8);
  sheet.text(rightEdge - 120, sheet.y - 47, dateText(input.validUntil), 10);
  sheet.y -= 78;

  // Scope
  sheet.text(margin, sheet.y, 'Scope', 11, true);
  sheet.y -= 17;
  for (const line of wrap(input.scope, 10)) {
    sheet.need(14);
    sheet.text(margin, sheet.y, line, 10);
    sheet.y -= 14;
  }
  sheet.y -= 12;

  // Items
  sheet.need(60);
  sheet.text(margin, sheet.y, 'Investment', 11, true);
  sheet.y -= 12;
  sheet.rule(sheet.y, '0.9 0.89 0.86');
  sheet.y -= 16;
  for (const item of input.items) {
    sheet.need(26);
    const lines = wrap(item.description, 10, contentWidth - 110);
    sheet.text(margin, sheet.y, lines[0] ?? '', 10);
    sheet.right(rightEdge, sheet.y, formatPounds(item.amount_pence), 10);
    let offset = 14;
    for (const extra of lines.slice(1)) {
      sheet.need(14);
      sheet.text(margin, sheet.y - offset, extra, 10);
      offset += 12;
    }
    sheet.y -= offset;
  }
  sheet.need(40);
  sheet.rule(sheet.y + 2, '0.9 0.89 0.86');
  sheet.y -= 16;
  sheet.text(margin, sheet.y, 'Total', 12, true);
  sheet.right(rightEdge, sheet.y, formatPounds(input.totalPence), 12, true);

  // Terms and footer stay at the foot of the last page.
  sheet.y = 152;
  const terms = [
    'Prices are in pounds sterling (GBP).',
    `This quote is valid until ${dateText(input.validUntil)}. After that date the studio may need to revise it.`,
    'The scope covers the work described above. Any change to the brief or the rooms may change the price.',
    'Reply to the email that carried this document if anything needs to be clarified.'
  ];
  for (const line of wrap(terms.join(' '), 8.5).slice(0, 4)) {
    sheet.muted(margin, sheet.y, line, 8.5);
    sheet.y -= 11;
  }
  sheet.rule(96, '0.88 0.87 0.84');
  sheet.muted(margin, 80, 'Own. Interior Design · Nottingham · own-id.co.uk', 8);
  sheet.right(rightEdge, 80, `Quote v${input.version}`, 8);

  const pages = sheet.finish();

  // Assemble the PDF. Object 1 is the catalog, 2 the page tree, 3 and 4 the
  // fonts, then one page object and one content stream for each page.
  const objects: string[] = [];
  const total = 4 + pages.length * 2;
  const pageObjects = pages.map((_, index) => 5 + index * 2);

  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageObjects.map((num) => `${num} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pages.forEach((content, index) => {
    const pageNum = 5 + index * 2;
    const contentNum = pageNum + 1;
    objects[pageNum - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] `
      + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`;
    objects[contentNum - 1] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });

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
