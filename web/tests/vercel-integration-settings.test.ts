import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { integrationSettings, type SettingValue } from '../lib/integration-settings.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { clearIntegrationSettingsCache, connectSettings, deploySavedSettings, readSettingsStatus, writeSettings } = await import('../lib/vercel-integration-settings.ts');
hooks.deregister();

test('only the active production deployment can write allowlisted settings to its own Vercel project', async (t) => {
  const environment = {
    STUDIO_VERCEL_TOKEN: 'fixture-management-token', STUDIO_VERCEL_TEAM_ID: 'team_example', VERCEL_PROJECT_ID: 'prj_example',
    VERCEL_PROJECT_PRODUCTION_URL: 'desk.example.com', VERCEL_DEPLOYMENT_ID: 'dpl_current', VERCEL_ENV: 'preview',
    VERCEL_TARGET_ENV: 'production', VERCEL: '1', SUPABASE_URL: `https://${'a'.repeat(20)}.supabase.co`, STUDIO_SUPABASE_URL: ''
  };
  const previous = Object.fromEntries(Object.keys(environment).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, environment);
  const writes: { path: string; method?: string; body: object }[] = [];
  let activeId = 'dpl_current';
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, option: RequestInit) => {
    assert.equal(url.origin, 'https://api.vercel.com');
    assert.equal(url.searchParams.get('teamId'), 'team_example');
    assert.equal(option.redirect, 'error');
    if (url.pathname === '/v13/deployments/desk.example.com') {
      lookups += 1;
      return Response.json({ id: activeId, project: { id: 'prj_example' }, target: 'production', readyState: 'READY', name: 'studio-desk' });
    }
    if (url.pathname === '/v9/projects/prj_example') return Response.json({ id: 'prj_example', accountId: 'team_example' });
    if (url.pathname === '/v10/projects/prj_example/env' && option.method === 'GET') {
      assert.equal(url.searchParams.get('decrypt'), 'false');
      return Response.json({ envs: [
        { id: 'fixture-shared', key: 'RESEND_SEND_API_KEY', target: ['production', 'preview'], value: 'fixture-never-return' },
        ...(process.env.STUDIO_VERCEL_TOKEN ? [{ id: 'fixture-other', key: 'STUDIO_VERCEL_TOKEN', target: ['production'], value: 'fixture-never-return' }] : [])
      ] });
    }
    if (url.pathname === '/v6/deployments') {
      assert.equal(url.searchParams.get('projectId'), 'prj_example');
      return Response.json({ deployments: [{ state: 'READY' }] });
    }
    const body = JSON.parse(String(option.body));
    writes.push({ path: url.pathname, method: option.method, body });
    if (url.pathname === '/v9/projects/prj_example/env/fixture-shared') return Response.json({ key: 'RESEND_SEND_API_KEY' });
    if (url.pathname === '/v10/projects/prj_example/env') return Response.json({ created: { key: body.key }, failed: [] });
    if (url.pathname === '/v13/deployments') return Response.json({ id: 'dpl_next' });
    throw new Error('Unexpected request');
  });

  assert.deepEqual(await readSettingsStatus(), { state: 'needs-connection', canConnect: false, needsTeam: false });
  assert.equal(await connectSettings('candidate-fixture-token', 'team_other'), null);
  assert.equal(lookups, 0);
  process.env.VERCEL_ENV = 'production';
  const status = await readSettingsStatus();
  assert.equal(status.state, 'ready');
  assert.doesNotMatch(JSON.stringify(status), /fixture-never-return|STUDIO_VERCEL_TOKEN/);
  const values: SettingValue[] = [
    { field: integrationSettings.outbound[0], value: 're_fixture_replacement' },
    { field: integrationSettings.outbound[1], value: 'desk@example.com' }
  ];
  assert.equal((await writeSettings(values, false)).problems?.length, 1);
  assert.equal(writes.length, 0);
  const saved = await writeSettings(values, true);
  assert.equal(saved.saved?.length, 2);
  assert.doesNotMatch(JSON.stringify(saved), /re_fixture_replacement|desk@example.com/);
  assert.deepEqual(writes[0], { path: '/v9/projects/prj_example/env/fixture-shared', method: 'PATCH', body: { value: 're_fixture_replacement', type: 'sensitive' } });
  assert.deepEqual(writes[1], { path: '/v10/projects/prj_example/env', method: 'POST', body: { key: 'STUDIO_FROM_ADDRESS', value: 'desk@example.com', type: 'plain', target: ['production'] } });
  assert.equal((await writeSettings([{ field: integrationSettings.supabase[0], value: `https://${'b'.repeat(20)}.supabase.co` }], true)).problems?.length, 1);
  assert.equal(await deploySavedSettings(), 'dpl_next');
  assert.deepEqual(writes[2]?.body, { name: 'studio-desk', project: 'prj_example', deploymentId: 'dpl_current', target: 'production', meta: { action: 'redeploy' } });
  activeId = 'dpl_other';
  clearIntegrationSettingsCache();
  assert.equal((await readSettingsStatus()).state, 'old-deployment');
  assert.equal(await deploySavedSettings(), null);
  assert.equal(writes.length, 3);
  activeId = 'dpl_current';
  process.env.STUDIO_VERCEL_TOKEN = '';
  clearIntegrationSettingsCache();
  assert.deepEqual(await readSettingsStatus(), { state: 'needs-connection', canConnect: true, needsTeam: false });
  assert.deepEqual(await connectSettings('candidate-fixture-token', 'team_other'), { deployment: 'dpl_next' });
  assert.deepEqual(writes[3], { path: '/v10/projects/prj_example/env', method: 'POST', body: {
    key: 'STUDIO_VERCEL_TOKEN', value: 'candidate-fixture-token', type: 'sensitive', target: ['production']
  } });
});
