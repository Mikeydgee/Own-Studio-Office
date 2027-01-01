import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawingReviewView } from '../lib/drawing-review-view.ts';

const issue = { id: 'i1', drawing_ref: 'A-101', revision: 'P2', issued_on: '2027-01-01', voided_at: null };
const baseFile = {
  id: 'f1', drawing_issue_id: 'i1', revision: 'P2', name: 'Kitchen plan.pdf', media_type: 'application/pdf',
  bytes: 2048, check_status: 'unchecked', created_at: '2027-01-01T09:00:00Z'
};
const completeCheck = {
  id: 'c1', drawing_file_id: 'f1', status: 'complete', summary: 'Two items need checking.',
  error: null, override_reason: null, override_by: null, override_at: null, signed_off_by: null,
  signed_off_at: null, created_at: '2027-01-01T10:00:00Z', completed_at: '2027-01-01T10:02:00Z'
};
const findings = [
  {
    id: 'x1', check_id: 'c1', drawing_file_id: 'f1', category: 'regulation', severity: 'high', topic: 'Stairs',
    finding: 'Stair going may be below the minimum.', why_it_matters: 'May not comply with Approved Document K.',
    suggested_action: 'Check the dimension on site.', source_label: 'Approved Document K', source_url: 'https://www.gov.uk/example',
    confidence: 'medium', status: 'open', created_at: '2027-01-01T10:01:00Z'
  },
  {
    id: 'x2', check_id: 'c1', drawing_file_id: 'f1', category: 'quality', severity: 'low', topic: 'Labels',
    finding: 'Room label is missing.', why_it_matters: 'Harder to read.', suggested_action: 'Add the room name.',
    source_label: 'Drawing quality', source_url: null, confidence: 'high', status: 'open', created_at: '2027-01-01T10:01:30Z'
  }
];

test('drawings view is empty and gate-ready with no files', () => {
  const view = drawingReviewView({ files: [], checks: [], findings: [], annotations: [], issues: [] });
  assert.equal(view.empty, true);
  assert.equal(view.gate.ok, true);
  assert.deepEqual(view.counts, { total: 0, unchecked: 0, running: 0, complete: 0, failed: 0, signedOff: 0, openHigh: 0 });
});

test('drawings view groups findings, annotations and the latest check', () => {
  const view = drawingReviewView({
    files: [{ ...baseFile, check_status: 'complete' }],
    checks: [completeCheck, { ...completeCheck, id: 'c0', status: 'failed', created_at: '2027-01-01T09:30:00Z' }],
    findings,
    annotations: [
      { id: 'a1', drawing_file_id: 'f1', x: 100, y: 200, kind: 'note', text: 'Check this', status: 'open', created_at: '2027-01-01T11:00:00Z' },
      { id: 'a2', drawing_file_id: 'f1', x: 200, y: 300, kind: 'issue', text: 'Done', status: 'resolved', created_at: '2027-01-01T11:05:00Z' }
    ],
    issues: [issue]
  });
  assert.equal(view.files.length, 1);
  const file = view.files[0];
  assert.equal(file.issueLabel, 'A-101 · Rev P2');
  assert.equal(file.checkStatusLabel, 'Check complete, awaiting sign-off');
  assert.equal(file.latestCheck?.id, 'c1');
  assert.equal(file.regulationFindings.length, 1);
  assert.equal(file.qualityFindings.length, 1);
  assert.equal(file.regulationFindings[0].categoryLabel, 'Building regulation flag');
  assert.equal(file.qualityFindings[0].sourceUrl, null);
  assert.equal(file.openHigh, 1);
  assert.equal(file.signOff.needsReason, true);
  assert.equal(file.annotationCount, 2);
  assert.equal(file.openAnnotations, 1);
  assert.equal(view.counts.complete, 1);
  assert.equal(view.counts.openHigh, 1);
  assert.equal(view.counts.signedOff, 0);
  assert.equal(view.gate.ok, false);
  assert.equal(view.gate.blocked, 1);
});

test('signed-off and voided drawings pass the gate, and malformed rows do not throw', () => {
  const view = drawingReviewView({
    files: [
      { ...baseFile, id: 'f1', check_status: 'signed-off' },
      { ...baseFile, id: 'f2', drawing_issue_id: 'missing', name: '', check_status: 'signed-off' }
    ],
    checks: [{ ...completeCheck, id: 'c2', drawing_file_id: 'f1', status: 'signed-off', signed_off_at: '2027-01-01T12:00:00Z', override_reason: 'Owner checked on site.', override_by: 'owner-1', override_at: '2027-01-01T12:00:00Z' }],
    findings: [null as never],
    annotations: [{ id: 'bad' } as never],
    issues: [issue]
  });
  assert.equal(view.files[0].latestCheck?.overrideReason, 'Owner checked on site.');
  assert.equal(view.files[0].signOff.needsReason, false);
  assert.equal(view.files[1].name, 'Untitled drawing');
  assert.equal(view.files[1].issueLabel, 'Drawing issue not found');
  assert.equal(view.gate.ok, true);
  assert.equal(view.counts.signedOff, 2);
});
