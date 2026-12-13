import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQuotePdf, type QuotePdfInput } from '../lib/quote-pdf.ts';

const base: QuotePdfInput = {
  reference: 'ENQ-024',
  clientName: 'Alex Sample',
  projectTitle: 'Garden Room Residence',
  scope: 'Kitchen and snug (phase 1) with new lighting and a window seat.',
  items: [{ description: 'Design fee', amount_pence: 2_100_000 }],
  totalPence: 2_100_000,
  sentOn: '2026-12-12',
  validUntil: '2027-01-11',
  version: 3
};

const long = 'Measured survey and drawings for the rear extension, a supplier visit, samples, a written schedule of works for the build team, and a second visit after the walls come down and the glazing is set.';

/** One entry per page: its content stream. The logo image is not a page. */
function pageStreams(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString('latin1');
  return text.split('stream\n').slice(1)
    .map((part) => part.split('\nendstream')[0])
    .filter((stream) => stream.includes(' Tj') && stream.includes('/F1'));
}

test('an amount stays on the page where its description starts', () => {
  // Ten short lines leave room for the next amount but not for the whole
  // description, which is where the old code split the item.
  const bytes = buildQuotePdf({
    ...base,
    items: [
      ...Array.from({ length: 10 }, (_, index) => ({
        description: `Filler ${index + 1}`, amount_pence: 100_000
      })),
      { description: long, amount_pence: 240_050 }
    ],
    totalPence: 10 * 100_000 + 240_050
  });
  const streams = pageStreams(bytes);
  assert.ok(streams.length >= 2, 'the quote needs two pages to test the split');

  const amountPages = streams.filter((stream) => stream.includes('2,400.50'));
  assert.equal(amountPages.length, 1, 'the amount is drawn once');

  const firstPage = streams.findIndex((stream) => stream.includes('Measured survey'));
  const lastPage = streams.findIndex((stream) => stream.includes('glazing is set'));
  assert.equal(firstPage, streams.indexOf(amountPages[0]), 'the amount starts with its description');
  assert.equal(lastPage, firstPage, 'the whole description stays on that page');
});

test('pence are shown on quote lines and the total adds up', () => {
  const items = [
    { description: 'Design fee', amount_pence: 240_050 },
    { description: 'Site visits', amount_pence: 9_950 }
  ];
  const totalPence = items.reduce((sum, item) => sum + item.amount_pence, 0);
  const text = Buffer.from(buildQuotePdf({ ...base, items, totalPence })).toString('latin1');

  // The pound sign is written as \243 in the WinAnsi content stream.
  assert.ok(text.includes('(\\2432,400.50)'), 'a line keeps its pence');
  assert.ok(text.includes('(\\24399.50)'), 'the second line keeps its pence');
  assert.ok(text.includes('(\\2432,500)'), 'the total is whole pounds');
  assert.ok(!text.includes('(\\2432,401)'), 'the old rounded amount is gone');
});
