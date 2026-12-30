import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import { test } from 'node:test';
import { integrationSettings, integrationValues, resolveVariable, supabaseOrigin, variableScopes } from '../lib/integration-settings.ts';

const ref = 'a'.repeat(20);

test('integration forms accept only registered settings, and validate formats without echoing input', () => {
  const form = new FormData();
  form.set('RESEND_SEND_API_KEY', ' re_abcdefghijklmnop ');
  form.set('STUDIO_FROM_ADDRESS', 'Own. Studio Desk <onboarding@resend.dev>');
  form.set('STUDIO_VERCEL_TOKEN', 'forged-management-value');
  form.set('CRON_SECRET', 'forged-other-group');
  const parsed = integrationValues('outbound', form);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.values.map(({ field, value }) => [field.key, value]), [
    ['RESEND_SEND_API_KEY', 're_abcdefghijklmnop'], ['STUDIO_FROM_ADDRESS', 'Own. Studio Desk <onboarding@resend.dev>']
  ]);
  form.set('RESEND_SEND_API_KEY', 'invalid-test-text');
  form.append('STUDIO_FROM_ADDRESS', 'somebody@example.com');
  const rejected = integrationValues('outbound', form);
  assert.equal(rejected.values.length, 0);
  assert.equal(rejected.problems.length, 2);
  assert.doesNotMatch(JSON.stringify(rejected.problems), /invalid-test-text|somebody@example/);
});

test('the source connection permits only the read-only Supabase endpoint and safe URL options', () => {
  const form = new FormData();
  const safe = `postgresql://own_studio_enquiry_reader.${ref}:test-only@aws-0-eu-west-2.pooler.supabase.com:5432/postgres`;
  form.set('OWN_SOURCE_DATABASE_URL', `${safe}?sslmode=require`);
  assert.equal(integrationValues('enquiries', form).values[0].value, safe);
  for (const unsafe of [`${safe}?host=localhost`, safe.replace('own_studio_enquiry_reader', 'postgres'),
    safe.replace('aws-0-eu-west-2.pooler.supabase.com', 'localhost')]) {
    form.set('OWN_SOURCE_DATABASE_URL', unsafe);
    assert.equal(integrationValues('enquiries', form).problems.length, 1);
  }
  assert.equal(supabaseOrigin(`https://${ref}.supabase.co/`), `https://${ref}.supabase.co`);
  assert.equal(supabaseOrigin(`https://${ref}.supabase.co/auth/v1`), null);
  assert.equal(supabaseOrigin(`https://${ref}.supabase.co@example.com`), null);
});

test('Vercel scope resolution preserves shared settings and protects provider-managed variables', () => {
  const [url, publishable, secret] = integrationSettings.supabase;
  const vars = [
    { id: 'shared', key: url.key, target: ['preview', 'production'], type: 'plain' },
    { id: 'preview-only', key: publishable.key, target: ['preview'] },
    { id: 'managed', key: secret.key, target: ['production'], configurationId: 'provider-id' }
  ];
  assert.equal(resolveVariable(vars, url).current?.id, 'shared');
  assert.equal(resolveVariable(vars, url).shared, true);
  assert.equal(resolveVariable(vars, publishable).saved, false);
  const managed = resolveVariable(vars, secret);
  assert.equal(managed.key, 'STUDIO_SUPABASE_SECRET_KEY');
  assert.equal(managed.saved, true);
  assert.equal(managed.current, undefined);
  assert.equal(resolveVariable([...vars, { id: 'manual', key: managed.key, target: ['production'] }], secret).current?.id, 'manual');
  assert.equal(resolveVariable([...vars, { id: 'duplicate', key: url.key, target: ['production'] }], url).blocked, true);
  const smtp = integrationSettings.outbound[0];
  assert.equal(resolveVariable([{ id: 'managed-smtp', key: smtp.key, target: ['production'], configurationId: 'id' }], smtp).blocked, true);
});

test('shared Vercel variables name every environment they change', () => {
  const [url] = integrationSettings.supabase;
  const shared = { id: 'shared', key: url.key, target: ['preview', 'production', 'development'], customEnvironmentIds: ['custom-1'], type: 'plain' };
  const resolved = resolveVariable([shared], url);
  assert.equal(resolved.shared, true);
  assert.deepEqual(resolved.sharedWith, ['development', 'preview', 'production', 'custom environments']);
  assert.equal(resolveVariable([{ id: 'prod', key: url.key, target: ['production'] }], url).shared, false);
  assert.deepEqual(variableScopes(undefined), []);
});

test('VAPID rotation validates a complete matching key pair', () => {
  const key = createECDH('prime256v1');
  key.generateKeys();
  const form = new FormData();
  form.set('STUDIO_VAPID_PUBLIC_KEY', key.getPublicKey().toString('base64url'));
  assert.equal(integrationValues('push', form).problems.length, 1);
  form.set('STUDIO_VAPID_PRIVATE_KEY', key.getPrivateKey().toString('base64url'));
  assert.equal(integrationValues('push', form).problems.length, 0);
  assert.equal(integrationValues('push', form).values.length, 2);
});
