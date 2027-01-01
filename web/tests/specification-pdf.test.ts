import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { extractText, getDocumentProxy } from 'unpdf';
import type { SpecPackPayload } from '../lib/specification.ts';
import { buildSpecPdf, specPdfStamp } from '../lib/specification-pdf.ts';

const sections = [
  ['project', 'Project and revision', 'Maple House kitchen and dining room. Project version 4, drawing revision C.'],
  ['drawings', 'Drawings and space references', 'Drawing K-101 Rev C. Confirmed brief directions are unconfirmed imagery unless a point is marked measured.'],
  ['materials', 'Finishes and materials schedule', 'Approved material records only. Missing ratings stay to confirm.'],
  ['technical', 'Technical specification', 'Kitchen joinery in approved finish. Dimensions to confirm from the verified survey.'],
  ['installation', 'Contractor installation notes', 'Install to approved material notes. Check all services before fitting.'],
  ['exclusions', 'Exclusions, assumptions and open information', 'Assumption to confirm: ceiling height. Open information: window schedule to confirm.']
].map(([key, title, body]) => ({ key, title, body }));

const sample = {
  projectId: '20000000-0000-4000-8000-000000000001',
  version: 2,
  projectTitle: 'Maple House kitchen',
  revisionLabel: 'Drawing revision C',
  generatedAt: '2027-01-04T10:00:00.000Z',
  sections,
  materials: [{
    name: 'Painted oak veneer', supplier: 'Local joinery', code: 'OAK-01', finish: 'Warm matt',
    fireRating: 'Class C-s2,d0', fireSource: 'Supplier datasheet', slipRating: '', slipSource: '',
    careNotes: 'Damp cloth only', installationNotes: 'Acclimatise for 48 hours', sourceUrl: 'https://example.com/oak'
  }],
  sources: [{ kind: 'project', id: 'p1', label: 'Project brief version 4' }],
  assumptions: ['Ceiling height is unverified.'],
  unknowns: ['Window schedule to confirm.']
} as unknown as SpecPackPayload;

test('stamps name draft, approved and superseded states', () => {
  assert.equal(specPdfStamp('draft', 2), 'DRAFT - NOT APPROVED');
  assert.match(specPdfStamp('approved', 2), /^APPROVED/);
  assert.match(specPdfStamp('superseded', 2), /^SUPERSEDED/);
});

test('a draft specification PDF carries project, sections, materials, sources and page numbers', async () => {
  const draft = await buildSpecPdf(sample, 'draft');
  assert.equal(Buffer.from(draft).subarray(0, 5).toString('ascii'), '%PDF-');
  const pdf = await PDFDocument.load(draft);
  assert.ok(pdf.getPageCount() >= 1);
  const proxy = await getDocumentProxy(new Uint8Array(draft));
  const { text } = await extractText(proxy, { mergePages: true });
  assert.match(text, /Maple House kitchen/);
  assert.match(text, /DRAFT - NOT APPROVED/);
  assert.match(text, /Page 1 of/);
  assert.match(text, /Project and revision/);
  assert.match(text, /Finishes and materials schedule/);
  assert.match(text, /Painted oak veneer/);
  assert.match(text, /Project brief version 4/);
});

test('approved output differs from draft and carries the approved stamp', async () => {
  const draft = await buildSpecPdf(sample, 'draft');
  const approved = await buildSpecPdf(sample, 'approved');
  assert.notDeepEqual(Buffer.from(draft), Buffer.from(approved));
  const proxy = await getDocumentProxy(new Uint8Array(approved));
  const { text } = await extractText(proxy, { mergePages: true });
  assert.match(text, /APPROVED/);
  assert.match(text, /Page 1 of/);
  assert.doesNotMatch(text, /DRAFT - NOT APPROVED/);
});

test('long specifications paginate with a page number on every page', async () => {
  const long = {
    ...sample,
    sections: sections.map((section) => ({
      ...section,
      body: `${section.body}\n\n${'Long specification paragraph with dimensions to confirm. '.repeat(section.key === 'technical' ? 90 : 25)}`
    })),
    materials: Array.from({ length: 45 }, (_, index) => ({
      name: `Material ${index + 1}`,
      supplier: 'Supplier',
      code: `M-${index + 1}`,
      finish: 'Finish to confirm',
      fireRating: '',
      fireSource: '',
      slipRating: '',
      slipSource: '',
      careNotes: 'Care to confirm',
      installationNotes: 'Install to approved notes',
      sourceUrl: ''
    }))
  } as unknown as SpecPackPayload;
  const bytes = await buildSpecPdf(long, 'draft');
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() > 2);
  const proxy = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(proxy, { mergePages: true });
  assert.match(text, new RegExp(`Page 1 of ${pdf.getPageCount()}`));
  assert.match(text, new RegExp(`Page ${pdf.getPageCount()} of ${pdf.getPageCount()}`));
});
