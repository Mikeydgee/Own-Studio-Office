import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPipelineStages, pipelineLimit, weekWindowIso } from '../lib/brief.ts';
import { isOpenStage } from '../lib/growth.ts';

test('the shared window uses London calendar days, not a rolling 168 hours', () => {
  // UK clocks go forward on 29 March 2026. A rolling seven-day count from a
  // fixed instant lands on the 22nd; the London week starts on the 23rd.
  const spring = weekWindowIso('2026-03-29');
  assert.deepEqual(spring.window, {
    from: '2026-03-23',
    to: '2026-03-29',
    weekStart: '2026-03-23',
    aheadTo: '2026-04-04',
    label: '23 – 29 March 2026'
  });
  assert.equal(spring.fromIso, '2026-03-23T00:00:00Z');
  const rolling = new Date(new Date('2026-03-29T00:30:00Z').getTime() - 7 * 86_400_000)
    .toISOString().slice(0, 10);
  assert.equal(rolling, '2026-03-22');
  assert.notEqual(rolling, spring.fromIso.slice(0, 10));
});

test('a summer week keeps the same seven London dates', () => {
  const summer = weekWindowIso('2026-07-15');
  assert.equal(summer.fromIso, '2026-07-09T00:00:00Z');
  assert.equal(summer.window.from, '2026-07-09');
  assert.equal(summer.window.to, '2026-07-15');
});

test('both screens read one pipeline limit and one open stage list', () => {
  assert.equal(pipelineLimit, 300);
  assert.deepEqual([...openPipelineStages], ['new', 'scoping', 'proposal']);
  assert.ok(openPipelineStages.every((stage) => isOpenStage(stage)));
  assert.equal(isOpenStage('won'), false);
  assert.equal(isOpenStage('lost'), false);
});
