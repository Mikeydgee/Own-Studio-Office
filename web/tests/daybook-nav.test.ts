import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAppNav, looksLikeQuestion, primaryForActive, tabForActive } from '../app/daybook/app-nav.ts';
import { daybookHref, parseDaybookRoute, parseDaybookSearch } from '../app/daybook/routes.ts';

const OWNER_ALLOWED = new Set([
  'today', 'desk', 'home', 'robin', 'approvals', 'work', 'work-queue', 'queue', 'task', 'enquiries', 'enquiry',
  'customers', 'customer', 'questions', 'question', 'bookings', 'booking', 'follow-ups', 'followup', 'followups',
  'projects', 'project', 'decisions', 'decision', 'capacity', 'promises', 'promise', 'sourcing', 'products',
  'procurement', 'quotes', 'orders', 'risks', 'income', 'expenses', 'margin', 'forecast', 'collections', 'close',
  'growth', 'pipeline', 'leads', 'own-site', 'site', 'team', 'templates', 'template', 'knowledge', 'documents',
  'office', 'ai', 'studio-ai', 'services', 'pricing', 'studio-services', 'integrations', 'sync', 'security',
  'passkeys', 'sessions', 'accounts', 'channels'
]);

const STAFF_ALLOWED = new Set([
  'today', 'desk', 'home', 'robin', 'approvals', 'work', 'work-queue', 'queue', 'task', 'enquiries', 'enquiry',
  'customers', 'customer', 'bookings', 'booking', 'follow-ups', 'followup', 'followups', 'projects', 'project',
  'decisions', 'decision', 'capacity', 'sourcing', 'products', 'procurement', 'quotes', 'orders', 'risks', 'office',
  'knowledge', 'documents', 'templates', 'template', 'integrations', 'sync', 'security', 'passkeys', 'sessions', 'accounts', 'channels'
]);

const labels = (items: { label: string }[]) => items.map((item) => item.label);
const hrefs = (items: { href: string }[]) => items.map((item) => item.href);

test('owner navigation keeps every Daybook destination, tab and tool', () => {
  const nav = buildAppNav({ owner: true, allowed: OWNER_ALLOWED });
  assert.deepEqual(labels(nav.primary), ['Today', 'Work', 'Projects', 'Clients', 'Money', 'Studio']);
  assert.equal(nav.primary.find((item) => item.key === 'clients')?.href, '/customers');
  assert.deepEqual(labels(nav.tabs.work), ['Queue', 'Office', 'Channels', 'Handoffs', 'Capacity']);
  assert.deepEqual(labels(nav.tabs.projects), ['All projects', 'Decisions', 'Promises', 'Capacity']);
  assert.deepEqual(labels(nav.tabs.clients), ['Clients', 'Enquiries', 'Questions', 'Follow-ups', 'Bookings']);
  assert.deepEqual(labels(nav.tabs.money), ['Finance', 'Procurement', 'Growth']);
  assert.deepEqual(labels(nav.tabs.studio), ['Overview', 'own.site', 'Knowledge', 'Templates', 'Team', 'Accounts', 'Integrations', 'AI controls', 'Services & pricing', 'Security']);
  assert.equal(nav.tabs.today[0].href, '/');
  // Every original shell destination is reachable from the jumps or the More sheet.
  const everyHref = new Set([...hrefs(nav.primary), ...nav.jumps.map((jump) => jump.href),
    ...nav.more.flatMap((group) => group.items.map((item) => item.href))]);
  for (const href of ['/brief', '/approvals', '/office', '/handoffs', '/projects/decisions', '/follow-ups/promises',
    '/projects/capacity', '/customers', '/enquiries', '/questions', '/follow-ups', '/bookings', '/finance',
    '/sourcing', '/growth', '/own.site', '/knowledge', '/templates', '/team', '/integrations', '/channels', '/studio/ai',
    '/studio/services', '/security', '/accounts', '/search', '/ask', '/work/activity']) {
    assert.ok(everyHref.has(href), `missing ${href}`);
  }
  assert.deepEqual(labels(nav.mobile), ['Today', 'Work', 'Projects', 'Clients']);
});

test('staff navigation hides owner-only tools and gates optional routes', () => {
  const nav = buildAppNav({ owner: false, allowed: STAFF_ALLOWED });
  assert.equal(nav.primary.find((item) => item.key === 'clients')?.href, '/enquiries');
  assert.deepEqual(labels(nav.tabs.today), ['Today']);
  assert.deepEqual(labels(nav.tabs.clients), ['Enquiries', 'Bookings']);
  assert.deepEqual(labels(nav.tabs.money), ['Expenses', 'Procurement']);
  assert.equal(nav.tabs.money[0].href, '/finance');
  assert.deepEqual(labels(nav.tabs.studio), ['Overview', 'Knowledge', 'Templates', 'Accounts', 'Integrations', 'Security']);
  assert.deepEqual(labels(nav.tabs.work), ['Queue', 'Office', 'Channels', 'Handoffs', 'Capacity']);
  assert.ok(!nav.jumps.some((jump) => jump.href === '/ask' || jump.href === '/growth' || jump.href === '/team' || jump.href === '/customers'));
  assert.ok(!nav.more.some((group) => group.items.some((item) => item.href === '/ask')));
});

