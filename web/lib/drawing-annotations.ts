import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

export const annotationKinds = ['issue', 'question', 'check', 'note'] as const;
export type AnnotationKind = typeof annotationKinds[number];

export interface DrawingAnnotation {
  id: string;
  x: number;
  y: number;
  kind: AnnotationKind;
  text: string;
  status: 'open' | 'resolved';
  created_at?: string;
}

export const annotationExportLimit = 100;
export const annotationTextLimit = 1000;

const kindSet = new Set<string>(annotationKinds);
const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  if (!text || text.length > annotationTextLimit || controlCharacters.test(text)) return null;
  return text;
}

/** Validate one marker before it is stored or drawn. Coordinates use a 0-1000 square. */
export function validAnnotationInput(input: { x?: unknown; y?: unknown; kind?: unknown; text?: unknown }): string | null {
  if (!input || typeof input !== 'object') return 'Annotation is not valid.';
  if (!Number.isInteger(input.x) || !Number.isInteger(input.y)
      || (input.x as number) < 0 || (input.x as number) > 1000
      || (input.y as number) < 0 || (input.y as number) > 1000) {
    return 'Marker position must be a whole number from 0 to 1000.';
  }
  if (typeof input.kind !== 'string' || !kindSet.has(input.kind)) {
    return 'Choose issue, question, check or note.';
  }
  if (!cleanText(input.text)) return 'Enter a note of 1 to 1000 characters without control characters.';
  return null;
}

/** Stable copy ordered by creation time then id. Never mutates the caller's list. */
export function sortAnnotations<T extends DrawingAnnotation>(annotations: readonly T[]): T[] {
  return [...annotations].sort((a, b) => {
    const left = typeof a.created_at === 'string' ? a.created_at : '';
    const right = typeof b.created_at === 'string' ? b.created_at : '';
    return left.localeCompare(right) || a.id.localeCompare(b.id);
  });
}

function supportedFont(font: PDFFont) {
  const glyphs = new Set(font.getCharacterSet());
  return (value: string) => Array.from(value).map((glyph) => {
    const code = glyph.codePointAt(0)!;
    return glyph === '\n' || (code >= 32 && glyphs.has(code)) ? glyph : `[U+${code.toString(16).toUpperCase().padStart(4, '0')}]`;
  }).join('');
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    const pushWord = (word: string) => {
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        if (line) { lines.push(line); line = ''; }
        let part = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(part + ch, size) > maxWidth) {
            if (part) lines.push(part);
            part = ch;
          } else part += ch;
        }
        line = part;
        return;
      }
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > maxWidth) {
        if (line) lines.push(line);
        line = word;
      } else line = next;
    };
    for (const word of words) pushWord(word);
    if (line) lines.push(line);
  }
  return lines;
}

function drawMarker(page: PDFPage, font: PDFFont, number: number, x: number, y: number, radius: number) {
  page.drawCircle({
    x, y, size: radius,
    color: rgb(159 / 255, 62 / 255, 42 / 255),
    borderColor: rgb(1, 1, 1),
    borderWidth: 1.5
  });
  const label = String(number);
  const size = Math.max(7, radius * (label.length > 1 ? 0.85 : 1.05));
  const width = font.widthOfTextAtSize(label, size);
  page.drawText(label, {
    x: x - width / 2,
    y: y - size * 0.34,
    size, font, color: rgb(1, 1, 1)
  });
}

async function embedTypeface(pdf: PDFDocument, fallback: PDFDocument) {
  try {
    const typeface = await readFile(join(process.cwd(), 'brand/documents/Desk/R.ttf'));
    pdf.registerFontkit(fontkit);
    const font = await pdf.embedFont(new Uint8Array(typeface), { subset: true });
    return { font, clean: supportedFont(font) };
  } catch {
    const font = await fallback.embedFont(StandardFonts.Helvetica);
    return { font, clean: supportedFont(font) };
  }
}

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function legendPages(pdf: PDFDocument, font: PDFFont, clean: (text: string) => string,
  fileName: string, annotations: readonly DrawingAnnotation[]) {
  const width = 595;
  const height = 842;
  const margin = 44;
  const contentWidth = width - 2 * margin;
  const ink = rgb(39 / 255, 36 / 255, 31 / 255);
  const muted = rgb(94 / 255, 87 / 255, 76 / 255);
  const accent = rgb(159 / 255, 62 / 255, 42 / 255);
  const rule = rgb(232 / 255, 225 / 255, 215 / 255);
  let page = pdf.addPage([width, height]);
  let y = height - 60;

  const header = () => {
    page.drawText('OWN. INTERIOR DESIGN', { x: margin, y: height - 46, size: 10, font, color: muted });
    page.drawText('Marked drawing legend', { x: margin, y: height - 68, size: 17, font, color: ink });
    page.drawText(clean(fileName).slice(0, 100), { x: margin, y: height - 86, size: 9, font, color: muted });
    page.drawLine({ start: { x: margin, y: height - 96 }, end: { x: width - margin, y: height - 96 }, color: rule });
    y = height - 118;
  };
  const footer = () => {
    page.drawText('Original drawing unchanged. Decision support only.', { x: margin, y: 28, size: 8.5, font, color: muted });
  };
  const nextPage = () => {
    footer();
    page = pdf.addPage([width, height]);
    header();
  };
  header();
  if (!annotations.length) {
    page.drawText('No annotations on this copy.', { x: margin, y, size: 11, font, color: ink });
    footer();
    return;
  }
  for (const [index, annotation] of annotations.entries()) {
    const lines = wrapText(clean(annotation.text), font, 9.5, contentWidth - 26);
    const blockHeight = 22 + lines.length * 13 + 12;
    if (y - blockHeight < 52) nextPage();
    drawMarker(page, font, index + 1, margin + 8, y - 4, 7.5);
    page.drawText(`${annotation.kind.toUpperCase()} · ${annotation.status}`, {
      x: margin + 24, y: y - 8, size: 8.5, font, color: annotation.status === 'resolved' ? muted : accent
    });
    y -= 20;
    for (const line of lines) {
      page.drawText(line || ' ', { x: margin + 24, y, size: 9.5, font, color: ink });
      y -= 13;
    }
    y -= 12;
  }
  footer();
}

