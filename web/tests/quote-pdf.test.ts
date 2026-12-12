import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatPounds } from '../lib/growth.ts';
import { buildQuotePdf, type QuotePdfInput } from '../lib/quote-pdf.ts';

const input: QuotePdfInput = {
  reference: 'ENQ-024',
  clientName: 'Alex Sample',
  projectTitle: 'Garden Room Residence',
  scope: 'Kitchen and snug (phase 1) with new lighting and a window seat.',
  items: [
    { description: 'Design fee', amount_pence: 2_100_000 },
    { description: 'Site visits', amount_pence: 300_000 }
  ],
  totalPence: 2_400_000,
  sentOn: '2026-12-12',
  validUntil: '2027-01-11',
  version: 3
};

const asText = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

test('a quote becomes a valid one-page PDF with the studio, client and totals', () => {
  const bytes = buildQuotePdf(input);
  const text = asText(bytes);

  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.ok(text.includes('/Type /Page'));
  assert.ok(text.includes('/MediaBox [0 0 595 842]'));
  assert.ok(text.includes('/BaseFont /Helvetica'));
  assert.ok(text.includes('/Count 1'));
  assert.ok(text.includes('(Own. Interior Design)'));
  assert.ok(text.includes('(Alex Sample)'));
  assert.ok(text.includes('(Garden Room Residence)'));
  assert.ok(text.includes('(ENQ-024)'));
  assert.ok(text.includes('(Version 3)'));
  assert.ok(text.includes('(Total)'));
  assert.ok(text.includes('\\(phase 1\\)'));
  // The pound sign uses the WinAnsi code \243 in the content stream.
  assert.ok(text.includes(formatPounds(2_400_000).replace('£', '\\243')));
  assert.ok(text.includes('12 December 2026'));
  assert.ok(text.includes('11 January 2027'));
  assert.ok(bytes.length > 1_000);
});

test('the cross-reference table points at every object', () => {
  const text = asText(buildQuotePdf(input));
  const startxref = Number(text.match(/startxref\n(\d+)/)?.[1]);
  assert.ok(Number.isInteger(startxref) && startxref > 0);
  assert.ok(text.slice(startxref).startsWith('xref'));

  const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.ok(entries.length >= 6);
  entries.forEach((offset, index) => {
    assert.ok(text.slice(offset).startsWith(`${index + 1} 0 obj`), `object ${index + 1} offset is wrong`);
  });
});

test('a long scope and many items continue on a second page', () => {
  const bytes = buildQuotePdf({
    ...input,
    scope: 'The brief covers every room on the ground floor. '.repeat(40),
    items: Array.from({ length: 12 }, (_, index) => ({
      description: `Line ${index + 1}: a measured survey, drawings and a supplier visit for this room`,
      amount_pence: 100_000
    })),
    totalPence: 1_200_000
  });
  const text = asText(bytes);
  assert.ok(text.includes('/Count 2'));
  assert.equal((text.match(/\/Type \/Page\b/g) ?? []).length, 2);
  assert.ok(text.includes('(Quote continued)'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
});
