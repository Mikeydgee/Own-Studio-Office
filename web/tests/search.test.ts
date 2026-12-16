import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSearchGroups, demoSearch, matchesQuery, searchHref, searchKindLabels, searchKindOrder,
  searchKindSingular, type SearchResult
} from '../lib/search.ts';

const result = (over: Partial<SearchResult>): SearchResult => ({
  id: over.id ?? 'one', kind: 'enquiry', title: 'Alex Sample',
  detail: 'ENQ-024 · Residential', at: '2026-12-08T10:00:00Z', href: '/enquiries?enquiry=one', ...over
});

const results: SearchResult[] = [
  result({ id: 'enquiry', kind: 'enquiry', title: 'Alex Sample', detail: 'Garden room enquiry' }),
  result({ id: 'followup', kind: 'followup', title: 'Alex Sample', detail: 'Waiting on a reply', at: '2026-12-09' }),
  result({ id: 'question', kind: 'question', title: 'Do you charge for a consultation?', detail: 'Pricing', at: '2026-12-10T10:00:00Z' }),
  result({ id: 'task', kind: 'task', title: 'Review the garden room brief', detail: 'eDesign · Ella Vator', at: '2026-12-07T10:00:00Z' }),
  result({ id: 'project', kind: 'project', title: 'Garden Room Residence', detail: 'Residential · West Bridgford', at: '2026-12-11T10:00:00Z' }),
  result({ id: 'lead', kind: 'lead', title: 'Garden room, West Bridgford', detail: 'Scoping · £18,500', at: '2026-12-10T10:00:00Z' }),
  result({ id: 'document', kind: 'document', title: 'Garden room policy', detail: 'Policy · Approved', at: '2026-12-01T10:00:00Z' }),
  result({ id: 'quote', kind: 'quote', title: 'Garden quote', detail: '£24,000 · sent 5 December', at: '2026-12-05T10:00:00Z' }),
  result({ id: 'note', kind: 'note', title: 'Garden room note', detail: 'Oak seat, not painted', at: '2026-12-09T10:00:00Z' })
];

test('search matches any word in a title or detail, without case', () => {
  assert.equal(matchesQuery('alex', 'Alex Sample'), true);
  assert.equal(matchesQuery('GARDEN', 'Garden Room Residence'), true);
  assert.equal(matchesQuery('quote', 'Pricing and payment'), false);
  assert.equal(matchesQuery('', 'Anything'), false);
});

test('the owner sees every record type and staff see company records but not money or care', () => {
  const owner = buildSearchGroups(results, 'garden', true);
  assert.deepEqual(owner.map((group) => group.kind),
    ['enquiry', 'quote', 'task', 'project', 'note', 'document', 'lead']);

  const staff = buildSearchGroups(results, 'garden', false);
  assert.deepEqual(staff.map((group) => group.kind), ['enquiry', 'task', 'project', 'note', 'document']);
  assert.ok(!staff.some((group) => ['question', 'followup', 'quote', 'lead'].includes(group.kind)));
});

test('every label appears once in the kind order', () => {
  const labels = Object.keys(searchKindLabels).sort();
  assert.deepEqual([...searchKindOrder].sort(), labels);
  assert.deepEqual(Object.keys(searchKindSingular).sort(), labels);
  assert.equal(searchKindSingular.enquiry, 'Enquiry');
  assert.equal(searchKindSingular.followup, 'Follow-up');
});

test('each group is newest first and capped at ten results', () => {
  const many = Array.from({ length: 14 }, (_, index) => result({
    id: `enquiry-${index}`, kind: 'enquiry', title: `Enquiry ${index}`,
    detail: 'Garden room', at: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00Z`
  }));
  const groups = buildSearchGroups(many, 'garden', true);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 10);
  assert.equal(groups[0].items[0].id, 'enquiry-13');
});

test('an empty search has no groups' , () => {
  assert.deepEqual(buildSearchGroups(results, '   ', true), []);
});

test('search links keep the words and encode them', () => {
  assert.equal(searchHref('garden room'), '/search?q=garden+room');
  assert.equal(searchHref('  '), '/search');
});

test('the preview search returns the same grouped shape across every kind', () => {
  const groups = demoSearch('alex');
  assert.deepEqual(groups.map((group) => group.kind),
    ['enquiry', 'customer', 'followup', 'quote', 'note']);
  assert.equal(groups[0].items[0].title, 'Alex Sample');
  const knowledge = demoSearch('policy');
  assert.deepEqual(knowledge.map((group) => group.kind), ['document']);
  assert.deepEqual(demoSearch(''), []);
});