/**
 * Create a flattened marked copy for issue or checking. The original drawing
 * bytes are read only and are never changed. Markers use the stored 0-1000
 * coordinate square measured from the top-left of the drawing.
 */
export async function buildAnnotatedDrawingPdf({ bytes, mediaType, fileName, annotations }: {
  bytes: Buffer;
  mediaType: string;
  fileName: string;
  annotations: readonly DrawingAnnotation[];
}): Promise<{ bytes: Buffer; pageCount: number; markerCount: number }> {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('The drawing file is empty.');
  const usable = sortAnnotations(annotations).slice(0, annotationExportLimit);
  for (const annotation of usable) {
    const problem = validAnnotationInput(annotation);
    if (problem) throw new Error(problem);
    if (!annotation.id || typeof annotation.id !== 'string') throw new Error('Annotation is not valid.');
  }
  const safeName = (typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'drawing').slice(0, 120);
  const markerRadius = 12;

  if (mediaType === 'application/pdf') {
    let pdf: PDFDocument;
    try {
      pdf = await PDFDocument.load(Uint8Array.from(bytes), { updateMetadata: false });
    } catch {
      throw new Error('The PDF drawing could not be opened for marking.');
    }
    if (pdf.getPageCount() < 1) throw new Error('The PDF drawing has no pages.');
    const { font, clean } = await embedTypeface(pdf, pdf);
    const page = pdf.getPage(0);
    const { width, height } = page.getSize();
    const radius = clamp(Math.min(width, height) * 0.018, 8, 18);
    usable.forEach((annotation, index) => {
      const x = clamp(annotation.x / 1000 * width, radius, Math.max(radius, width - radius));
      const y = height - clamp(annotation.y / 1000 * height, radius, Math.max(radius, height - radius));
      drawMarker(page, font, index + 1, x, y, radius);
    });
    legendPages(pdf, font, clean, safeName, usable);
    pdf.setTitle(`Marked drawing | ${safeName}`);
    pdf.setSubject('Flattened marked copy. Original drawing unchanged.');
    pdf.setCreator('Own. Studio Desk');
    return { bytes: Buffer.from(await pdf.save()), pageCount: pdf.getPageCount(), markerCount: usable.length };
  }

  let embedded: { width: number; height: number };
  const pdf = await PDFDocument.create();
  let image: Awaited<ReturnType<PDFDocument['embedPng']>>;
  if (mediaType === 'image/jpeg') {
    image = await pdf.embedJpg(bytes);
    embedded = { width: image.width, height: image.height };
  } else if (mediaType === 'image/png') {
    image = await pdf.embedPng(bytes);
    embedded = { width: image.width, height: image.height };
  } else if (mediaType === 'image/webp') {
    let png: Buffer;
    try {
      const sharpModule = await import('sharp');
      const sharp = sharpModule.default;
      png = await sharp(bytes).png().toBuffer();
    } catch {
      throw new Error('The WebP drawing could not be prepared for marking.');
    }
    image = await pdf.embedPng(png);
    embedded = { width: image.width, height: image.height };
  } else {
    throw new Error('Only PDF, JPEG, PNG and WebP drawings can be marked.');
  }

  const { font, clean } = await embedTypeface(pdf, pdf);
  const pageWidth = 842;
  const pageHeight = 595;
  const margin = 32;
  const availableWidth = pageWidth - margin * 2;
  const availableHeight = pageHeight - margin * 2;
  const scale = Math.min(availableWidth / embedded.width, availableHeight / embedded.height);
  const drawWidth = embedded.width * scale;
  const drawHeight = embedded.height * scale;
  const left = (pageWidth - drawWidth) / 2;
  const bottom = (pageHeight - drawHeight) / 2;
  const page = pdf.addPage([pageWidth, pageHeight]);
  page.drawImage(image, { x: left, y: bottom, width: drawWidth, height: drawHeight });
  const radius = clamp(Math.min(drawWidth, drawHeight) * 0.025, 8, 16);
  usable.forEach((annotation, index) => {
    const x = left + clamp(annotation.x / 1000 * drawWidth, radius, Math.max(radius, drawWidth - radius));
    const y = bottom + drawHeight - clamp(annotation.y / 1000 * drawHeight, radius, Math.max(radius, drawHeight - radius));
    drawMarker(page, font, index + 1, x, y, radius);
  });
  legendPages(pdf, font, clean, safeName, usable);
  pdf.setTitle(`Marked drawing | ${safeName}`);
  pdf.setSubject('Flattened marked copy. Original drawing unchanged.');
  pdf.setCreator('Own. Studio Desk');
  return { bytes: Buffer.from(await pdf.save()), pageCount: pdf.getPageCount(), markerCount: usable.length };
}
