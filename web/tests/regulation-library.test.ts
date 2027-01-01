import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allowedOfficialUrl, englandDomesticRules, formatRuleResult, nationForJurisdiction, runNumericRules,
  searchRegulationSources, validateRegulationSource,
  type RegulationSource, type RegulationSourceInput
} from '../lib/regulation-library.ts';

function source(overrides: Partial<RegulationSource> = {}): RegulationSource {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    nation: 'england',
    buildingScope: 'domestic',
    useScope: 'residential',
    topic: 'falls',
    part: 'K',
    title: 'Protection from falling, collision and impact: Approved Document K',
    versionLabel: '2013 edition',
    effectiveDate: '2013-04-06',
    status: 'current',
    officialUrl: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k',
    summary: 'Guidance on stairs, ramps, guarding and protection from impact.',
    lastChecked: '2027-01-01',
    approvalState: 'approved',
    ...overrides
  };
}

function input(overrides: Partial<RegulationSourceInput> = {}): RegulationSourceInput {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    nation: 'england', buildingScope: 'domestic', useScope: 'residential', topic: 'falls', part: 'K',
    title: 'Approved Document K', versionLabel: '2013 edition', effectiveDate: '2013-04-06', status: 'current',
    officialUrl: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k',
    summary: 'Stairs and guarding guidance.', lastChecked: '2027-01-01', approvalState: 'approved',
    ...overrides
  };
}

test('regulation source validation checks fields, dates and official domains', () => {
  assert.deepEqual(validateRegulationSource(input()), []);
  assert.deepEqual(validateRegulationSource(input({ officialUrl: 'https://www.gov.scot/some-guidance' })), []);
  assert.match(validateRegulationSource(input({ officialUrl: 'http://www.gov.uk/x' })).join(' '), /official HTTPS/i);
  assert.match(validateRegulationSource(input({ officialUrl: 'https://example.com/approved-document' })).join(' '), /official HTTPS/i);
  assert.match(validateRegulationSource(input({ officialUrl: 'https://www.gov.uk/x?token=secret' })).join(' '), /official HTTPS/i);
  assert.match(validateRegulationSource(input({ topic: '' })).join(' '), /Topic/i);
  assert.match(validateRegulationSource(input({ title: 'x'.repeat(181) })).join(' '), /Title/i);
  assert.match(validateRegulationSource(input({ summary: 'x'.repeat(801) })).join(' '), /Summary/i);
  assert.match(validateRegulationSource(input({ lastChecked: '2027-02-30' })).join(' '), /Last checked/i);
  assert.match(validateRegulationSource(input({ effectiveDate: '01/01/2027' })).join(' '), /Effective date/i);
  assert.match(validateRegulationSource(input({ nation: 'france' as never })).join(' '), /nation/i);
  assert.match(validateRegulationSource(input({ approvalState: 'live' as never })).join(' '), /approval/i);
  assert.equal(allowedOfficialUrl('https://www.gov.uk/government/publications/x'), true);
  assert.equal(allowedOfficialUrl('javascript:alert(1)'), false);
});

test('regulation search stays inside the nation and only returns approved current sources', () => {
  const england = source();
  const scotland = source({ id: '2', nation: 'scotland', title: 'Scottish building standards handbook', officialUrl: 'https://www.gov.scot/buildings' });
  const draft = source({ id: '3', approvalState: 'pending' });
  const old = source({ id: '4', status: 'superseded' });
  const commercial = source({ id: '5', buildingScope: 'commercial', useScope: 'commercial', title: 'Commercial fire safety' });
  assert.deepEqual(searchRegulationSources([england, scotland, draft, old], { nation: 'england' }).map((row) => row.id), ['10000000-0000-4000-8000-000000000001']);
  assert.deepEqual(searchRegulationSources([england, scotland], { nation: 'scotland' }).map((row) => row.id), ['2']);
  assert.deepEqual(searchRegulationSources([england, commercial], { nation: 'england', building: 'commercial' }).map((row) => row.id), ['5']);
  assert.deepEqual(searchRegulationSources([england, commercial], { nation: 'england', building: 'domestic' }).map((row) => row.id), ['10000000-0000-4000-8000-000000000001']);
  assert.deepEqual(searchRegulationSources([england], { nation: 'wales' }), []);
  assert.deepEqual(searchRegulationSources([england], { nation: 'not-a-nation' }), []);
});

test('regulation search ranks keywords and respects the result limit', () => {
  const stairs = source({ summary: 'Stairs, ramps, guarding and headroom.' });
  const fire = source({ id: '2', part: 'B', topic: 'fire', title: 'Fire safety: Approved Document B', summary: 'Escape windows and means of escape.' });
  const vent = source({ id: '3', part: 'F', topic: 'ventilation', title: 'Ventilation: Approved Document F', summary: 'Purge ventilation openings.' });
  assert.deepEqual(searchRegulationSources([stairs, fire, vent], { nation: 'england', query: 'stair headroom' }).map((row) => row.id),
    ['10000000-0000-4000-8000-000000000001']);
  assert.deepEqual(searchRegulationSources([stairs, fire, vent], { nation: 'england', query: 'escape window' }).map((row) => row.id), ['2']);
  assert.equal(searchRegulationSources([stairs, fire, vent], { nation: 'england', limit: 2 }).length, 2);
  assert.deepEqual(searchRegulationSources([stairs, fire, vent], { nation: 'england', query: 'do I need building regulations?' }), []);
  assert.deepEqual(searchRegulationSources([stairs], { nation: 'england', query: 'approved document' }), []);
});

