import assert from 'node:assert/strict';
import { test } from 'node:test';

test('geography and work type select the relevant adopted guidance, not a UK default', async () => {
  const { ukPlaybook } = await import('../lib/studio-uk-playbooks.ts');
  const london = ukPlaybook({ jurisdiction: 'england-london', building: 'new-home', stage: 1 });
  assert.equal(london.references[0]?.key, 'london-d6');
  assert.ok(london.references.every((item) => !item.url.includes('draft-london-plan')));
  assert.equal(ukPlaybook({ jurisdiction: 'england-other', building: 'new-home', stage: 2 }).references[0]?.key, 'england-ndss');
  assert.deepEqual(ukPlaybook({ jurisdiction: 'england-other', building: 'existing', stage: 2 }).references.map((item) => item.key), ['england-k']);
  for (const jurisdiction of ['scotland', 'wales', 'northern-ireland'] as const) {
    const selected = ukPlaybook({ jurisdiction, building: 'new-home', stage: 2 });
    assert.equal(selected.references.length, 1);
    assert.ok(selected.references.every((item) => !['england-ndss','london-d6'].includes(item.key)));
    assert.ok(selected.references.every((item) => !/^https:\/\/(www\.)?gov\.uk\//.test(item.url)));
  }
  assert.equal(ukPlaybook({ jurisdiction: 'england-other', building: 'commercial', stage: 2 }).references[0]?.key, 'england-commercial');
  assert.equal(ukPlaybook({ jurisdiction: 'scotland', building: 'commercial', stage: 2 }).references[0]?.url.includes('non-domestic-april-2026'), true);
  assert.deepEqual(ukPlaybook({ jurisdiction: null, building: null, stage: 1 }).references, []);
});

test('only a suitable concept can use a provisional flat 2.4 metres', async () => {
  const { ukPlaybook } = await import('../lib/studio-uk-playbooks.ts');
  assert.equal(ukPlaybook({ jurisdiction: 'england-other', building: 'new-home', stage: 1 }).conceptCeilingMm, 2400);
  for (const scope of [
    { building: 'existing', stage: 1 }, { building: 'new-home', stage: 2 },
    { building: 'new-home', stage: 1, unusualGeometry: true }, { building: 'new-home', stage: 1, forIssue: true }
  ] as const) {
    assert.equal(ukPlaybook({ jurisdiction: 'england-other', ...scope }).conceptCeilingMm, null);
  }
});
