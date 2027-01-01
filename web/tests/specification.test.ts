import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MaterialRecord } from '../lib/materials.ts';
import {
  buildSpecPack, editSpecSection, parseSpecDraft, parseSpecPayload, specApprovalProblems, specApprovalReady,
  specDraftPrompt, specSectionKeys, type SpecPackInput
} from '../lib/specification.ts';

const projectId = '20000000-0000-4000-8000-000000000001';
const material = (overrides: Partial<MaterialRecord> = {}): MaterialRecord => ({
  id: '30000000-0000-4000-8000-000000000001', projectId, name: 'Honed limestone', supplier: 'Stone & Co',
  code: 'LIM-01', finish: 'Honed', fireRating: 'A1', fireSource: 'Supplier declaration 2027',
  slipRating: 'R10', slipSource: 'Test certificate 2027', careNotes: 'pH neutral cleaner',
  installationNotes: 'Fix with recommended adhesive', sourceUrl: 'https://supplier.example/limestone',
  approvalState: 'approved', ...overrides
});

const input = (overrides: Partial<SpecPackInput> = {}): SpecPackInput => ({
  project: { id: projectId, title: 'Maple House', description: 'Kitchen and utility refurbishment', rooms: ['Kitchen', 'Utility'], location: 'Nottingham', version: 3 },
  revisionLabel: 'Rev C - tender',
  drawings: [{ id: '40000000-0000-4000-8000-000000000001', drawingRef: 'DWG-01', revision: 'C' }],
  spaceReview: { id: '50000000-0000-4000-8000-000000000001', evidenceSummary: 'Unmeasured kitchen plan with a rear window.', directions: [{ name: 'Island cooking' }, { name: 'Run of tall units' }], confirmedAt: '2027-01-01T10:00:00Z' },
  measurements: [{ id: '60000000-0000-4000-8000-000000000001', room: 'Kitchen', metric: 'ceiling-height', valueMm: 2450, source: 'DWG-01 rev C' }],
  sourcingItems: [
    { id: '70000000-0000-4000-8000-000000000001', room: 'Kitchen', title: 'Limestone floor', supplier: 'Stone & Co', status: 'approved' },
    { id: '70000000-0000-4000-8000-000000000002', room: 'Utility', title: 'Voided tap', status: 'proposed', voided_at: '2027-01-01T09:00:00Z' }
  ],
  materials: [material(), material({ id: '30000000-0000-4000-8000-000000000002', name: 'Pending oak', approvalState: 'pending' })],
  generatedAt: '2027-01-01T12:00:00.000Z',
  ...overrides
});

test('specification builder creates all six sections from approved data only', () => {
  const pack = buildSpecPack(input());
  assert.deepEqual(pack.sections.map((section) => section.key), [...specSectionKeys]);
  assert.ok(pack.sections.every((section) => section.title.length > 0 && section.body.length > 0));
  assert.deepEqual(pack.materials.map((row) => row.name), ['Honed limestone']);
  assert.match(pack.sections.find((s) => s.key === 'materials')!.body, /A1 \(source: Supplier declaration 2027\)/);
  assert.match(pack.sections.find((s) => s.key === 'materials')!.body, /R10 \(source: Test certificate 2027\)/);
  assert.match(pack.sections.find((s) => s.key === 'drawings')!.body, /Kitchen · ceiling-height: 2450 mm \(verified; source: DWG-01 rev C\)/);
  assert.match(pack.sections.find((s) => s.key === 'drawings')!.body, /unconfirmed unless a point is explicitly labelled measured/);
  assert.match(pack.sections.find((s) => s.key === 'technical')!.body, /Limestone floor/);
  assert.doesNotMatch(JSON.stringify(pack), /Pending oak|Voided tap/);
  assert.ok(pack.sources.some((source) => source.kind === 'project' && source.id === projectId));
  assert.ok(pack.sources.some((source) => source.kind === 'material' && source.label === 'Honed limestone'));
  assert.ok(pack.unknowns.every((item) => /to confirm/i.test(item)));
  assert.ok(pack.assumptions.every((item) => /to confirm/i.test(item)));
});

