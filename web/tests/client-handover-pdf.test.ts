import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import layouts from '../brand/documents/Desk/catalogue.json' with { type: 'json' };
import { handoverReference, renderClientHandoverPdf } from '../lib/client-handover-pdf.ts';
import type { ClientHandover } from '../lib/client-handover.ts';

test('Own. handover master gets a versioned cover and complete multi-page safe continuation', async () => {
  const record: ClientHandover = {
    revision: 2,
    issued_at: '2026-01-12T12:00:00Z',
    signed_at: '2026-01-14T16:20:00Z',
    client_name: 'Alex Sample',
    completed_on: '2026-01-14',
    can_accept: false,
    final_schedule: 'Approved drawing W-100 Revision C; seating and cabinets only.',
    care: 'Care instruction: wipe the cabinet dry after cleaning. '.repeat(32),
    guarantees: 'Use the product support sheet. Please contact the studio for questions.',
    snag_snapshot: Array.from({ length: 11 }, (_, index) => ({
      area: `Room ${index + 1}`, description: 'Cabinet handle alignment checked in person.',
      closure: 'Handle level and fixed. VERIFIED-SAFELY.', closed_at: '2026-01-12T11:00:00Z'
    }))
  };
  const project = '20000000-0000-4000-8000-000000000001';
  const [master, font] = await Promise.all([
    readFile(join(process.cwd(),'brand/documents/PDF/21-project_handover.pdf')),
    readFile(join(process.cwd(),'brand/documents/Desk/R.ttf'))
  ]);
  const pdf = await renderClientHandoverPdf(layouts.project_handover, master, font, project, record);
  const reopened = await PDFDocument.load(pdf);
  assert.ok(reopened.getPageCount() >= 3);
  assert.match(reopened.getTitle() ?? '', /H-20000000-R2/);
  assert.equal(handoverReference(project,2), 'H-20000000-R2');
  assert.equal(reopened.getForm().getFields().length,0);
  if (process.env.OWN_CLIENT_HANDOVER_PDF_TEST_OUTPUT) {
    await writeFile(process.env.OWN_CLIENT_HANDOVER_PDF_TEST_OUTPUT,pdf);
  }
});
