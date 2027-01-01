import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { cleanDrawingName, drawingExtensions, drawingFileLimit, drawingFileType, isDrawingMediaType } from '../lib/drawing-files.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { deleteDrawingFile, uploadDrawingFile } = await import('../lib/drawing-files-server.ts');
hooks.deregister();

const pdf = Buffer.from('%PDF-1.7\n');
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('image')]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('image')]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from('image')]);

test('drawing file types come from bytes and keep the 25 MB limit', () => {
  assert.equal(drawingFileLimit, 25 * 1024 * 1024);
  assert.equal(drawingFileType(pdf), 'application/pdf');
  assert.equal(drawingFileType(png), 'image/png');
  assert.equal(drawingFileType(jpeg), 'image/jpeg');
  assert.equal(drawingFileType(webp), 'image/webp');
  assert.equal(drawingFileType(Buffer.from('<svg></svg>')), null);
  assert.equal(drawingFileType(Buffer.from('GIF89a')), null);
  assert.equal(drawingFileType(Buffer.alloc(0)), null);
  assert.equal(drawingFileType(Buffer.from('%PDF')), null);
  assert.equal(isDrawingMediaType('application/pdf'), true);
  assert.equal(isDrawingMediaType('image/webp'), true);
  assert.equal(isDrawingMediaType('image/gif'), false);
  assert.equal(drawingExtensions['application/pdf'], 'pdf');
  assert.equal(drawingExtensions['image/jpeg'], 'jpg');
});

test('drawing names are plain and bounded', () => {
  assert.equal(cleanDrawingName('  Ground floor\nplan.pdf  '), 'Ground floor plan.pdf');
  assert.equal(cleanDrawingName('a/b\\c\u0000.pdf'), 'a_b_c_.pdf');
  assert.equal(cleanDrawingName('x'.repeat(200)).length, 180);
  assert.equal(cleanDrawingName(null), '');
  assert.equal(cleanDrawingName(42), '');
});

function fakeDb(issue: unknown) {
  const builder = (result: unknown) => {
    const query: Record<string, unknown> = { eq: () => query, maybeSingle: async () => result };
    return query;
  };
  return { from: () => ({ select: () => builder(issue) }) } as never;
}

test('drawing upload validates project, issue, names and bytes before storage and delete is owner only', async () => {
  const projectId = '20000000-0000-4000-8000-000000000001';
  const issueId = '30000000-0000-4000-8000-000000000001';
  const activeIssue = { data: { id: issueId, revision: 'A', voided_at: null }, error: null };
  const upload = (db: unknown, input: Record<string, unknown>) => uploadDrawingFile(db as never, input as never);
  assert.deepEqual(await upload(fakeDb(activeIssue), { projectId: 'bad', drawingIssueId: issueId, file: { name: 'plan.pdf', content: pdf } }),
    { ok: false, error: 'Choose a project and drawing issue first.' });
  assert.deepEqual(await upload(fakeDb({ data: null, error: null }), { projectId, drawingIssueId: issueId, file: { name: 'plan.pdf', content: pdf } }),
    { ok: false, error: 'That drawing issue could not be found on this project.' });
  assert.deepEqual(await upload(fakeDb({ data: { id: issueId, revision: 'A', voided_at: '2026-12-02T00:00:00Z' }, error: null }),
    { projectId, drawingIssueId: issueId, file: { name: 'plan.pdf', content: pdf } }),
    { ok: false, error: 'That drawing issue was marked as recorded in error.' });
  assert.deepEqual(await upload(fakeDb(activeIssue), { projectId, drawingIssueId: issueId, file: { name: ' ', content: pdf } }),
    { ok: false, error: 'Give the drawing a name and try again.' });
  assert.deepEqual(await upload(fakeDb(activeIssue), { projectId, drawingIssueId: issueId, file: { name: 'plan.svg', content: Buffer.from('<svg />') } }),
    { ok: false, error: 'Use a PDF, JPEG, PNG or WebP drawing file.' });
  assert.deepEqual(await upload(fakeDb(activeIssue), { projectId, drawingIssueId: issueId, file: { name: 'plan.pdf', content: Buffer.alloc(0) } }),
    { ok: false, error: 'The drawing file is empty.' });
  assert.deepEqual(await upload(fakeDb(activeIssue), { projectId, drawingIssueId: issueId, file: { name: 'plan.pdf', content: Buffer.alloc(25 * 1024 * 1024 + 1, 1) } }),
    { ok: false, error: 'Choose a drawing file under 25 MB.' });
  assert.equal(await deleteDrawingFile(fakeDb(activeIssue), issueId, false), false);
  assert.equal(await deleteDrawingFile(fakeDb(activeIssue), 'bad', true), false);
});
