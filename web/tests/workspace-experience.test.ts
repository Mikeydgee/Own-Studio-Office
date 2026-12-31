import assert from 'node:assert/strict';
import test from 'node:test';
import { searchRecordTarget, searchScope, scopeAllows, textSearchFilters } from '../lib/search-target.ts';
import { buildSearchGroups } from '../lib/search.ts';
import { workspacePath, workspaceScope } from '../lib/workspace-return.ts';

const id = '41685475-b8da-415c-9047-0a82312bd4e5';

test('search scopes only include record kinds the role can actually open', () => {
  assert.equal(searchScope('template', false), 'template');
  assert.equal(searchScope('customer', false), 'all');
  assert.equal(searchScope('question', false), 'all');
  assert.equal(searchScope('question', true), 'question');
  assert.equal(scopeAllows('project', 'question'), false);
  assert.equal(scopeAllows('all', 'question'), true);
});

test('source links target one precise record or immutable revision', () => {
  assert.equal(searchRecordTarget('question', id), `/records/question/${id}`);
  assert.equal(searchRecordTarget('followup', id), `/records/followup/${id}`);
  assert.equal(searchRecordTarget('document', id, 3), `/records/document/${id}?revision=3`);
  assert.equal(searchRecordTarget('template', id, 2), `/records/template/${id}?revision=2`);
  assert.equal(searchRecordTarget('document', id, 0), `/records/document/${id}`);
});

test('workspace restoration is tab-scoped, canonical and has no customer query data', () => {
  assert.equal(workspaceScope(id, true), `studio-last-workspace-v2:${id}:owner`);
  assert.notEqual(workspaceScope(id, true), workspaceScope(id, false));
  assert.equal(workspacePath(`/projects/${id}`, 'token=private', '#notes', true), `/projects/${id}#notes`);
  assert.equal(workspacePath('/customers', 'name=Ada&email=a%40example.org', '', true), '/customers');
  assert.equal(workspacePath('/customers', '', '', false), null);
  assert.equal(workspacePath('/', `task=${id}&filter=review&notice=sent`, '#review', false), `/?task=${id}&filter=review#review`);
  assert.equal(workspacePath('/', 'view=queue', '', true), '/?view=queue');
  assert.equal(workspacePath('/', 'view=queue', '', false), null);
  assert.equal(workspacePath('/', `view=queue&filter=review&agent=pam&page=2&task=${id}&notice=sent`, '#review', true),
    `/?view=queue&task=${id}&filter=review&page=2&agent=pam#review`);
  assert.equal(workspacePath('/', `view=queue&task=${id}&history=3&filter=review&agent=pam&page=2`, '#decision-history', true),
    `/?view=queue&task=${id}&history=3&filter=review&page=2&agent=pam#decision-history`);
  assert.equal(workspacePath('/', 'history=3', '', true), null);
  assert.equal(workspacePath('/', '', '', true), null);
  assert.equal(workspacePath('/security', '', '', true), null);
  assert.equal(workspacePath('//example.org', '', '', true), null);
  assert.equal(workspacePath('/client/projects', '', '', true), null);
  assert.equal(workspacePath(`/records/document/${id}`, 'revision=3&email=private', '', false), `/records/document/${id}?revision=3`);
  assert.equal(workspacePath(`/records/quote/${id}`, '', '', false), null);
});

test('archive candidates are filtered before capping and omit query-only text from result payloads', () => {
  const quarter = Array.from({length: 230}, (_, index) => ({
    id: `row-${index}`, kind: 'note' as const, title: `Site note ${index}`, detail: 'Record summary',
    at: `2026-10-01T00:00:${String(index % 60).padStart(2,'0')}Z`, href: `/note-${index}`
  }));
  const record = { id: 'old', kind: 'note' as const, title: 'Survey record', detail: 'Record summary',
    at: '2025-01-08T00:00:00Z', href: '/records/note/old', searchable: 'cerulean landing archive note' };
  const groups = buildSearchGroups([...quarter, record], 'cerulean', true, 'note');
  assert.equal(groups.flatMap(group => group.items)[0]?.href, record.href);
  assert.equal(Object.hasOwn(groups[0].items[0], 'searchable'), false);
  assert.equal(textSearchFilters('oak,100%_', ['reference']), 'reference.ilike.' + JSON.stringify('%oak,100\\%\\_%'));
});
