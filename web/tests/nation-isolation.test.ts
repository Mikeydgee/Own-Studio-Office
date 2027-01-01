import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allowedOfficialUrl, nationForJurisdiction, searchRegulationSources, type RegulationSource
} from '../lib/regulation-library.ts';
import { nationRegulationPack, ukPlaybook } from '../lib/studio-uk-playbooks.ts';

function source(nation: RegulationSource['nation'], id: string, title: string, officialUrl: string): RegulationSource {
  return {
    id, nation, buildingScope: 'all', useScope: 'all', topic: 'fire', part: 'Fire',
    title, versionLabel: 'Current edition checked 1 January 2027', effectiveDate: null,
    status: 'current', officialUrl,
    summary: 'Fire safety, means of escape, ventilation, sanitation, stairs and access guidance.',
    lastChecked: '2027-01-01', approvalState: 'approved'
  };
}

const england = source('england', 'england-fire', 'England Approved Document B', 'https://www.gov.uk/government/publications/fire-safety-approved-document-b');
const wales = source('wales', 'wales-fire', 'Wales Approved Document B', 'https://www.gov.wales/building-regulations-approved-documents');
const scotland = source('scotland', 'scotland-fire', 'Scottish Building Standards technical handbook - domestic: Section 2 Fire', 'https://www.gov.scot/publications/building-standards-technical-handbook-domestic-april-2026-pdf');
const northernIreland = source('northern-ireland', 'ni-fire', 'Northern Ireland Technical Booklet E', 'https://www.finance-ni.gov.uk/publications/technical-booklet-e');
const allSources = [england, wales, scotland, northernIreland];

test('England sources never answer a Scottish, Welsh or Northern Irish question', () => {
  for (const [nation, expectedId] of [
    ['scotland', 'scotland-fire'], ['wales', 'wales-fire'], ['northern-ireland', 'ni-fire']
  ] as const) {
    const found = searchRegulationSources(allSources, {
      nation, building: 'domestic', query: 'fire safety escape window ventilation stairs access'
    });
    assert.ok(found.length > 0, `${nation} has a source`);
    assert.ok(found.every((row) => row.nation === nation), `${nation} only returns its own sources`);
    assert.ok(found.every((row) => row.id !== england.id), `${nation} never returns the England source`);
    assert.equal(found.some((row) => row.id === expectedId), true);
  }
  assert.deepEqual(searchRegulationSources([england], { nation: 'scotland', query: 'fire safety' }), []);
  assert.deepEqual(searchRegulationSources([england, wales], { nation: 'northern-ireland', query: 'fire safety' }), []);
  assert.deepEqual(searchRegulationSources(allSources, { nation: 'wales' }).map((row) => row.id), ['wales-fire']);
  assert.deepEqual(searchRegulationSources(allSources, { nation: 'england' }).map((row) => row.id), ['england-fire']);
});

test('jurisdiction labels map to one regulation nation and devolved links are official', () => {
  assert.equal(nationForJurisdiction('england-other'), 'england');
  assert.equal(nationForJurisdiction('england-london'), 'england');
  assert.equal(nationForJurisdiction('london'), 'england');
  assert.equal(nationForJurisdiction('scotland'), 'scotland');
  assert.equal(nationForJurisdiction('wales'), 'wales');
  assert.equal(nationForJurisdiction('northern-ireland'), 'northern-ireland');
  assert.equal(nationForJurisdiction('france'), null);
  assert.equal(nationForJurisdiction(null), null);
  for (const url of [wales.officialUrl, scotland.officialUrl, northernIreland.officialUrl]) {
    assert.equal(allowedOfficialUrl(url), true, url);
  }
  assert.equal(allowedOfficialUrl('https://www.gov.wales/building-regulations-approved-documents?x=1'), false);
});

test('playbooks point each nation at the correct devolved handbook or approved documents', () => {
  const welsh = ukPlaybook({ jurisdiction: 'wales', building: 'existing', stage: 2 });
  assert.equal(welsh.references.length, 1);
  assert.equal(welsh.references[0].key, 'wales');
  assert.match(welsh.references[0].url, /^https:\/\/www\.gov\.wales\//);
  assert.doesNotMatch(welsh.references[0].url, /gov\.uk/);

  const scottishDomestic = ukPlaybook({ jurisdiction: 'scotland', building: 'existing', stage: 2 });
  assert.equal(scottishDomestic.references[0].key, 'scotland');
  assert.match(scottishDomestic.references[0].url, /domestic-april-2026/);
  const scottishCommercial = ukPlaybook({ jurisdiction: 'scotland', building: 'commercial', stage: 2 });
  assert.match(scottishCommercial.references[0].url, /non-domestic-april-2026/);
  assert.doesNotMatch(scottishCommercial.references[0].url, /gov\.uk/);

  const ni = ukPlaybook({ jurisdiction: 'northern-ireland', building: 'commercial', stage: 2 });
  assert.equal(ni.references[0].key, 'northern-ireland');
  assert.match(ni.references[0].url, /^https:\/\/www\.finance-ni\.gov\.uk\//);

  const englandCommercial = ukPlaybook({ jurisdiction: 'england-other', building: 'commercial', stage: 2 });
  assert.equal(englandCommercial.references[0].key, 'england-commercial');

  const packs = [
    nationRegulationPack({ jurisdiction: 'wales', building: 'existing' }),
    nationRegulationPack({ jurisdiction: 'scotland', building: 'existing' }),
    nationRegulationPack({ jurisdiction: 'scotland', building: 'commercial' }),
    nationRegulationPack({ jurisdiction: 'northern-ireland', building: 'commercial' })
  ];
  for (const pack of packs) {
    assert.ok(pack.nation && pack.nation !== 'england');
    assert.ok(pack.officialUrl && !/^https:\/\/(www\.)?gov\.uk\//.test(pack.officialUrl), `${pack.nation} pack is not an England link`);
    assert.ok(pack.topics.length > 0);
    assert.match(pack.applies, /Check|check/);
  }
  assert.match(nationRegulationPack({ jurisdiction: 'scotland', building: 'commercial' }).officialUrl ?? '', /non-domestic-april-2026/);
  assert.match(nationRegulationPack({ jurisdiction: 'scotland', building: 'existing' }).officialUrl ?? '', /domestic-april-2026/);
  assert.equal(nationRegulationPack({ jurisdiction: null, building: null }).nation, null);
  assert.equal(nationRegulationPack({ jurisdiction: 'wales', building: null }).nation, 'wales');
});
