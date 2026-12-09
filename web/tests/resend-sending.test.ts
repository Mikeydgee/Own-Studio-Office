import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { outboundConfigured, resendOAuthConfig } = await import('../lib/config.ts');
const { authorizeResend, resendSendingToken } = await import('../lib/resend-sending.ts');
hooks.deregister();

test('Resend OAuth is opt-in, production-only and requests only sending for the designated owner', async (t) => {
  const uid = '9f503c6b-17bc-4ccd-b560-367043349e11';
  const connector = 'oauth/studio-resend';
  const oidc = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url')}.fixture`;
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', VERCEL_REGION: '',
    VERCEL_PROJECT_PRODUCTION_URL: 'desk.example.com', VERCEL_OIDC_TOKEN: oidc,
    STUDIO_RESEND_AUTH_MODE: '', STUDIO_RESEND_CONNECTOR: connector, STUDIO_RESEND_CONNECT_OWNER: uid,
    RESEND_SEND_API_KEY: 're_fixture_dedicated', RESEND_API_KEY: 're_fixture_marketplace', STUDIO_FROM_ADDRESS: 'studio@example.com',
    STUDIO_SUPABASE_URL: 'https://fixture.supabase.co', STUDIO_SUPABASE_SECRET_KEY: 'sb_secret_fixture' };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  let consentUrl = 'https://connect.vercel.com/authorize/fixture';
  let grantAvailable = false;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.vercel.com');
    assert.equal(new Headers(init.headers).get('Authorization'), `Bearer ${oidc}`);
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body.subject, { type: 'user', id: uid });
    assert.deepEqual(body.scopes, ['emails:send']);
    if (url.pathname === `/v1/connect/authorize/${encodeURIComponent(connector)}`) {
      assert.equal(body.returnUrl, 'https://desk.example.com/integrations?resend=returned');
      return Response.json({ url: consentUrl });
    }
    assert.equal(url.pathname, `/v1/connect/token/${encodeURIComponent(connector)}`);
    return grantAvailable
      ? Response.json({ token: 'fixture-send-token', expiresAt: Date.now() + 120_000 })
      : Response.json({ error: 'user_authorization_required' }, { status: 403 });
  });

  const config = resendOAuthConfig();
  assert.ok(config);
  assert.equal(await authorizeResend(config), consentUrl);
  consentUrl = 'https://example.net/invalid-consent';
  await assert.rejects(authorizeResend(config), /Unexpected Resend authorisation URL/);
  assert.equal(await resendSendingToken(), 're_fixture_dedicated');
  process.env.RESEND_SEND_API_KEY = '';
  assert.equal(await resendSendingToken(), 're_fixture_marketplace');

  process.env.STUDIO_RESEND_AUTH_MODE = 'oauth';
  assert.equal(outboundConfigured(), true);
  await assert.rejects(resendSendingToken());
  grantAvailable = true;
  assert.equal(await resendSendingToken(), 'fixture-send-token');
  process.env.VERCEL_TARGET_ENV = 'preview';
  assert.equal(resendOAuthConfig(), null);
  assert.equal(outboundConfigured(), false);
  await assert.rejects(resendSendingToken(), /OAuth configuration unavailable/);
});
