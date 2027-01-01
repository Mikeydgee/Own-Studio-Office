import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterRegulationRows, regulationLibraryView } from '../lib/regulation-library-view.ts';

const base = {
  id: '10000000-0000-4000-8000-000000000001',
  nation: 'england',
  building_scope: 'domestic',
  use_scope: 'residential',
  topic: 'stairs',
  part: 'Part K',
  title: 'Protection from falling, collision and impact',
  version_label: '2013 edition',
  effective_date: '2013-10-01',
  status: 'current',
  official_url: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k',
  summary: 'Stairs, guarding and headroom.',
  last_checked: '2027-01-01',
  approval_state: 'approved'
};

test('regulation library view maps snake_case rows and official links', () => {
  const view = regulationLibraryView([base]);
  assert.equal(view.empty, false);
  assert.equal(view.hasInvalid, false);
  assert.equal(view.counts.approved, 1);
  const row = view.rows[0];
  assert.equal(row.nation, 'england');
  assert.equal(row.nationLabel, 'England');
  assert.equal(row.buildingLabel, 'Domestic');
  assert.equal(row.useLabel, 'Residential');
  assert.equal(row.statusLabel, 'Current');
  assert.equal(row.approvalLabel, 'Approved for advice');
  assert.equal(row.lastChecked, '2027-01-01');
  assert.match(row.officialUrl ?? '', /^https:\/\/www\.gov\.uk\//);
});

test('regulation library view accepts camelCase rows and maps labels', () => {
  const view = regulationLibraryView([{
    id: '10000000-0000-4000-8000-000000000002', nation: 'scotland', buildingScope: 'commercial', useScope: 'commercial',
    topic: 'fire', part: 'Part B', title: 'Fire safety', versionLabel: 'Current handbook', effectiveDate: '2026-01-01',
    status: 'current', officialUrl: 'https://www.gov.scot/collections/building-standards/', summary: 'Scottish guidance.',
    lastChecked: '2027-01-01', approvalState: 'pending'
  }]);
  assert.equal(view.rows[0].nationLabel, 'Scotland');
  assert.equal(view.rows[0].buildingLabel, 'Commercial');
  assert.equal(view.rows[0].approvalLabel, 'Waiting for approval');
  assert.equal(view.counts.pending, 1);
  assert.equal(view.nationCounts.scotland, 1);
  assert.equal(view.nationCounts.england, 0);
});

test('regulation library view skips broken rows and unsafe links without throwing', () => {
  const view = regulationLibraryView([
    null, {}, { id: 'x', title: '', part: 'A', version_label: 'v1' },
    { ...base, id: '10000000-0000-4000-8000-000000000003', official_url: 'javascript:alert(1)', nation: 'mars', approval_state: 'odd' }
  ]);
  assert.equal(view.rows.length, 1);
  assert.equal(view.hasInvalid, true);
  assert.equal(view.rows[0].officialUrl, null);
  assert.equal(view.rows[0].nationLabel, 'Unknown nation');
  assert.equal(view.rows[0].approvalLabel, 'Approval not recorded');
  assert.equal(regulationLibraryView(null).empty, true);
  assert.equal(regulationLibraryView('bad').empty, true);
});

test('regulation filters select nation, building, use and approval', () => {
  const view = regulationLibraryView([
    base,
    { ...base, id: '10000000-0000-4000-8000-000000000004', nation: 'wales', approval_state: 'pending' },
    { ...base, id: '10000000-0000-4000-8000-000000000005', nation: 'england', building_scope: 'all', approval_state: 'archived' }
  ]);
  assert.equal(filterRegulationRows(view.rows, { nation: 'england' }).length, 2);
  assert.equal(filterRegulationRows(view.rows, { building: 'domestic' }).length, 3);
  assert.equal(filterRegulationRows(view.rows, { building: 'commercial' }).length, 1);
  assert.equal(filterRegulationRows(view.rows, { approval: 'approved' }).length, 1);
  assert.equal(filterRegulationRows(view.rows, { nation: 'scotland' }).length, 0);
  assert.equal(view.nationCounts.england, 2);
  assert.equal(view.nationCounts.wales, 1);
  assert.equal(view.nationCounts.scotland, 0);
  assert.equal(view.nationCounts['northern-ireland'], 0);
  const mixed = regulationLibraryView([
    base, { ...base, id: '10000000-0000-4000-8000-000000000006', use_scope: 'commercial', building_scope: 'all' },
    { ...base, id: '10000000-0000-4000-8000-000000000007', use_scope: 'all', building_scope: 'all' }
  ]);
  assert.equal(filterRegulationRows(mixed.rows, { use: 'residential' }).length, 2);
  assert.equal(filterRegulationRows(mixed.rows, { use: 'commercial' }).length, 2);
  assert.equal(filterRegulationRows(mixed.rows, { use: 'commercial', nation: 'wales' }).length, 0);
});
