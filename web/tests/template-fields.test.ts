import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { extractText } from 'unpdf';
import { editableCopy, fillCopy, missingFields, projectValues, sharedRegion } from '../lib/template-fields.ts';
import { fillPdf } from '../lib/fill-pdf.ts';
import layouts from '../brand/documents/Desk/catalogue.json' with { type: 'json' };
import catalogue from '../brand/emails/catalogue.json' with { type: 'json' };

const font = readFileSync('brand/documents/Desk/R.ttf');

test('all 27 filled brand masters export without fields and retain supplied content', async () => {
  for (const [key, layout] of Object.entries(layouts)) {
    const example = JSON.parse(readFileSync('brand/documents/Examples/' + key + '.json', 'utf8'));
    const master = readFileSync('brand/documents/PDF/' + layout.file);
    const bytes = await fillPdf(layout, master, font, example,
      key === 'concept_board' ? readFileSync('brand/documents/Examples/board.jpg') : undefined);
    const result = await PDFDocument.load(bytes);
    assert.equal(result.getForm().getFields().length, 0, key);
    const { text } = await extractText(new Uint8Array(bytes), { mergePages: true });
    assert.ok(text.includes(String(Object.values(example)[0]).split(/\s/)[0]), key);
  }
});

test('oversized copy and missing concept images stop export', async () => {
  const master = readFileSync('brand/documents/PDF/01-studio_letter.pdf');
  await assert.rejects(fillPdf(layouts.studio_letter, master, font, { letter: 'long '.repeat(3000) }), /Shorten/);
  await assert.rejects(fillPdf(layouts.concept_board, readFileSync('brand/documents/PDF/07-concept_board.pdf'), font, {}), /16:9/);
});

test('each email starts with editable wording and shared context, without proof filenames', () => {
  for (const key of Object.keys(catalogue)) {
    const copy = editableCopy(readFileSync('brand/emails/templates/' + key + '.txt', 'utf8'));
    assert.match(copy, /^{{greeting}} {{name}},/);
    assert.doesNotMatch(copy, /info@own-id/);
    assert.match(copy, /{{sign_off}}|{{signature}}/);
  }
  const values = projectValues({ id: '1', title: 'Garden Room', client_name: 'Alex Reed', location: 'Bath' });
  assert.equal(fillCopy('{{name}} · {{ project }} · {{location}}', values), 'Alex · Garden Room · Bath');
  assert.deepEqual(missingFields(['{{name}} {{terms}}', '{{terms}} {{constructor}}'], values), ['constructor', 'terms']);
});

test('document fields share the project, correspondence date and matching financial values', () => {
  const tokens = ['reference', 'amount', 'valid_until'];
  assert.equal(sharedRegion('quotation_no', tokens), 'reference');
  assert.equal(sharedRegion('issue_date', tokens), 'today');
  assert.equal(sharedRegion('total_gbp', tokens), 'amount');
  assert.equal(sharedRegion('valid_until', tokens), 'valid_until');
  assert.equal(sharedRegion('row1_amount', tokens), null);
});
