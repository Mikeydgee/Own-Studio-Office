import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dedupeFindings, mergeRuleFindings, parseDrawingCheck, parseDrawingNumericValues,
  type DrawingFinding
} from '../lib/drawing-check.ts';
import { runNumericRules } from '../lib/regulation-library.ts';

const sources = [
  {
    title: 'Protection from falling, collision and impact: Approved Document K',
    part: 'K', versionLabel: '2013 edition',
    officialUrl: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k'
  },
  {
    title: 'Fire safety: Approved Document B', part: 'B', versionLabel: '2019 edition incorporating 2020, 2022, 2025 and 2026 amendments',
    officialUrl: 'https://www.gov.uk/government/publications/fire-safety-approved-document-b'
  }
];

const regulationFinding: DrawingFinding = {
  category: 'regulation',
  severity: 'high',
  topic: 'Stair headroom',
  finding: 'Headroom is not dimensioned on the stair.',
  whyItMatters: 'Headroom may not comply with the guidance and needs checking.',
  suggestedAction: 'Add the headroom dimension and check it against Approved Document K.',
  sourceLabel: 'Approved Document K 2013 edition',
  sourceUrl: sources[0].officialUrl,
  confidence: 'medium'
};

const qualityFinding: DrawingFinding = {
  category: 'quality',
  severity: 'medium',
  topic: 'Missing scale',
  finding: 'No scale bar is shown.',
  whyItMatters: 'Dimensions cannot be checked reliably.',
  suggestedAction: 'Add a scale bar and north point.',
  sourceLabel: 'Drawing quality',
  sourceUrl: null,
  confidence: 'high'
};

test('drawing check parses valid findings and rejects unsourced or incomplete output', () => {
  assert.equal(parseDrawingCheck({ summary: 'Drawing checked.', findings: [] }, sources)?.findings.length, 0);
  const valid = { summary: 'One stair flag and one quality flag.', findings: [regulationFinding, qualityFinding] };
  assert.deepEqual(parseDrawingCheck(valid, sources), valid);
  assert.deepEqual(parseDrawingCheck(`\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``, sources), valid);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...regulationFinding, sourceUrl: null }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...regulationFinding, sourceUrl: 'https://example.com/ad-k' }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...regulationFinding, sourceLabel: 'Some other document' }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...regulationFinding, suggestedAction: ' ' }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...regulationFinding, topic: '' }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...regulationFinding, severity: 'critical' }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: 'Bad.', findings: [{ ...qualityFinding, sourceUrl: 'https://example.com' }] }, sources), null);
  assert.equal(parseDrawingCheck({ summary: '', findings: [] }, sources), null);
  assert.equal(parseDrawingCheck('not json', sources), null);
});

test('drawing numeric values are bounded and numeric rules never pass unverified values', () => {
  const raw = { numericValues: [
    { metric: 'stairHeadroomMm', value: 1900, unit: 'mm' },
    { metric: 'bad', value: -1, unit: 'mm' },
    { metric: 'x', value: 1, unit: 'mm' }
  ] };
  assert.deepEqual(parseDrawingNumericValues(raw), [
    { metric: 'stairHeadroomMm', value: 1900, unit: 'mm' },
    { metric: 'x', value: 1, unit: 'mm' }
  ]);
  const results = runNumericRules({ stairHeadroomMm: { value: 1900, unit: 'mm', verified: false } });
  const rule = results.find((item) => item.id === 'stair-headroom');
  assert.equal(rule?.status, 'needs check');
  assert.ok(results.every((item) => item.status !== 'pass' && item.status !== 'fail'));
});

test('rule findings merge on fail or needs check and duplicates are removed', () => {
  const existing: DrawingFinding[] = [regulationFinding];
  const merged = mergeRuleFindings(existing, [
    { ruleId: 'stair-headroom', topic: 'Stair headroom', status: 'needs check', inputValue: 1900, limit: 'at least 2000 mm', unit: 'mm',
      sourceLabel: 'Approved Document K 2013 edition', sourceUrl: sources[0].officialUrl, message: 'Needs checking.' },
    { ruleId: 'stair-rise', topic: 'Stair rise', status: 'pass', inputValue: 200, limit: '150 to 220 mm', unit: 'mm',
      sourceLabel: 'Approved Document K 2013 edition', sourceUrl: sources[0].officialUrl },
    { ruleId: 'stair-going', topic: 'Stair going', status: 'not enough information', inputValue: null, limit: 'at least 220 mm', unit: 'mm',
      sourceLabel: 'Approved Document K 2013 edition', sourceUrl: sources[0].officialUrl }
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].severity, 'medium');
  assert.match(merged[1].finding, /1900 mm/);
  assert.equal(merged.some((item) => item.topic === 'Stair rise'), false);
  assert.equal(merged.some((item) => item.topic === 'Stair going'), false);
  const duplicate = mergeRuleFindings(merged, [{
    ruleId: 'stair-headroom', topic: 'Stair headroom', status: 'needs check', inputValue: 1900, limit: 'at least 2000 mm', unit: 'mm',
    sourceLabel: 'Approved Document K 2013 edition', sourceUrl: sources[0].officialUrl
  }]);
  assert.equal(duplicate.length, 2);
  assert.equal(dedupeFindings([qualityFinding, { ...qualityFinding }]).length, 1);
});
