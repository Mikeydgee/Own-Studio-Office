import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workActivityNavigation } from '../lib/work-activity-navigation.ts';

test('studio activity carries only the exact Work filter, assignee and page in both links', () => {
  const caller = { filter: 'review', agent: 'pam', page: '2', task: 'another-record', notice: 'sent', return: '/projects' };
  assert.deepEqual(workActivityNavigation(caller), {
    activityHref: '/?view=activity&filter=review&agent=pam&page=2',
    workHref: '/?view=queue&filter=review&agent=pam&page=2',
    returnContext: 'Decisions · Ella Vator · Page 2'
  });
});

test('direct activity keeps its legacy default and ignores unrecognized or repeated values', () => {
  const defaults = {
    activityHref: '/?view=activity',
    workHref: '/?view=queue',
    returnContext: null
  };
  assert.deepEqual(workActivityNavigation({}), defaults);
  assert.deepEqual(workActivityNavigation({ filter: ['review', 'done'], agent: 'former-agent', page: '100000' }), defaults);
  assert.deepEqual(workActivityNavigation({ filter: 'unknown', agent: ['pam', 'oscar'], page: 0 }), defaults);
  assert.equal(workActivityNavigation({ agent: 'oscar', page: '00002' }).workHref, '/?view=queue&agent=oscar&page=2');
  assert.equal(workActivityNavigation({ filter: 'done', page: 2 }).workHref, '/?view=queue&filter=done&page=2');
});