test('numeric rules pass, fail or need checking and always carry cited source detail', () => {
  assert.equal(englandDomesticRules.length >= 7, true);
  const results = runNumericRules({
    stairRiseMm: { value: 200, unit: 'mm', verified: true, source: 'survey' },
    stairGoingMm: { value: 210, unit: 'mm', verified: true, source: 'survey' },
    stairHeadroomMm: { value: 2100, unit: 'mm', verified: true, source: 'survey' },
    guardHeightInternalMm: { value: 900, unit: 'mm', verified: true, source: 'survey' },
    guardHeightExternalMm: { value: 1050, unit: 'mm', verified: true, source: 'survey' },
    escapeWindowAreaM2: { value: 0.33, unit: 'm2', verified: true, source: 'survey' },
    escapeWindowWidthMm: { value: 450, unit: 'mm', verified: true, source: 'survey' },
    escapeWindowHeightMm: { value: 440, unit: 'mm', verified: true, source: 'survey' },
    escapeWindowSillMm: { value: 1100, unit: 'mm', verified: true, source: 'survey' },
    entranceDoorWidthMm: { value: 800, unit: 'mm', verified: true, source: 'survey' },
    purgeOpeningPercent: { value: 5, unit: '%', verified: true, source: 'survey' }
  });
  const byId = new Map(results.map((result) => [result.id, result]));
  assert.equal(byId.get('stair-rise')?.status, 'pass');
  assert.equal(byId.get('stair-going')?.status, 'fail');
  assert.equal(byId.get('stair-headroom')?.status, 'pass');
  assert.equal(byId.get('balustrade-height-internal')?.status, 'pass');
  assert.equal(byId.get('balustrade-height-external')?.status, 'fail');
  assert.equal(byId.get('escape-window-area')?.status, 'pass');
  assert.equal(byId.get('escape-window-width')?.status, 'pass');
  assert.equal(byId.get('escape-window-height')?.status, 'fail');
  assert.equal(byId.get('escape-window-sill')?.status, 'pass');
  assert.equal(byId.get('entrance-door-width')?.status, 'pass');
  assert.equal(byId.get('purge-ventilation-percent')?.status, 'pass');
  for (const result of results) {
    assert.ok(result.sourceLabel && result.sourceVersion && result.sourceUrl.startsWith('https://www.gov.uk/'));
    assert.ok(result.limit && result.unit);
    assert.equal(typeof result.inputValue, 'number');
    assert.match(formatRuleResult(result), /Source: England Approved Document/);
  }
  assert.equal(byId.get('escape-window-area')?.limit, 'at least 0.33 m2');
  assert.match(byId.get('escape-window-sill')?.note ?? '', /not an 800 mm minimum/);
});

test('missing or unverified rule inputs never produce pass or fail', () => {
  const missing = runNumericRules({});
  assert.equal(missing.length, englandDomesticRules.length);
  assert.ok(missing.every((result) => result.status === 'not enough information' && result.inputValue === null));
  const unverified = runNumericRules({ stairRiseMm: { value: 100, unit: 'mm', verified: false, source: 'drawing pixels' } });
  const rise = unverified.find((result) => result.id === 'stair-rise');
  assert.equal(rise?.status, 'needs check');
  assert.equal(rise?.inputValue, 100);
  assert.match(rise?.note ?? '', /not verified/i);
  const wrongUnit = runNumericRules({ stairRiseMm: { value: 200, unit: 'cm', verified: true } });
  assert.equal(wrongUnit.find((result) => result.id === 'stair-rise')?.status, 'needs check');
});

test('commercial buildings get no house-only numeric rules and jurisdiction labels map strictly', () => {
  const inputs = {
    stairRiseMm: { value: 200, unit: 'mm', verified: true, source: 'survey' },
    guardHeightInternalMm: { value: 900, unit: 'mm', verified: true, source: 'survey' }
  };
  assert.deepEqual(runNumericRules(inputs, { building: 'commercial' }), []);
  assert.deepEqual(runNumericRules(inputs, { building: 'non-domestic' }), []);
  assert.equal(runNumericRules(inputs, { building: 'domestic' }).length, englandDomesticRules.length);
  assert.equal(nationForJurisdiction('england-other'), 'england');
  assert.equal(nationForJurisdiction('england-london'), 'england');
  assert.equal(nationForJurisdiction('scotland'), 'scotland');
  assert.equal(nationForJurisdiction('wales'), 'wales');
  assert.equal(nationForJurisdiction('northern-ireland'), 'northern-ireland');
  assert.equal(nationForJurisdiction('unknown'), null);
  assert.equal(allowedOfficialUrl('https://www.gov.wales/building-regulations-approved-documents'), true);
  assert.equal(allowedOfficialUrl('https://www.gov.scot/publications/building-standards-technical-handbook-domestic-april-2026-pdf'), true);
  assert.equal(allowedOfficialUrl('https://www.finance-ni.gov.uk/publications/technical-booklet-e'), true);
  assert.equal(allowedOfficialUrl('https://www.gov.wales.evil.example/x'), false);
});
