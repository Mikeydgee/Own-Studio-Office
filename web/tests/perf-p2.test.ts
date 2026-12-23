import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createFeedCache, ENQUIRY_FEED_LIMITS } from '../lib/enquiry-feed-cache.ts';
import { customerLookupFilters, customerSeedEmail } from '../lib/customer.ts';
import { knowledgeBodyIds } from '../lib/knowledge.ts';
import { templateBodyIds } from '../lib/email-template.ts';

test('PERF-03: the external enquiry feed cache reuses a value, shares one load and serves stale data on failure', async () => {
  let clock = 1_000;
  const cache = createFeedCache<string>({ ttlMs: 30_000, staleMs: 600_000, now: () => clock });
  let loads = 0;
  let release!: (value: string) => void;
  const slow = new Promise<string>((resolve) => { release = resolve; });
  const first = cache.read(async () => { loads += 1; return slow; });
  const second = cache.read(async () => { loads += 1; return 'second'; });
  release('first');
  assert.deepEqual(await Promise.all([first, second]), ['first', 'first']);
  assert.equal(loads, 1, 'concurrent callers share one load');

  clock += 10_000;
  assert.equal(await cache.read(async () => { loads += 1; return 'third'; }), 'first');
  assert.equal(loads, 1, 'a value inside the TTL is reused');

  clock += 30_000;
  let failure = 0;
  assert.equal(await cache.read(async () => { failure += 1; throw new Error('bridge down'); }), 'first');
  assert.equal(failure, 1, 'a failed refresh keeps the recent value');
  assert.equal(cache.peek(), 'first');

  clock += 700_000;
  await assert.rejects(() => cache.read(async () => { throw new Error('bridge still down'); }), /bridge still down/);
  cache.clear();
  assert.equal(cache.peek(), null);
  assert.equal(await cache.read(async () => 'fresh'), 'fresh');
  assert.equal(cache.peek(), 'fresh');

  // The bridge must give up well inside a page render budget.
  assert.ok(ENQUIRY_FEED_LIMITS.connectTimeoutMs <= 1_000);
  assert.ok(ENQUIRY_FEED_LIMITS.queryTimeoutMs <= 2_000);
});

test('PERF-06: customer lookup filters keep only safe database filter values', () => {
  assert.deepEqual(customerLookupFilters({ name: 'Alex Smith', email: 'ALEX@Example.com ' }),
    { name: 'Alex Smith', email: 'alex@example.com' });
  assert.deepEqual(customerLookupFilters({ name: 'Smith, Jane', email: 'not-an-email' }),
    { name: null, email: null });
  assert.deepEqual(customerLookupFilters({ name: 'A*B', email: 'alex@example.com' }),
    { name: null, email: 'alex@example.com' });
  assert.deepEqual(customerLookupFilters({ name: 'Ann (work)', email: 'a@b.co' }).name, null);
  assert.deepEqual(customerLookupFilters({ name: '', email: '' }), { name: null, email: null });
});

test('PERF-06: the customer email thread uses an explicit email or the first matching record', () => {
  const enquiries = [{ contact_name: 'Alex Smith', email: 'ALEX@Example.com' }];
  const questions = [{ asker_name: 'Alex Smith', asker_email: 'other@example.com' }];
  const followups = [{ customer_name: 'Alex Smith', customer_email: 'follow@example.com' }];
  assert.equal(customerSeedEmail({ name: 'Alex Smith', email: 'alex@example.com', enquiries, questions, followups }), 'alex@example.com');
  assert.equal(customerSeedEmail({ name: 'Alex Smith', email: null, enquiries, questions, followups }), 'alex@example.com');
  assert.equal(customerSeedEmail({ name: 'No Match', email: null, enquiries, questions, followups }), '');
});

