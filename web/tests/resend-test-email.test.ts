import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { sendTestEmail, testEmailRecipient, testEmailSubject, testEmailText } = await import('../lib/resend-test.ts');
const { outboundConfigured, outboundProblem, studioFromAddress } = await import('../lib/config.ts');
hooks.deregister();

const keys = ['RESEND_SEND_API_KEY', 'RESEND_API_KEY', 'STUDIO_FROM_ADDRESS', 'STUDIO_SUPABASE_URL', 'STUDIO_SUPABASE_SECRET_KEY'];

test('the sender test uses the verified default sender unless an override is saved', async (t) => {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.RESEND_SEND_API_KEY = 're_fixture_send_only';
  delete process.env.RESEND_API_KEY;
  delete process.env.STUDIO_FROM_ADDRESS;
  process.env.STUDIO_SUPABASE_URL = 'https://fixture.supabase.co';
  process.env.STUDIO_SUPABASE_SECRET_KEY = 'sb_secret_fixture';

  assert.equal(studioFromAddress(), 'Own. Studio Desk <desk@ownsupport.co.uk>');
  assert.equal(outboundProblem(), null);
  assert.equal(outboundConfigured(), true);

  const requests: { from: string; to: string[]; subject: string; logos: string[] }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    requests.push({ from: body.from as string, to: body.to as string[], subject: body.subject as string, logos: (body.attachments as { content_id: string }[]).map((item) => item.content_id) });
    return Response.json({ id: 'email_fixture' });
  });

  assert.equal(testEmailRecipient(' Desk@OwnSupport.co.uk '), 'desk@ownsupport.co.uk');
  assert.equal(testEmailRecipient('desk@localhost'), null);
  assert.equal(testEmailRecipient(null), null);
  assert.deepEqual(await sendTestEmail('desk@ownsupport.co.uk'), { id: 'email_fixture', to: 'desk@ownsupport.co.uk' });
  process.env.STUDIO_FROM_ADDRESS = 'Own. Quotes <quotes@example.com>';
  await sendTestEmail('desk@ownsupport.co.uk');

  assert.deepEqual(requests, [
    { from: 'Own. Studio Desk <desk@ownsupport.co.uk>', to: ['desk@ownsupport.co.uk'], subject: testEmailSubject, logos: ['own-light-logo', 'own-dark-logo'] },
    { from: 'Own. Quotes <quotes@example.com>', to: ['desk@ownsupport.co.uk'], subject: testEmailSubject, logos: ['own-light-logo', 'own-dark-logo'] }
  ]);
  assert.match(testEmailText(), /No client records were used/);
  await assert.rejects(sendTestEmail('not-an-address'), /Invalid test recipient/);

  process.env.RESEND_SEND_API_KEY = '';
  assert.match(outboundProblem() ?? '', /sending key/);
  assert.equal(outboundConfigured(), false);
  await assert.rejects(sendTestEmail('desk@ownsupport.co.uk'), /Resend bearer unavailable/);
});
