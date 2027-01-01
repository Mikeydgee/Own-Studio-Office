import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { SpecPackPayload } from './specification.ts';

export type SpecPdfStatus = 'draft' | 'approved' | 'superseded';

type Row = Record<string, unknown>;

const pageWidth = 595;
const pageHeight = 842;
const margin = 44;
const contentWidth = pageWidth - margin * 2;
const headerBottom = 112;
const footerTop = 62;

function record(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
}

function clean(value: unknown, max = 4000): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim().slice(0, max);
}

function field(row: Row, ...names: string[]): string {
  for (const name of names) {
    const value = clean(row[name]);
    if (value) return value;
  }
  return '';
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => clean(item)).filter(Boolean);
}

interface PdfSection { title: string; body: string }

function normaliseSections(payload: Row): PdfSection[] {
  const raw = payload.sections;
  if (Array.isArray(raw)) {
    return raw.flatMap((entry, index) => {
      const row = record(entry);
      if (!row) return [];
      const title = clean(row.title, 160) || `Section ${index + 1}`;
      const body = clean(row.body, 16000);
      return [{ title, body }];
    });
  }
  const map = record(raw);
  if (!map) return [];
  return Object.entries(map).flatMap(([key, value]) => {
    const row = record(value);
    const title = row ? clean(row.title, 160) || key : key;
    const body = row ? clean(row.body, 16000) : clean(value, 16000);
    return body || title ? [{ title, body }] : [];
  });
}

function normaliseMaterial(value: unknown): { name: string; lines: string[] } | null {
  const row = record(value);
  if (!row) return null;
  const name = field(row, 'name', 'title');
  if (!name) return null;
  const pairs: [string, string[]][] = [
    ['Supplier', ['supplier']],
    ['Code', ['code', 'productCode', 'product_code']],
    ['Finish', ['finish']],
    ['Fire rating', ['fireRating', 'fire_rating']],
    ['Fire source', ['fireSource', 'fire_source']],
    ['Slip rating', ['slipRating', 'slip_rating']],
    ['Slip source', ['slipSource', 'slip_source']],
    ['Care', ['careNotes', 'care_notes', 'care']],
    ['Installation', ['installationNotes', 'installation_notes', 'installation']],
    ['Source', ['sourceUrl', 'source_url', 'url']]
  ];
  const lines = pairs.flatMap(([label, names]) => {
    const value = field(row, ...names);
    return value ? [`${label}: ${value}`] : [];
  });
  return { name, lines };
}

export function specPdfStamp(status: SpecPdfStatus, version?: number | string): string {
  if (status === 'approved') return version ? `APPROVED - Version ${version}` : 'APPROVED';
  if (status === 'superseded') return 'SUPERSEDED - NOT CURRENT';
  return 'DRAFT - NOT APPROVED';
}

function dateText(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 80);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London'
  }).format(date);
}

