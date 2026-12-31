import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const {
  isMailboxTestMessage, mailboxTestHeader, mailboxTestHeaderValue, mailboxTestSubjectPrefix, sendMailboxTestEmail
} = await import('../lib/mailbox-test.ts');
const { outboundConfigured } = await import('../lib/config.ts');
hooks.deregister();

const keys = ['RESEND_SEND_API_KEY', 'RESEND_API_KEY', 'STUDIO_FROM_ADDRESS', 'STUDIO_SUPABASE_URL', 'STUDIO_SUPABASE_SECRET_KEY'];

function useSender(t: { after: (fn: () => void) => void }) {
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
}

test('a mailbox test message is recognised by its header or its subject', () => {
  assert.equal(isMailboxTestMessage('Anything', { [mailboxTestHeader.toLowerCase()]: mailboxTestHeaderValue }), true);
  assert.equal(isMailboxTestMessage('Anything', { [mailboxTestHeader.toLowerCase()]: ['MAILBOX'] }), true);
  assert.equal(isMailboxTestMessage(`${mailboxTestSubjectPrefix}Test enquiry`, {}), true);
  assert.equal(isMailboxTestMessage('  [desk TEST] test', {}), true);
  assert.equal(isMailboxTestMessage('A real customer enquiry', {}), false);
  assert.equal(isMailboxTestMessage(null, { 'x-studio-desk-test': 'other' }), false);
  assert.equal(isMailboxTestMessage(undefined, {}), false);
});

test('the mailbox test email carries the subject prefix and the test header', async (t) => {
  useSender(t);
  assert.equal(outboundConfigured(), true);
  const requests: { to: string[]; subject: string; headers: Record<string, string>; text: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: URL | string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { to: string[]; subject: string; headers: Record<string, string>; text: string };
    requests.push({ to: body.to, subject: body.subject, headers: body.headers, text: body.text });
    return Response.json({ id: 'email_fixture' });
  });

  const id = await sendMailboxTestEmail({
    id: 'enquiries', label: 'Own. Enquiries', address: 'enquiries@ownsupport.co.uk', purpose: 'enquiry',
    receive_agent: 'pam', send_agents: ['pam'], enabled: true
  });
  assert.equal(id, 'email_fixture');
  assert.deepEqual(requests[0].to, ['enquiries@ownsupport.co.uk']);
  assert.equal(requests[0].headers[mailboxTestHeader], mailboxTestHeaderValue);
  assert.match(requests[0].subject, /^\[Desk test\] /);
  assert.match(requests[0].text, /does not create a task or a lead/);
  assert.equal(isMailboxTestMessage(requests[0].subject, { [mailboxTestHeader.toLowerCase()]: requests[0].headers[mailboxTestHeader] }), true);
});
