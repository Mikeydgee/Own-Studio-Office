import assert from 'node:assert/strict';
import { test } from 'node:test';
import { specificationView } from '../lib/specification-view.ts';

const projectId = '20000000-0000-4000-8000-000000000001';
const packId = '40000000-0000-4000-8000-000000000001';

const sections = [
  ['project', 'Project and revision', 'Maple House project record.'],
  ['drawings', 'Drawing and space references', 'Drawing K-101 revision C.'],
  ['materials', 'Finishes and materials schedule', 'Approved materials only.'],
  ['technical', 'Technical specification', 'Technical narrative to confirm.'],
  ['installation', 'Contractor installation notes', 'Installation notes to confirm.'],
  ['exclusions', 'Exclusions, assumptions and open information', 'Assumption (to confirm): ceiling height.']
].map(([key, title, body]) => ({ key, title, body }));

const payload = (version: number) => ({
  projectId,
  version,
  projectTitle: 'Maple House',
  revisionLabel: 'Revision C',
  generatedAt: '2027-01-04T10:00:00.000Z',
  sections,
  materials: [{
    name: 'Painted oak veneer', supplier: 'Local joinery', code: 'OAK-01', finish: 'Warm matt',
    fireRating: null, fireSource: null, slipRating: null, slipSource: null,
    careNotes: 'Damp cloth only', installationNotes: 'Acclimatise for 48 hours', sourceUrl: 'https://example.com/oak'
  }],
  sources: [{ kind: 'project', id: projectId, label: 'Project: Maple House' }],
  assumptions: ['Assumption (to confirm): ceiling height is unverified.'],
  unknowns: ['Window schedule to confirm.']
});

const pack = (id: string, version: number, status: string, data: unknown = payload(version)) => ({
  id, project_id: projectId, version, status, payload: data,
  sources: [], created_at: '2027-01-04T10:00:00.000Z',
  approved_at: status === 'draft' ? null : '2027-01-04T11:00:00.000Z',
  superseded_at: status === 'superseded' ? '2027-01-05T11:00:00.000Z' : null
});

const material = (id: string, name: string, state: string) => ({
  id, project_id: projectId, name, supplier: 'Supplier', code: 'C-1', finish: 'Matt',
  fire_rating: null, fire_source: null, slip_rating: null, slip_source: null,
  care_notes: 'Damp cloth', installation_notes: 'Fit carefully', source_url: 'https://example.com/material',
  approval_state: state
});

test('specification view is empty with no packs or materials', () => {
  const view = specificationView([], []);
  assert.equal(view.empty, true);
  assert.equal(view.approved, null);
  assert.deepEqual(view.drafts, []);
  assert.deepEqual(view.archived, []);
  assert.equal(view.counts.total, 0);
});

test('specification view separates approved, drafts and archived packs by version', () => {
  const view = specificationView([
    pack('40000000-0000-4000-8000-000000000002', 1, 'superseded'),
    pack('40000000-0000-4000-8000-000000000003', 3, 'draft'),
    pack(packId, 2, 'approved')
  ], [material('50000000-0000-4000-8000-000000000001', 'Oak', 'approved'),
    material('50000000-0000-4000-8000-000000000002', 'Brass', 'pending')]);
  assert.equal(view.empty, false);
  assert.equal(view.approved?.id, packId);
  assert.equal(view.approved?.statusLabel, 'Approved specification');
  assert.equal(view.approved?.pdfHref, `/api/spec-packs/${packId}/pdf`);
  assert.equal(view.approved?.editable, false);
  assert.equal(view.approved?.approvedAt, '2027-01-04T11:00:00.000Z');
  assert.deepEqual(view.drafts.map((item) => item.version), [3]);
  assert.equal(view.drafts[0].editable, true);
  assert.deepEqual(view.archived.map((item) => item.version), [1]);
  assert.equal(view.approved?.approvalProblems.length, 0);
  assert.equal(view.counts.materialsApproved, 1);
  assert.equal(view.counts.materialsPending, 1);
  assert.equal(view.materials.find((item) => item.name === 'Oak')?.statusLabel, 'Approved');
  assert.equal(view.materials.find((item) => item.name === 'Brass')?.statusLabel, 'Pending approval');
});

test('specification view reports approval problems and keeps an unreadable payload blocked', () => {
  const brokenMaterials = { ...payload(4), materials: [] };
  const broken = pack('40000000-0000-4000-8000-000000000004', 4, 'draft', brokenMaterials);
  const corrupt = pack('40000000-0000-4000-8000-000000000005', 5, 'draft', { nonsense: true });
  const view = specificationView([broken, corrupt], []);
  assert.equal(view.drafts.length, 2);
  assert.ok(view.drafts.find((item) => item.id === broken.id)?.approvalProblems
    .some((problem) => /approved material/i.test(problem)));
  const bad = view.drafts.find((item) => item.id === corrupt.id);
  assert.equal(bad?.payload, null);
  assert.equal(bad?.editable, false);
  assert.match(bad?.approvalProblems[0] ?? '', /could not be read/);
});

test('specification view skips malformed rows and caps untrusted text without throwing', () => {
  const rows = [
    { id: 'not-a-uuid', version: 1, status: 'draft', payload: payload(1) },
    { id: packId, version: 0, status: 'draft', payload: payload(1) },
    { id: '40000000-0000-4000-8000-000000000006', version: 1, status: 'unknown', payload: payload(1) },
    null,
    material('bad', 'Bad', 'approved')
  ];
  const view = specificationView(rows, rows);
  assert.equal(view.empty, true);
  assert.equal(view.counts.total, 0);
  assert.equal(view.counts.materialsTotal, 0);

  const longMaterial = material('50000000-0000-4000-8000-000000000003', 'X'.repeat(500), 'approved');
  longMaterial.source_url = 'javascript:alert(1)';
  const capped = specificationView([], [longMaterial]);
  assert.equal(capped.materials.length, 1);
  assert.equal(capped.materials[0].name.length, 160);
  assert.equal(capped.materials[0].sourceUrl, '');
});
