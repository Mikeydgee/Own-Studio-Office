import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FullConfig, FullResult, Suite } from '@playwright/test/reporter';
import NoSkippedBrowserTests from './fixtures/no-skipped-browser-tests.ts';

const result = (status: FullResult['status']): FullResult => ({ status, startTime: new Date(0), duration: 0 });
const reporter = (outcomes: string[]) => {
  const checker = new NoSkippedBrowserTests();
  const suite = { allTests: () => outcomes.map((outcome) => ({ title: 'Fixture', outcome: () => outcome })) };
  checker.onBegin({} as FullConfig, suite as unknown as Suite);
  return checker;
};

test('the signed-in browser release reporter refuses empty or skipped suites', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await reporter([]).onEnd(result('passed')), { status: 'failed' });
  assert.deepEqual(await reporter(['expected', 'skipped']).onEnd(result('passed')), { status: 'failed' });
  assert.equal(await reporter(['expected']).onEnd(result('passed')), undefined);
  assert.equal(await reporter(['skipped']).onEnd(result('timedout')), undefined, 'do not mask the original run failure');
});
