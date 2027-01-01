import assert from 'node:assert/strict';
import { test } from 'node:test';
import { designContextView } from '../lib/design-context-view.ts';

test('design context view selects the active nation pack and never an England pack for another nation', () => {
  for (const jurisdiction of ['scotland', 'wales', 'northern-ireland'] as const) {
    const view = designContextView({
      design: { jurisdiction, building_type: 'new-home' }, projectStage: 2, unusualGeometry: false
    });
    assert.equal(view.jurisdiction, jurisdiction);
    assert.equal(view.building, 'new-home');
    assert.ok(view.activePack, `${jurisdiction} has an active pack`);
    assert.equal(view.activePack?.nation, jurisdiction);
    const englandHosts = new Set(['www.gov.uk', 'gov.uk', 'assets.publishing.service.gov.uk']);
    assert.ok(view.activePack?.officialUrl);
    assert.equal(englandHosts.has(new URL(view.activePack.officialUrl).hostname), false);
    assert.ok(view.playbook.references.length >= 1);
    assert.ok(view.playbook.references.every((reference) => !englandHosts.has(new URL(reference.url).hostname)));
    assert.equal(view.commercialChecks.length, 0);
    assert.match(view.decisionSupport, /Decision support/);
  }
  const england = designContextView({
    design: { jurisdiction: 'england-other', building_type: 'existing' }, projectStage: 2, unusualGeometry: false
  });
  assert.equal(england.activePack?.nation, 'england');
  assert.match(england.activePack?.officialUrl ?? '', /gov\.uk/);
});

test('design context view runs five commercial topic checks without house-only rules', () => {
  const complete = designContextView({
    design: {
      jurisdiction: 'england-other', building_type: 'commercial', building_use: 'offices',
      work_type: 'fit-out', storey_count: 4, building_height_m: 18.5
    },
    projectStage: 3, unusualGeometry: false
  });
  assert.equal(complete.building, 'commercial');
  assert.equal(complete.buildingLabel, 'Commercial or other');
  assert.equal(complete.buildingUse, 'offices');
  assert.equal(complete.workType, 'fit-out');
  assert.equal(complete.storeyCount, 4);
  assert.equal(complete.commercialInputs.buildingHeightM, 18.5);
  assert.equal(complete.commercialChecks.length, 5);
  const text = JSON.stringify(complete.commercialChecks);
  for (const topic of ['access', 'escape', 'fire safety', 'ventilation', 'sanitation']) {
    assert.match(text, new RegExp(topic, 'i'));
  }
  for (const houseOnly of ['stair-rise', 'stair-going', 'entrance-door-width', 'escape-window-area', 'purge-ventilation-percent']) {
    assert.equal(text.includes(houseOnly), false, `no house-only rule ${houseOnly}`);
  }

  const missing = designContextView({
    design: { jurisdiction: 'wales', building_type: 'commercial', building_use: null, storey_count: null },
    projectStage: 1, unusualGeometry: false
  });
  const missingText = JSON.stringify(missing.commercialChecks);
  assert.match(missingText, /building use/i);
  assert.match(missingText, /building height|height/i);
  assert.equal(missing.commercialInputs.buildingUse, null);
  assert.equal(missing.commercialInputs.buildingHeightM, null);
});

test('design context view handles missing and malformed values defensively', () => {
  const empty = designContextView({ design: null, projectStage: 1, unusualGeometry: false });
  assert.equal(empty.jurisdiction, null);
  assert.equal(empty.building, null);
  assert.equal(empty.buildingLabel, 'Not recorded');
  assert.equal(empty.buildingUse, null);
  assert.equal(empty.activePack, null);
  assert.deepEqual(empty.playbook.references, []);
  assert.deepEqual(empty.commercialChecks, []);

  const bad = designContextView({
    design: {
      jurisdiction: 'mars', building_type: 'castle', building_use: 'moon-base', work_type: 'teleport',
      storey_count: 0, building_height_m: 99999
    },
    projectStage: Number.NaN, unusualGeometry: false
  });
  assert.equal(bad.jurisdiction, null);
  assert.equal(bad.building, null);
  assert.equal(bad.buildingUse, null);
  assert.equal(bad.workType, null);
  assert.equal(bad.storeyCount, null);
  assert.equal(bad.buildingHeightM, null);
  assert.equal(bad.activePack, null);
  assert.equal(bad.commercialChecks.length, 0);

  const numericStrings = designContextView({
    design: {
      jurisdiction: 'england-london', building_type: 'commercial', building_use: 'shop',
      work_type: 'extension', storey_count: '2', building_height_m: '7.25'
    },
    projectStage: 2, unusualGeometry: true
  });
  assert.equal(numericStrings.storeyCount, 2);
  assert.equal(numericStrings.buildingHeightM, 7.25);
  assert.equal(numericStrings.commercialChecks.length, 5);
});
