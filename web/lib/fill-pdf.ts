import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { DocumentLayout } from './template-fields.ts';

export async function fillPdf(layout: DocumentLayout, master: Uint8Array, typeface: Uint8Array,
  values: Record<string, string>, visual?: Uint8Array) {
  const pdf = await PDFDocument.load(master);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(typeface, { subset: true });
  const glyphs = new Set(font.getCharacterSet());
  const page = pdf.getPage(0);
  const form = pdf.getForm();
  for (const widget of form.getFields()) form.removeField(widget);
  for (const field of Object.values(layout.fields)) {
    const value = values[field.id]?.trim();
    if (!value) continue;
    const [x, top, width, height] = field.box;
    const size = field.size;
    const measure = (line: string) => font.widthOfTextAtSize(line, size);
    const lines: string[] = [];
    for (const paragraph of value.split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if ([...word].some((c) => !glyphs.has(c.codePointAt(0)!))) {
          throw new Error(`Unsupported character in ${field.label}.`);
        }
        if (measure(word) > width - 3) throw new Error(`A word is too wide for ${field.label}.`);
        const next = line ? line + ' ' + word : word;
        if (measure(next) > width - 3) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      lines.push(line);
    }
    if ((lines.length - 1) * size * 1.32 + size * 1.15 > height) {
      throw new Error(`Shorten ${field.label} or move the extra text to a continuation sheet.`);
    }
    lines.forEach((line, index) => page.drawText(line, {
      x: field.right ? x + width - measure(line) - 2 : x + 1,
      y: page.getHeight() - top - size - index * size * 1.32,
      size, font, color: rgb(39 / 255, 36 / 255, 31 / 255)
    }));
  }
  if (layout.image) {
    if (!visual) throw new Error('Choose a 16:9 image for the concept board.');
    const image = visual[0] === 137 ? await pdf.embedPng(visual) : await pdf.embedJpg(visual);
    const [x, top, right, bottom] = layout.image;
    const width = right - x;
    const height = bottom - top;
    if (Math.abs(image.width / image.height / (width / height) - 1) > 0.015) {
      throw new Error('Choose a 16:9 image for the concept board.');
    }
    const area = { x, y: page.getHeight() - bottom, width, height };
    page.drawRectangle({ ...area, color: rgb(1, 1, 1) });
    page.drawImage(image, area);
  }
  return pdf.save();
}
