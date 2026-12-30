import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFPage } from 'pdf-lib';
import type { ClientHandover } from './client-handover.ts';
import type { DocumentLayout } from './template-fields.ts';
import { fillPdf } from './fill-pdf.ts';

const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/London' });
const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

export function handoverReference(projectId: string, revision: number) {
  return `H-${projectId.slice(0, 8).toUpperCase()}-R${revision}`;
}

export async function renderClientHandoverPdf(
  layout: DocumentLayout, master: Uint8Array, typeface: Uint8Array,
  projectId: string, record: ClientHandover
) {
  const contents: [string, string][] = [
    ['Final drawings and finishes', record.final_schedule],
    ['Care guidance', record.care],
    ['Guarantees and support', record.guarantees],
    ['Closeout record', record.snag_snapshot.length
      ? record.snag_snapshot.map((snag) => `${snag.area}: ${snag.description}\n${snag.closure ?? ''}`).join('\n\n')
      : 'The studio confirmed that no snags were open at this issue.'],
    ['Receipt', record.signed_at && record.client_name
      ? `Acknowledged by ${record.client_name} on ${stamp.format(new Date(record.signed_at))} London time.\nThis is a recorded acknowledgement of this handover, not a digital signature.`
      : 'Issued by the studio. The named client has not acknowledged this revision.']
  ];
  if (contents.reduce((count, [, body]) => count + body.length, 0) > 75_000) {
    throw new Error('The full snapshot exceeds the PDF size limit. The same record remains available in Client Viewer.');
  }
  const ref = handoverReference(projectId, record.revision);
  const cover = await fillPdf(layout, master, typeface, {
    project: 'Own. Studio Desk',
    reference: ref,
    issued: date.format(new Date(record.issued_at)),
    what_s_included: 'See the full issued drawing and finishes record on the following pages.',
    looking_after_it: 'Care and guarantees are included in the issued snapshot.',
    outstanding_work: 'See the recorded closeout notes. Later matters do not alter this issued revision.',
    received_by: record.signed_at ? 'Acknowledged in Client Viewer. See the receipt section.' : 'Issued, not yet acknowledged.'
  });
  const pdf = await PDFDocument.load(cover, { updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(typeface, { subset: true });
  const supported = new Set(font.getCharacterSet());
  const printable = (text: string) => Array.from(text).map((glyph) => {
    const code = glyph.codePointAt(0)!;
    return glyph === '\n' || (code >= 32 && supported.has(code)) ? glyph : `[U+${code.toString(16).toUpperCase().padStart(4, '0')}]`;
  }).join('');
  const ink = rgb(39/255, 36/255, 31/255);
  const muted = rgb(94/255, 87/255, 76/255);
  const rule = rgb(232/255, 225/255, 215/255);
  const { width, height } = pdf.getPage(0).getSize();
  const margin = 44;
  const size = 10.5;
  const lineHeight = 15;
  const maxWidth = width - 2 * margin;
  const measure = (line: string) => font.widthOfTextAtSize(line, size);
  let page: PDFPage;
  let y: number;
  function nextPage() {
    page = pdf.addPage([width, height]);
    page.drawText('OWN. INTERIOR DESIGN', { x: margin, y: height-55, size: 12, font, color: ink });
    page.drawText(ref, { x: margin, y: height-78, size: 10, font, color: muted });
    page.drawLine({ start: { x: margin, y: height-92 }, end: { x: width-margin, y: height-92 }, color: rule });
    page.drawText(`Snapshot continuation | Page ${pdf.getPageCount()}`, { x: margin, y: 34, size: 9, font, color: muted });
    y = height - 124;
  }
  function wrapped(body: string) {
    const lines: string[] = [];
    for (const paragraph of printable(body.replaceAll('\r\n','\n').replaceAll('\t',' ')).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if (measure(word) > maxWidth) {
          if (line) { lines.push(line); line = ''; }
          for (const ch of word) {
            if (measure(line+ch) > maxWidth) { lines.push(line); line = ''; }
            line += ch;
          }
        } else {
          const next = line ? `${line} ${word}` : word;
          if (measure(next) > maxWidth) { lines.push(line); line = word; }
          else line = next;
        }
      }
      lines.push(line);
    }
    return lines;
  }
  nextPage();
  for (const [heading, body] of contents) {
    if (y! < 106) nextPage();
    page!.drawText(heading, { x: margin, y: y!, size: 14, font, color: ink });
    y! -= 23;
    for (const line of wrapped(body)) {
      if (y! < 63) nextPage();
      if (line) page!.drawText(line, { x: margin, y: y!, size, font, color: ink });
      y! -= lineHeight;
    }
    y! -= 14;
  }
  pdf.setTitle(`Own. Studio Desk | Handover ${ref}`);
  pdf.setCreationDate(new Date(record.issued_at));
  pdf.setModificationDate(new Date(record.signed_at ?? record.issued_at));
  return pdf.save();
}
