import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inputFile, limitedBody } from '../lib/attachment-input.ts';
import { documentExcerpt } from '../lib/document-text.ts';

function samplePdf() {
  const page = 'BT /F1 18 Tf 30 80 Td (Kitchen ceiling 2400 mm) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 130] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`
  ];
  let text = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = text.length;
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n `;
  });
  const xref = text.length;
  return Buffer.from(`${text}xref\n0 6\n0000000000 65535 f \n${offsets.join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

test('intake verifies file signatures and limits uploads while extracting bounded PDF text', async () => {
  const pdf = samplePdf();
  assert.equal(inputFile('plan.pdf', 'application/pdf', pdf)?.name, 'plan.pdf');
  assert.equal(inputFile('plan.png', 'image/png', pdf), null);
  assert.equal(inputFile('index.svg', 'image/svg+xml', Buffer.from('<svg />')), null);
  assert.equal(await limitedBody(new Response('too large').body, 4), null);
  assert.equal(await documentExcerpt('application/pdf', pdf), 'Kitchen ceiling 2400 mm');
});
