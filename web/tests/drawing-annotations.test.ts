import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import {
  annotationExportLimit, buildAnnotatedDrawingPdf, sortAnnotations, validAnnotationInput,
  type DrawingAnnotation
} from '../lib/drawing-annotations.ts';

const base = { id: 'a', x: 500, y: 500, kind: 'note' as const, text: 'Check the socket height.', status: 'open' as const };

async function tinyPdf() {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 300]);
  return Buffer.from(await pdf.save());
}

async function tinyImage(format: 'png' | 'webp') {
  const sharpModule = await import('sharp');
  const image = sharpModule.default({ create: { width: 20, height: 10, channels: 4, background: { r: 245, g: 240, b: 230, alpha: 1 } } });
  return format === 'png' ? image.png().toBuffer() : image.webp().toBuffer();
}

test('annotation coordinates, kind and text are validated', () => {
  assert.equal(validAnnotationInput(base), null);
  assert.equal(validAnnotationInput({ ...base, x: 0, y: 1000 }), null);
  for (const x of [-1, 1001, 12.5, Number.NaN]) assert.match(validAnnotationInput({ ...base, x }) ?? '', /whole number/);
  assert.match(validAnnotationInput({ ...base, y: 1001 }) ?? '', /whole number/);
  assert.match(validAnnotationInput({ ...base, kind: 'defect' }) ?? '', /issue, question, check or note/);
  assert.match(validAnnotationInput({ ...base, text: '   ' }) ?? '', /1 to 1000/);
  assert.match(validAnnotationInput({ ...base, text: 'x'.repeat(1001) }) ?? '', /1 to 1000/);
  assert.match(validAnnotationInput({ ...base, text: 'bad\u0007note' }) ?? '', /control/);
  assert.equal(validAnnotationInput({ ...base, text: 'Line one\nLine two' }), null);
});

test('annotations sort stably without changing the source list', () => {
  const rows: DrawingAnnotation[] = [
    { ...base, id: 'b', created_at: '2027-01-01T10:00:00Z' },
    { ...base, id: 'a', created_at: '2027-01-01T10:00:00Z' },
    { ...base, id: 'c', created_at: '2027-01-01T09:00:00Z' }
  ];
  const sorted = sortAnnotations(rows);
  assert.deepEqual(sorted.map((row) => row.id), ['c', 'a', 'b']);
  assert.deepEqual(rows.map((row) => row.id), ['b', 'a', 'c']);
});

test('a PDF drawing keeps its original bytes and gains numbered markers and a legend', async () => {
  const original = await tinyPdf();
  const snapshot = Buffer.from(original);
  const result = await buildAnnotatedDrawingPdf({
    bytes: original, mediaType: 'application/pdf', fileName: 'Ground floor plan.pdf',
    annotations: [
      { ...base, id: 'one', x: 100, y: 150, text: 'Socket height may not suit the desk.' },
      { ...base, id: 'two', x: 900, y: 850, kind: 'question', status: 'resolved', text: 'Confirm door swing.' }
    ]
  });
  assert.equal(result.bytes.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.equal(result.markerCount, 2);
  assert.ok(result.pageCount >= 2);
  assert.deepEqual(original, snapshot);
  const reloaded = await PDFDocument.load(result.bytes);
  assert.equal(reloaded.getPageCount(), result.pageCount);
});

test('image drawings are placed on a landscape page with markers and a legend', async () => {
  for (const [format, mediaType] of [['png', 'image/png'], ['webp', 'image/webp']] as const) {
    const original = await tinyImage(format);
    const snapshot = Buffer.from(original);
    const result = await buildAnnotatedDrawingPdf({
      bytes: original, mediaType, fileName: `Plan.${format}`,
      annotations: [{ ...base, id: 'mark', x: 250, y: 750, kind: 'issue', text: 'Check the opening width.' }]
    });
    assert.equal(result.bytes.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(result.markerCount, 1);
    assert.ok(result.pageCount >= 2);
    assert.deepEqual(original, snapshot);
  }
});

test('export caps marks at the limit and rejects invalid rows or media', async () => {
  const original = await tinyPdf();
  const many = Array.from({ length: annotationExportLimit + 5 }, (_, index) => ({
    ...base, id: `mark-${String(index).padStart(3, '0')}`, text: `Mark ${index}`
  }));
  const capped = await buildAnnotatedDrawingPdf({ bytes: original, mediaType: 'application/pdf', fileName: 'plan.pdf', annotations: many });
  assert.equal(capped.markerCount, annotationExportLimit);
  await assert.rejects(buildAnnotatedDrawingPdf({
    bytes: original, mediaType: 'application/pdf', fileName: 'plan.pdf', annotations: [{ ...base, x: 2000 }]
  }), /whole number/);
  await assert.rejects(buildAnnotatedDrawingPdf({
    bytes: original, mediaType: 'image/gif', fileName: 'plan.gif', annotations: []
  }), /Only PDF, JPEG, PNG and WebP/);
  await assert.rejects(buildAnnotatedDrawingPdf({
    bytes: Buffer.from('not a pdf'), mediaType: 'application/pdf', fileName: 'bad.pdf', annotations: []
  }), /could not be opened/);
});

test('annotation server helpers refuse bad ids and staff edits before touching the database', async () => {
  const { registerHooks } = await import('node:module');
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
    }
  });
  try {
    const server = await import('../lib/drawing-annotations-server.ts');
    const db = {} as never;
    const bad = await server.addDrawingAnnotation(db, { drawingFileId: 'bad', ...base });
    assert.equal(bad.ok, false);
    assert.match('error' in bad ? bad.error : '', /could not be found/);
    const badMark = await server.addDrawingAnnotation(db, { drawingFileId: '30000000-0000-4000-8000-000000000001', ...base, x: 2000 });
    assert.equal(badMark.ok, false);
    assert.match('error' in badMark ? badMark.error : '', /whole number/);
    assert.equal((await server.updateDrawingAnnotation(db, { id: '30000000-0000-4000-8000-000000000002', status: 'resolved' }, false)).ok, false);
    assert.equal(await server.deleteDrawingAnnotation(db, '30000000-0000-4000-8000-000000000002', false), false);
    assert.deepEqual(await server.listDrawingAnnotations(db, 'bad'), []);
  } finally {
    hooks.deregister();
  }
});