test('PERF-06: knowledge page reads bodies only for revisions it shows', () => {
  const documents = [
    { id: 'doc-1', status: 'approved', version: 2 },
    { id: 'doc-2', status: 'needs_review', version: 1 }
  ] as Parameters<typeof knowledgeBodyIds>[0];
  const revisions = [
    { id: 'r-old', document_id: 'doc-1', revision: 1, status: 'superseded' },
    { id: 'r-approved', document_id: 'doc-1', revision: 2, status: 'approved' },
    { id: 'r-pending', document_id: 'doc-1', revision: 3, status: 'needs_review' },
    { id: 'r-newest', document_id: 'doc-2', revision: 2, status: 'needs_review' },
    { id: 'r-older', document_id: 'doc-2', revision: 1, status: 'rejected' }
  ] as Parameters<typeof knowledgeBodyIds>[1];
  const ids = knowledgeBodyIds(documents, revisions);
  assert.deepEqual(new Set(ids), new Set(['r-approved', 'r-pending', 'r-newest']));
  assert.equal(ids.includes('r-older'), false);
  assert.equal(ids.includes('r-old'), false);
});

test('PERF-06: template page reads subject and body only for revisions it shows', () => {
  const templates = [
    { id: 'tpl-1', status: 'approved', version: 2 },
    { id: 'tpl-2', status: 'rejected', version: 1 }
  ] as Parameters<typeof templateBodyIds>[0];
  const revisions = [
    { id: 'old', template_id: 'tpl-1', revision: 1, status: 'superseded' },
    { id: 'approved', template_id: 'tpl-1', revision: 2, status: 'approved' },
    { id: 'newest', template_id: 'tpl-2', revision: 3, status: 'needs_review' },
    { id: 'older-waiting', template_id: 'tpl-2', revision: 2, status: 'rejected' }
  ] as Parameters<typeof templateBodyIds>[1];
  const ids = templateBodyIds(templates, revisions);
  assert.deepEqual(new Set(ids), new Set(['approved', 'newest']));
  assert.equal(ids.includes('old'), false);
  assert.equal(ids.includes('older-waiting'), false);
});

test('PERF-05: settings status reads deployment and variables in one wave and caches the answer', async (t) => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
    }
  });
  const settings = await import('../lib/vercel-integration-settings.ts');
  hooks.deregister();
  const environment = {
    STUDIO_VERCEL_TOKEN: 'fixture-management-token', STUDIO_VERCEL_TEAM_ID: 'team_example',
    VERCEL_PROJECT_ID: 'prj_example', VERCEL_PROJECT_PRODUCTION_URL: 'desk.example.com',
    VERCEL_DEPLOYMENT_ID: 'dpl_current', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production',
    VERCEL: '1', SUPABASE_URL: `https://${'a'.repeat(20)}.supabase.co`, STUDIO_SUPABASE_URL: ''
  };
  const previous = Object.fromEntries(Object.keys(environment).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    settings.clearIntegrationSettingsCache();
  });
  Object.assign(process.env, environment);
  settings.clearIntegrationSettingsCache();
  let calls = 0;
  let active = 'dpl_current';
  let failVariables = false;
  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    calls += 1;
    await delay(60);
    if (url.pathname === '/v13/deployments/desk.example.com') {
      return Response.json({ id: active, project: { id: 'prj_example' }, target: 'production', readyState: 'READY', name: 'studio-desk' });
    }
    if (url.pathname === '/v10/projects/prj_example/env') {
      if (failVariables) return Response.json({ error: 'down' }, { status: 500 });
      return Response.json({ envs: [{ id: 'env-1', key: 'STUDIO_FROM_ADDRESS', target: ['production'], type: 'plain' }] });
    }
    throw new Error('Unexpected request');
  });

  const started = Date.now();
  const status = await settings.readSettingsStatus();
  const elapsed = Date.now() - started;
  assert.equal(status.state, 'ready');
  assert.ok(calls === 2, 'both reads ran');
  assert.ok(elapsed < 220, `reads ran in parallel, took ${elapsed}ms`);

  // A second read inside the cache window makes no request.
  assert.equal((await settings.readSettingsStatus()).state, 'ready');
  assert.equal(calls, 2);

  // A fresh read sees the new deployment state.
  active = 'dpl_other';
  assert.equal((await settings.readSettingsStatus({ fresh: true })).state, 'old-deployment');

  settings.clearIntegrationSettingsCache();
  active = 'dpl_current';
  failVariables = true;
  const before = calls;
  assert.equal((await settings.readSettingsStatus()).state, 'unavailable');
  assert.equal(calls - before, 2);
});
