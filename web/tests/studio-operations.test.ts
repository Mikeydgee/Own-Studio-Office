import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { enquiryIntakeFingerprint, measurementMillimetres, measurementReady } from '../lib/studio-operations.ts';

test('intake fingerprints are stable and reveal no brief or contact details', () => {
  const raw = { id: 'test-quote', reference: 'ED-17', enquiry_type: 'eDesign', contact_name: 'Fictional Client', company: null, brief: 'Review flooring.' };
  const digest = enquiryIntakeFingerprint(raw);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(enquiryIntakeFingerprint({ ...raw }), digest);
  assert.notEqual(enquiryIntakeFingerprint({ ...raw, brief: 'Change flooring.' }), digest);
  assert.notEqual(enquiryIntakeFingerprint({ ...raw, reference: 'ED-18' }), digest);
});

test('survey captures explicit mm and never interprets vague dimensions', () => {
  assert.equal(measurementMillimetres('1972.50'), 1972.5);
  for (const invalid of ['0', '-12', '5ft 4in', '1.9m', '100e1', '1,350', 'NaN', '111111111', '2.000']) {
    assert.equal(measurementMillimetres(invalid), null, invalid);
  }
});

test('latest required survey facts gate construction but do not erase concept work', () => {
  const verified = { room: 'Kitchen', label: 'Door clear width', required_for_release: true, verified_at: '2026-12-16T13:00:00Z' };
  assert.equal(measurementReady([], []), false);
  assert.equal(measurementReady([verified], [{ blocks_release: false, resolved_at: null }]), true);
  assert.equal(measurementReady([verified], [{ blocks_release: true, resolved_at: null }]), false);
  assert.equal(measurementReady([verified, { ...verified, verified_at: null }], []), false);
});

test('no external client send or prompt/rule mutation in operations actions', () => {
  const s = readFileSync(new URL('../app/projects/[id]/operations/actions.ts', import.meta.url), 'utf8');
  assert.match(s, /studio_submit_project_learning/);
  assert.match(s, /studio_record_client_feedback/);
  assert.doesNotMatch(s, /\bstudio_outbox\b|recordApproval\(|fetch\(|writeConfig\(|updatePrompt\(/);
});
