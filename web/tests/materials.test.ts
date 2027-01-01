import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanMaterialInput, materialFromRow, validateMaterialInput, type MaterialInput } from '../lib/materials.ts';

const base: MaterialInput = {
  id: '10000000-0000-4000-8000-000000000001',
  projectId: '20000000-0000-4000-8000-000000000001',
  name: '  Honed limestone  ',
  supplier: 'Stone & Co',
  code: 'LIM-01',
  finish: 'Honed',
  fireRating: 'A1',
  fireSource: 'Supplier declaration, 2027',
  slipRating: 'R10',
  slipSource: 'Test certificate, 2027',
  careNotes: 'Use pH neutral cleaner.',
  installationNotes: 'Fix with recommended adhesive.',
  sourceUrl: 'https://supplier.example/limestone',
  approvalState: 'approved'
};

test('material validation accepts complete sourced records and cleans whitespace', () => {
  assert.deepEqual(validateMaterialInput(base), []);
  const clean = cleanMaterialInput(base);
  assert.ok(clean);
  assert.equal(clean.name, 'Honed limestone');
  assert.equal(clean.fireSource, 'Supplier declaration, 2027');
  assert.equal(clean.slipSource, 'Test certificate, 2027');
  assert.equal(clean.sourceUrl, 'https://supplier.example/limestone');
});

test('material validation rejects missing names, long text, bad urls and control characters', () => {
  assert.ok(validateMaterialInput({ ...base, name: '   ' }).some((item) => /Name/.test(item)));
  assert.ok(validateMaterialInput({ ...base, name: 'x'.repeat(161) }).some((item) => /Name/.test(item)));
  assert.ok(validateMaterialInput({ ...base, supplier: 'x'.repeat(121) }).some((item) => /Supplier/.test(item)));
  assert.ok(validateMaterialInput({ ...base, finish: 'bad\u0000finish' }).some((item) => /Finish/.test(item)));
  assert.ok(validateMaterialInput({ ...base, careNotes: 'x'.repeat(2001) }).some((item) => /Care/.test(item)));
  assert.ok(validateMaterialInput({ ...base, sourceUrl: 'http://supplier.example/item' }).some((item) => /Source link/.test(item)));
  assert.ok(validateMaterialInput({ ...base, sourceUrl: 'https://user:pass@supplier.example/item' }).some((item) => /Source link/.test(item)));
  assert.ok(validateMaterialInput({ ...base, sourceUrl: 'x'.repeat(2049) }).some((item) => /Source link/.test(item)));
  assert.ok(validateMaterialInput({ ...base, approvalState: 'live' as never }).some((item) => /approval state/.test(item)));
  assert.equal(cleanMaterialInput({ ...base, sourceUrl: 'http://supplier.example' }), null);
});

test('material validation requires a source for every fire and slip rating', () => {
  assert.ok(validateMaterialInput({ ...base, fireSource: null }).some((item) => /fire rating/.test(item)));
  assert.ok(validateMaterialInput({ ...base, fireSource: ' ' }).some((item) => /fire rating/.test(item)));
  assert.ok(validateMaterialInput({ ...base, slipSource: null }).some((item) => /slip rating/.test(item)));
  assert.deepEqual(validateMaterialInput({ ...base, fireRating: null, fireSource: null, slipRating: null, slipSource: null }), []);
});

test('material rows map defensively from snake_case and reject broken rows', () => {
  const mapped = materialFromRow({
    id: '10000000-0000-4000-8000-000000000001', project_id: null, name: 'Oak', supplier: 'Timber Co',
    code: null, finish: 'Oil', fire_rating: 'D-s2,d0', fire_source: 'Declaration', slip_rating: null,
    slip_source: null, care_notes: null, installation_notes: 'Secret fix', source_url: 'https://timber.example/oak',
    approval_state: 'pending'
  });
  assert.ok(mapped);
  assert.equal(mapped.projectId, null);
  assert.equal(mapped.approvalState, 'pending');
  assert.equal(mapped.fireRating, 'D-s2,d0');
  assert.equal(materialFromRow({ id: 'x', name: 'Oak', approval_state: 'live' }), null);
  assert.equal(materialFromRow({ id: 'x', name: ' ', approval_state: 'approved' }), null);
  assert.equal(materialFromRow({ id: 'x', name: 'Oak', approval_state: 'approved', source_url: 'http://bad' }), null);
  assert.equal(materialFromRow(null), null);
});
