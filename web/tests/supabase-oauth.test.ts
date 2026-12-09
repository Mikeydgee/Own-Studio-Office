import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { authorizeSupabase, checkOAuthState, permitsProjectKeyRead, startOAuthState } from '../lib/supabase-oauth-state.ts';

const projectRef = 'a'.repeat(20);
const redirectUri = 'https://desk.example.com/integrations/supabase/callback';

test('Supabase OAuth state binds PKCE to the owner, session, current project and expiry', () => {
  const pending = startOAuthState('owner', 'session', projectRef, 'fixture-signing-secret', 1000);
  const canRead = (cookie: string, state: string, owner = 'owner', session = 'session', ref = projectRef, now = 2000) =>
    checkOAuthState(cookie, state, owner, session, ref, 'fixture-signing-secret', now);
  const verifier = canRead(pending.cookie, pending.state);
  assert.ok(verifier);
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), pending.challenge);
  assert.equal(canRead(`${pending.cookie}x`, pending.state), null);
  assert.equal(canRead(pending.cookie, 'x'.repeat(43)), null);
  assert.equal(canRead(pending.cookie, pending.state, 'staff'), null);
  assert.equal(canRead(pending.cookie, pending.state, 'owner', 'new-session'), null);
  assert.equal(canRead(pending.cookie, pending.state, 'owner', 'session', 'b'.repeat(20)), null);
  assert.equal(canRead(pending.cookie, pending.state, 'owner', 'session', projectRef, 601000), null);
  const consent = authorizeSupabase('fixture-id', redirectUri, projectRef, pending.state, pending.challenge);
  assert.equal(consent.origin, 'https://api.supabase.com');
  assert.equal(consent.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(consent.searchParams.get('project_ref'), projectRef);
  assert.equal(consent.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(consent.searchParams.get('code_verifier'), null);
});

test('Supabase OAuth rejects organisation-wide or unrelated grants and excess scopes', () => {
  assert.equal(permitsProjectKeyRead({ project_refs: [projectRef], scope: 'secrets:read' }, projectRef), true);
  assert.equal(permitsProjectKeyRead({ project_refs: [projectRef], scope: 'projects:read secrets:read' }, projectRef), true);
  assert.equal(permitsProjectKeyRead({ project_refs: null, scope: 'secrets:read' }, projectRef), false);
  assert.equal(permitsProjectKeyRead({ project_refs: [projectRef, 'b'.repeat(20)], scope: 'secrets:read' }, projectRef), false);
  assert.equal(permitsProjectKeyRead({ project_refs: ['b'.repeat(20)], scope: 'secrets:read' }, projectRef), false);
  assert.equal(permitsProjectKeyRead({ project_refs: [projectRef], scope: 'secrets:read secrets:write' }, projectRef), false);
  assert.equal(permitsProjectKeyRead({ project_refs: [projectRef], scope: 'projects:read' }, projectRef), false);
});

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { importSupabaseKeys } = await import('../lib/supabase-oauth.ts');
hooks.deregister();

test('authorised Supabase import reads two selected keys and writes production-only Vercel overrides', async (t) => {
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', VERCEL_PROJECT_ID: 'prj_example',
    STUDIO_VERCEL_TEAM_ID: 'team_example', STUDIO_VERCEL_TOKEN: 'fixture-management-token', VERCEL_DEPLOYMENT_ID: 'dpl_current',
    VERCEL_PROJECT_PRODUCTION_URL: 'desk.example.com', SUPABASE_URL: `https://${projectRef}.supabase.co`, STUDIO_SUPABASE_URL: '' };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const reads: string[] = [];
  const writes: { key: string; type: string; target: string[] }[] = [];
  let grants: string[] | null = null;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const u = new URL(input);
    const keyRoot = `/v1/projects/${projectRef}/api-keys`;
    if (u.pathname === '/v1/oauth/token') {
      assert.equal(u.origin, 'https://api.supabase.com');
      assert.equal(new URLSearchParams(init.body as URLSearchParams).get('redirect_uri'), redirectUri);
      return Response.json({ project_refs: grants, scope: 'secrets:read', access_token: 'fixture-provider-grant' });
    }
    if (u.origin === 'https://api.supabase.com') {
      reads.push(u.pathname + u.search);
      if (u.pathname === keyRoot && u.search === '?reveal=false') return Response.json([
        { id: 'unrelated-legacy', type: 'legacy' }, { id: 'desk-public', type: 'publishable', name: 'default' },
        { id: 'unrelated-secret', type: 'secret', name: 'other' }, { id: 'desk-server', type: 'secret', name: 'studio-desk' }
      ]);
      if (u.pathname === `${keyRoot}/desk-public`) return Response.json({ api_key: 'sb_publishable_fixture_only' });
      if (u.pathname === `${keyRoot}/desk-server`) return Response.json({ api_key: 'sb_secret_fixture_only' });
    }
    if (u.origin === `https://${projectRef}.supabase.co`) {
      if (u.pathname === '/auth/v1/settings') return Response.json({});
      if (u.pathname === '/rest/v1/studio_members') return new Response(null, { status: 200 });
    }
    if (u.origin === 'https://api.vercel.com') {
      if (u.pathname === '/v13/deployments/desk.example.com') return Response.json({ id: 'dpl_current', projectId: 'prj_example', name: 'desk', target: 'production', readyState: 'READY' });
      if (u.pathname === '/v10/projects/prj_example/env' && init.method === 'GET') return Response.json({ envs: [
        { id: 'existing', key: 'SUPABASE_PUBLISHABLE_KEY', target: ['preview', 'production'] },
        { id: 'managed', key: 'SUPABASE_SECRET_KEY', configurationId: 'fixture', target: ['production'] }
      ] });
      if (u.pathname === '/v10/projects/prj_example/env' && init.method === 'POST') {
        const { key, type, target } = JSON.parse(String(init.body));
        writes.push({ key, type, target });
        return Response.json({ created: { key }, failed: [] });
      }
    }
    throw new Error('Unexpected test request');
  });
  const oauth = { clientId: 'fixture-id', secret: 'fixture-secret', projectRef, redirectUri };
  assert.equal(await importSupabaseKeys(oauth, 'fixture-code', 'fixture-verifier'), 'scope');
  assert.deepEqual(reads, []);
  grants = [projectRef];
  assert.equal(await importSupabaseKeys(oauth, 'fixture-code', 'fixture-verifier'), 'saved');
  assert.deepEqual(reads, [
    `/v1/projects/${projectRef}/api-keys?reveal=false`, `/v1/projects/${projectRef}/api-keys/desk-public?reveal=true`,
    `/v1/projects/${projectRef}/api-keys/desk-server?reveal=true`
  ]);
  assert.deepEqual(writes.sort((a, b) => a.key.localeCompare(b.key)), [
    { key: 'STUDIO_SUPABASE_PUBLISHABLE_KEY', type: 'sensitive', target: ['production'] },
    { key: 'STUDIO_SUPABASE_SECRET_KEY', type: 'sensitive', target: ['production'] }
  ]);
});
