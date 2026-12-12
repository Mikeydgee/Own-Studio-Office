import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addRecent, parseRecent, recentSearchLimit, type RecentItem } from '../lib/recent-search.ts';

const item = (id: string, over: Partial<RecentItem> = {}): RecentItem => ({
  id, kind: 'enquiry', title: 'Alex Sample', detail: 'ENQ-024 · Residential',
  href: '/enquiries?enquiry=one', ...over
});

test('recent items survive a bad or missing stored list', () => {
  assert.deepEqual(parseRecent(null), []);
  assert.deepEqual(parseRecent('not json'), []);
  assert.deepEqual(parseRecent('{"id":"one"}'), []);
  assert.deepEqual(parseRecent(JSON.stringify([{ id: 7 }])), []);
});

test('recent items keep only safe links and known kinds', () => {
  const raw = JSON.stringify([
    item('one'),
    item('external', { href: 'https://example.com' }),
    item('protocol', { href: '//example.com' }),
    item('unknown', { kind: 'secret' as never }),
    item('no-title', { title: '' })
  ]);
  assert.deepEqual(parseRecent(raw).map((row) => row.id), ['one']);
});

test('recent items are capped, newest first, and never repeat', () => {
  const many = Array.from({ length: recentSearchLimit + 4 }, (_, index) => item(`row-${index}`));
  assert.equal(parseRecent(JSON.stringify(many)).length, recentSearchLimit);

  const list = addRecent([item('one'), item('two')], item('two', { title: 'Moved to the top' }));
  assert.deepEqual(list.map((row) => row.id), ['two', 'one']);
  assert.equal(list[0].title, 'Moved to the top');

  const seen = addRecent(many.slice(0, recentSearchLimit), item('new'));
  assert.equal(seen.length, recentSearchLimit);
  assert.equal(seen[0].id, 'new');
});

test('an unsafe item is not added', () => {
  const list = [item('one')];
  assert.deepEqual(addRecent(list, item('bad', { href: 'https://example.com' })), list);
});