test('optional features stay hidden when the rollout session does not allow them', () => {
  const allowed = new Set(['work', 'office', 'projects', 'project', 'knowledge', 'templates', 'security']);
  const owner = buildAppNav({ owner: true, allowed });
  assert.ok(!labels(owner.tabs.today).includes('Approvals'));
  assert.ok(!labels(owner.tabs.work).includes('Capacity'));
  assert.ok(!labels(owner.tabs.studio).includes('AI controls'));
  assert.ok(!labels(owner.tabs.studio).includes('Services & pricing'));
  assert.ok(labels(owner.tabs.today).includes('Weekly brief'));
  assert.ok(!owner.jumps.some((jump) => jump.href === '/approvals' || jump.href === '/studio/ai'));

  const staff = buildAppNav({ owner: false, allowed });
  assert.deepEqual(labels(staff.tabs.work), ['Queue', 'Office', 'Handoffs']);
  assert.deepEqual(labels(staff.tabs.projects), ['All projects']);
  assert.deepEqual(labels(staff.tabs.money), ['Expenses']);
});

test('null allowed list falls back to role-only rules', () => {
  const owner = buildAppNav({ owner: true, allowed: null });
  assert.ok(labels(owner.tabs.studio).includes('AI controls'));
  assert.ok(labels(owner.tabs.projects).includes('Promises'));
  const staff = buildAppNav({ owner: false, allowed: null });
  assert.ok(!labels(staff.tabs.clients).includes('Clients'));
  assert.ok(!labels(staff.tabs.money).includes('Growth'));
});

test('active keys map to the right primary destination and tab', () => {
  assert.equal(primaryForActive('work-queue'), 'work');
  assert.equal(primaryForActive('desk'), 'today');
  assert.equal(primaryForActive('customers'), 'clients');
  assert.equal(primaryForActive('finance'), 'money');
  assert.equal(primaryForActive('security'), 'studio');
  assert.equal(primaryForActive('channels'), 'work');
  assert.equal(primaryForActive('ask'), null);
  assert.equal(primaryForActive('search'), null);
  assert.equal(tabForActive('finance'), 'finance');
  assert.equal(tabForActive('sourcing'), 'procurement');
  assert.equal(tabForActive('studio-ai'), 'ai');
  assert.equal(tabForActive('work-queue'), 'queue');
  assert.equal(tabForActive('channels'), 'channels');
});

test('questions open Robin first; plain words search records first', () => {
  assert.equal(looksLikeQuestion('What needs me today?'), true);
  assert.equal(looksLikeQuestion('what changed this week'), true);
  assert.equal(looksLikeQuestion('Draft a follow-up'), true);
  assert.equal(looksLikeQuestion('Foundry sample'), false);
  assert.equal(looksLikeQuestion('  '), false);
});

test('legacy preview links resolve to the matching view, tab and item', () => {
  assert.deepEqual(parseDaybookSearch('?view=customer&name=Alex%20Sample'), { view: 'clients', tab: 'clients', item: 'client-alex' });
  assert.deepEqual(parseDaybookRoute({ view: 'enquiries', enquiry: 'sample-enquiry-home' }), { view: 'clients', tab: 'enquiries', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'questions' }), { view: 'clients', tab: 'questions', item: 'question-garden' });
  assert.equal(parseDaybookRoute({ view: 'follow-ups' }).tab, 'follow-ups');
  assert.deepEqual(parseDaybookRoute({ view: 'follow-ups' }), { view: 'clients', tab: 'follow-ups', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'office' }), { view: 'work', tab: 'office', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'growth', anchor: 'pipeline' }), { view: 'money', tab: 'growth', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'knowledge' }), { view: 'studio', tab: 'knowledge', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'templates' }), { view: 'studio', tab: 'templates', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'integrations' }), { view: 'studio', tab: 'integrations', item: null });
  assert.deepEqual(parseDaybookRoute({ view: 'search', item: 'garden room' }), { view: 'today', tab: '', item: 'garden room' });
  // `project=` maps old sample ids to the current project item and rejects unrelated text.
  assert.equal(parseDaybookRoute({ view: 'projects', project: 'sample-residential' }).item, 'project-garden');
  assert.equal(parseDaybookRoute({ view: 'projects', project: 'project-shop' }).item, 'project-shop');
  assert.equal(parseDaybookRoute({ view: 'projects', project: 'not-a-project' }).item, 'project-garden');
  // Current links still work and keep their shape.
  assert.deepEqual(parseDaybookSearch('?view=clients&tab=clients'), { view: 'clients', tab: 'clients', item: 'client-alex' });
  assert.deepEqual(parseDaybookSearch('?view=clients&tab=clients&item=client-sam'), { view: 'clients', tab: 'clients', item: 'client-sam' });
  assert.equal(daybookHref({ view: 'clients', tab: 'clients', item: 'client-alex' }), '/preview?view=clients');
  // Unknown views still fall back to Today.
  assert.deepEqual(parseDaybookRoute({ view: 'nonsense' }), { view: 'today', tab: '', item: 'need-brief' });
});