/** Build a clean A4 PDF with page numbers and a clear draft or approved stamp. */
export async function buildSpecPdf(payload: SpecPackPayload, status: SpecPdfStatus): Promise<Uint8Array> {
  const data = (record(payload) ?? {}) as Row;
  const projectTitle = clean(data.projectTitle, 200) || clean(data.project, 200) || 'Untitled project';
  const version = typeof data.version === 'number' || typeof data.version === 'string' ? data.version : 1;
  const revisionLabel = clean(data.revisionLabel, 160) || clean(data.revision, 160) || 'Current project record';
  const generatedAt = clean(data.generatedAt, 80);
  const sections = normaliseSections(data);
  const materials = (Array.isArray(data.materials) ? data.materials : [])
    .map(normaliseMaterial).filter((item): item is { name: string; lines: string[] } => item !== null).slice(0, 150);
  const rawSources = Array.isArray(data.sources) ? data.sources : [];
  const sources = rawSources.map((entry) => {
    const row = record(entry);
    if (row) {
      const label = field(row, 'label', 'name', 'title');
      const kind = field(row, 'kind', 'type');
      return label ? (kind ? `${kind}: ${label}` : label) : '';
    }
    return clean(entry);
  }).filter(Boolean).slice(0, 100);
  const assumptions = stringList(data.assumptions).slice(0, 60);
  const unknowns = stringList(data.unknowns).slice(0, 60);

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const typeface = await readFile(join(process.cwd(), 'brand/documents/Desk/R.ttf'));
  const font = await pdf.embedFont(typeface, { subset: true });
  const supported = new Set(font.getCharacterSet());
  const printable = (text: string) => Array.from(text).map((glyph) => {
    const code = glyph.codePointAt(0)!;
    return glyph === '\n' || (code >= 32 && supported.has(code)) ? glyph : `[U+${code.toString(16).toUpperCase().padStart(4, '0')}]`;
  }).join('');

  const ink = rgb(39 / 255, 36 / 255, 31 / 255);
  const muted = rgb(98 / 255, 91 / 255, 80 / 255);
  const rule = rgb(226 / 255, 219 / 255, 208 / 255);
  const stampColour = status === 'approved' ? rgb(35 / 255, 107 / 255, 74 / 255)
    : status === 'superseded' ? rgb(98 / 255, 91 / 255, 80 / 255) : rgb(166 / 255, 96 / 255, 24 / 255);
  const stampBackground = status === 'approved' ? rgb(228 / 255, 242 / 255, 233 / 255)
    : status === 'superseded' ? rgb(238 / 255, 235 / 255, 229 / 255) : rgb(252 / 255, 239 / 255, 219 / 255);

  const pages: PDFPage[] = [];
  let page: PDFPage;
  let y = 0;

  function drawText(text: string, x: number, top: number, size: number, colour = ink) {
    page.drawText(text, { x, y: pageHeight - top, size, font, color: colour });
  }

  function wrapped(body: string, size: number, maxWidth = contentWidth): string[] {
    const lines: string[] = [];
    for (const paragraph of printable(body).split('\n')) {
      const words = paragraph.split(/\s+/).filter(Boolean);
      if (!words.length) { lines.push(''); continue; }
      let line = '';
      for (const word of words) {
        if (font.widthOfTextAtSize(word, size) > maxWidth) {
          if (line) { lines.push(line); line = ''; }
          let part = '';
          for (const char of Array.from(word)) {
            if (font.widthOfTextAtSize(part + char, size) > maxWidth && part) { lines.push(part); part = ''; }
            part += char;
          }
          if (part) line = part;
          continue;
        }
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > maxWidth) { lines.push(line); line = word; }
        else line = next;
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  function newPage() {
    page = pdf.addPage([pageWidth, pageHeight]);
    pages.push(page);
    y = headerBottom;
    drawText('OWN. STUDIO DESK', margin, 38, 11, ink);
    drawText(`Specification pack | Version ${version}`, margin, 54, 8.5, muted);
    page.drawLine({ start: { x: margin, y: pageHeight - 64 }, end: { x: pageWidth - margin, y: pageHeight - 64 }, color: rule, thickness: 0.7 });
    page.drawRectangle({
      x: margin, y: pageHeight - 96, width: contentWidth, height: 22,
      color: stampBackground, borderColor: stampColour, borderWidth: 0.8
    });
    drawText(specPdfStamp(status, version), margin + 8, 82, 9.5, stampColour);
    if (status === 'approved') {
      drawText('Decision support for the project record. Check with building control or an approved inspector.', margin + 8, 105, 7.5, muted);
    } else {
      drawText('Not approved for issue. Check every section before approval.', margin + 8, 105, 7.5, muted);
    }
  }

  function need(height: number) {
    if (y + height > pageHeight - footerTop + 4) newPage();
  }

  function drawBlock(title: string, body: string) {
    const lines = wrapped(body, 9.5);
    const estimated = 24 + lines.length * 13.2;
    need(Math.min(estimated, 50));
    drawText(printable(title).slice(0, 180), margin, y + 14, 13, ink);
    y += 24;
    for (const line of lines) {
      need(16);
      if (line) drawText(line, margin, y + 10, 9.5, ink);
      y += 13.2;
    }
    y += 10;
  }

  newPage();

  // If the payload is empty, the PDF still carries a clear project header and an explicit placeholder.
  if (!sections.length) drawBlock('Specification', 'No sections have been generated yet.');

  for (const section of sections) drawBlock(section.title, section.body || 'To confirm.');

  if (materials.length) {
    need(46);
    drawText('Materials schedule', margin, y + 14, 13, ink);
    y += 24;
    drawText('Only approved material records are included. Missing ratings, codes or sources stay to confirm.', margin, y + 10, 8, muted);
    y += 18;
    for (const material of materials) {
      const rowLines = wrapped(material.lines.join(' | ') || 'Details to confirm.', 8.8);
      need(22);
      drawText(printable(material.name).slice(0, 180), margin, y + 11, 10.5, ink);
      y += 15;
      for (const line of rowLines) {
        need(14);
        drawText(line, margin + 8, y + 9, 8.8, ink);
        y += 12.4;
      }
      y += 7;
    }
  }

  if (sources.length) {
    need(42);
    drawText('Sources used', margin, y + 14, 13, ink);
    y += 24;
    for (const source of sources) {
      for (const line of wrapped(`- ${source}`, 8.8)) {
        need(14);
        drawText(line, margin, y + 9, 8.8, muted);
        y += 12.4;
      }
    }
    y += 8;
  }

  if (assumptions.length || unknowns.length) {
    need(42);
    drawText('Assumptions and open information', margin, y + 14, 13, ink);
    y += 24;
    const rows = [
      ...assumptions.map((item) => `Assumption to confirm: ${item}`),
      ...unknowns.map((item) => `To confirm: ${item}`)
    ];
    for (const row of rows) {
      for (const line of wrapped(`- ${row}`, 8.8)) {
        need(14);
        drawText(line, margin, y + 9, 8.8, muted);
        y += 12.4;
      }
    }
  }

  const total = pages.length;
  pages.forEach((current, index) => {
    const footerY = 42;
    current.drawLine({ start: { x: margin, y: pageHeight - 54 }, end: { x: pageWidth - margin, y: pageHeight - 54 }, color: rule, thickness: 0.6 });
    const left = generatedAt ? `Generated ${dateText(generatedAt)}` : clean(String(revisionLabel), 120);
    current.drawText(printable(left).slice(0, 80), { x: margin, y: footerY, size: 8, font, color: muted });
    const pageLabel = `Page ${index + 1} of ${total}`;
    const pageWidthText = font.widthOfTextAtSize(pageLabel, 8);
    current.drawText(pageLabel, { x: pageWidth - margin - pageWidthText, y: footerY, size: 8, font, color: muted });
  });

  pdf.setTitle(`Own. Studio Desk | Specification pack | ${projectTitle}`);
  pdf.setSubject(`Specification pack version ${version} (${status})`);
  if (generatedAt) {
    const date = new Date(generatedAt);
    if (!Number.isNaN(date.getTime())) pdf.setCreationDate(date);
  }
  return pdf.save();
}
