import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  commercialBuildingUses, commercialWorkTypes, isCommercialBuilding, runCommercialChecks, validateCommercialInputs
} from '../lib/commercial-checks.ts';
import { runNumericRules } from '../lib/regulation-library.ts';

test('commercial checks cover access, escape, fire safety, ventilation and sanitation', () => {
  const complete = {
    buildingUse: 'offices', workType: 'fit-out', storeyCount: 3, buildingHeightM: 11.5
  };
  assert.deepEqual(validateCommercialInputs(complete), []);
  assert.deepEqual(validateCommercialInputs({ buildingUse: null, workType: null, storeyCount: null, buildingHeightM: null }), []);
  const results = runCommercialChecks(complete);
  assert.deepEqual(results.map((row) => row.topic), ['access', 'escape', 'fire safety', 'ventilation', 'sanitation']);
  for (const result of results) {
    assert.equal(result.status, 'needs check');
    assert.deepEqual(result.missing, []);
    assert.equal(result.houseOnly, false);
    assert.match(result.sourceUrl, /^https:\/\/www\.gov\.uk\//);
    assert.ok(result.sourceLabel && result.sourceVersion && result.note);
    assert.match(result.note, /Decision support only/);
    assert.doesNotMatch(result.id, /stair|guard|escape-window|purge|entrance-door/);
  }
  assert.match(results[0].note, /Offices/);
  assert.match(results[0].note, /3 storeys/);
  assert.match(results[0].note, /11.5 m/);
});

test('missing building use or height asks for the missing field', () => {
  const noUse = runCommercialChecks({ buildingUse: null, storeyCount: 2, buildingHeightM: 8 });
  for (const result of noUse) {
    assert.equal(result.status, 'not enough information');
    assert.ok(result.missing.includes('building use'));
    assert.match(result.note, /Ask for building use/);
  }
  const noHeight = runCommercialChecks({ buildingUse: 'shop', workType: 'alteration', storeyCount: 2, buildingHeightM: null });
  for (const topic of ['access', 'escape', 'fire safety']) {
    const result = noHeight.find((row) => row.topic === topic);
    assert.equal(result?.status, 'not enough information');
    assert.deepEqual(result?.missing, ['building height']);
    assert.match(result?.note ?? '', /Ask for building height/);
  }
  const vent = noHeight.find((row) => row.topic === 'ventilation');
  assert.equal(vent?.status, 'needs check');
  const noStoreys = runCommercialChecks({ buildingUse: 'hotel', storeyCount: null, buildingHeightM: 12 });
  assert.deepEqual(noStoreys.find((row) => row.topic === 'sanitation')?.missing, ['storey count']);
  assert.match(noStoreys.find((row) => row.topic === 'sanitation')?.note ?? '', /Ask for storey count/);
});

test('house-only rules stay out of commercial checks and commercial validation rejects bad fields', () => {
  const commercialInputs = {
    stairRiseMm: { value: 200, unit: 'mm', verified: true, source: 'survey' },
    stairGoingMm: { value: 250, unit: 'mm', verified: true, source: 'survey' },
    escapeWindowAreaM2: { value: 0.4, unit: 'm2', verified: true, source: 'survey' }
  };
  assert.deepEqual(runNumericRules(commercialInputs, { building: 'commercial' }), []);
  assert.deepEqual(runNumericRules(commercialInputs, { building: 'non-domestic' }), []);
  assert.equal(runNumericRules(commercialInputs, { building: 'domestic' }).length > 0, true);
  assert.equal(runNumericRules(commercialInputs).length > 0, true);
  for (const result of runCommercialChecks({ buildingUse: 'offices', workType: 'fit-out', storeyCount: 3, buildingHeightM: 11.5 })) {
    assert.doesNotMatch(`${result.id} ${result.title}`, /stair|balustrade|escape window|purge ventilation/i);
    assert.notEqual(result.houseOnly, true);
  }
  assert.match(validateCommercialInputs({ buildingUse: 'castle', workType: 'fit-out', storeyCount: 3, buildingHeightM: 10 }).join(' '), /building use/i);
  assert.match(validateCommercialInputs({ buildingUse: 'offices', workType: 'demolition', storeyCount: 3, buildingHeightM: 10 }).join(' '), /work type/i);
  assert.match(validateCommercialInputs({ buildingUse: 'offices', storeyCount: 0, buildingHeightM: 10 }).join(' '), /Storey count/i);
  assert.match(validateCommercialInputs({ buildingUse: 'offices', storeyCount: 2.5, buildingHeightM: 10 }).join(' '), /Storey count/i);
  assert.match(validateCommercialInputs({ buildingUse: 'offices', storeyCount: 3, buildingHeightM: 0 }).join(' '), /Building height/i);
  assert.match(validateCommercialInputs({ buildingUse: 'offices', storeyCount: 3, buildingHeightM: 2500 }).join(' '), /Building height/i);
  assert.equal(isCommercialBuilding('commercial', 'dwelling'), true);
  assert.equal(isCommercialBuilding('existing', 'shop'), true);
  assert.equal(isCommercialBuilding('existing', 'dwelling'), false);
  assert.equal(commercialBuildingUses.offices, 'Offices');
  assert.equal(commercialWorkTypes['fit-out'], 'Fit-out');
});