test('missing fields are marked to confirm and no dimension or rating is invented', () => {
  const pack = buildSpecPack(input({
    project: { id: projectId, title: 'Bare project' }, revisionLabel: '',
    drawings: [], spaceReview: null, measurements: [], sourcingItems: [], materials: [],
    draft: undefined
  }));
  const body = pack.sections.map((section) => section.body).join('\n');
  assert.match(body, /Project description: to confirm/);
  assert.match(body, /Project rooms: to confirm/);
  assert.match(body, /No verified measurements recorded\. Dimensions to confirm\./);
  assert.match(body, /No approved materials are available/);
  assert.match(body, /Technical specification narrative to confirm\./);
  assert.match(body, /Installation notes to confirm\./);
  assert.doesNotMatch(body, /\b\d{3,4} mm\b/);
  assert.ok(pack.unknowns.some((item) => /Approved materials to confirm/.test(item)));
  assert.ok(pack.assumptions.every((item) => /to confirm/i.test(item)));
});

test('approved material with an unsourced rating never shows that rating as a fact', () => {
  const invalid = { ...material(), id: '30000000-0000-4000-8000-000000000003', name: 'Unknown board', fireSource: null, slipSource: null };
  const pack = buildSpecPack(input({ materials: [invalid] }));
  const materials = pack.sections.find((section) => section.key === 'materials')!.body;
  assert.match(materials, /Fire rating: to confirm/);
  assert.match(materials, /Slip rating: to confirm/);
  assert.ok(pack.unknowns.some((item) => /Unknown board fire rating and source to confirm/.test(item)));
  assert.ok(specApprovalProblems(pack).some((problem) => /fire rating without a source/.test(problem)));
});

test('optional AI draft text is labelled and parsing rejects broken drafts', () => {
  const pack = buildSpecPack(input({ draft: { technicalSpecification: 'Fix the limestone floor as specified.', contractorInstallationNotes: 'Allow 48 hours before sealing.' } }));
  assert.match(pack.sections.find((s) => s.key === 'technical')!.body, /AI draft - check before approval:\nFix the limestone floor as specified\./);
  assert.match(pack.sections.find((s) => s.key === 'installation')!.body, /AI draft - check before approval:\nAllow 48 hours before sealing\./);
  assert.deepEqual(parseSpecDraft('```json\n{"technicalSpecification":"Text","contractorInstallationNotes":"Notes"}\n```'), { technicalSpecification: 'Text', contractorInstallationNotes: 'Notes' });
  assert.equal(parseSpecDraft({ technicalSpecification: 'Only one' }), null);
  assert.equal(parseSpecDraft('not json'), null);
  assert.match(specDraftPrompt(), /Never invent a dimension, product code, rating/);
  assert.match(specDraftPrompt(), /to confirm/);
});

test('payload parser, section edit and approval checks are strict', () => {
  const pack = buildSpecPack(input());
  const draft = { ...pack, version: 2 };
  assert.deepEqual(parseSpecPayload(draft, projectId), draft);
  assert.deepEqual(parseSpecPayload(JSON.stringify(draft), projectId), draft);
  assert.equal(parseSpecPayload(draft, '99999999-9999-4999-8999-999999999999'), null);
  assert.equal(parseSpecPayload({ ...draft, sections: draft.sections.slice(0, 5) }), null);
  assert.equal(parseSpecPayload({ ...draft, version: 0 }), null);
  assert.equal(parseSpecPayload({ ...draft, extra: true }), null);
  const edited = editSpecSection(draft, 'technical', 'Checked technical specification.');
  assert.ok(edited);
  assert.equal(edited.sections.find((section) => section.key === 'technical')!.body, 'Checked technical specification.');
  assert.equal(editSpecSection(draft, 'technical', ''), null);
  assert.equal(editSpecSection(draft, 'unknown' as never, 'Text'), null);
  assert.deepEqual(specApprovalProblems(draft), []);
  assert.equal(specApprovalReady(draft), true);
});

test('approval blocks missing project source, empty section, unlabelled assumption and missing materials', () => {
  const pack = buildSpecPack(input());
  const noProjectSource = { ...pack, sources: pack.sources.filter((source) => source.kind !== 'project') };
  assert.ok(specApprovalProblems(noProjectSource).some((problem) => /project source is missing/.test(problem)));
  const badAssumption = { ...pack, assumptions: ['The room is probably empty.'] };
  assert.ok(specApprovalProblems(badAssumption).some((problem) => /to confirm/.test(problem)));
  const noMaterials = buildSpecPack(input({ materials: [] }));
  assert.ok(specApprovalProblems(noMaterials).some((problem) => /approved material/.test(problem)));
  const emptySection = { ...pack, sections: pack.sections.map((section, index) => index === 0 ? { ...section, body: ' ' } : section) };
  assert.ok(specApprovalProblems(emptySection).length > 0);
  assert.equal(specApprovalReady({} as never), false);
});
