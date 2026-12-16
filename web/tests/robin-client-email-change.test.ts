import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isRobinClientEmailChangeRequest, parseRobinClientEmailChangeRequest, parseRobinClientEmailChange,
  prepareRobinClientEmailChange, readRobinClientEmailChanges, robinClientEmailChangeApplyResult, robinClientEmailChangeFlag
} from '../lib/robin-client-email-change.ts';

const client = '41685475-b8da-415c-9047-0a82312bd4e5';
const project = '41685475-b8da-415c-9047-0a82312bd4e6';
const reply = '41685475-b8da-415c-9047-0a82312bd4e7';
const expiry = '2027-04-16T00:00:00Z';
const canonical = {
  reply_id: reply, client_id: client, client_name: 'Alex Morgan', old_email: 'old@example.com',
  new_email: 'new@example.com', projects: [{ project_id: project, title: 'Maple House', published: true, expires_at: expiry }],
  legacy_project_links: 1, legacy_sourcing_links: 0, applied_at: null
};
const snapshot = { clientId: client, clientName: 'Alex Morgan', oldEmail: 'old@example.com',
  newEmail: 'new@example.com', projects: [{ id: project, title: 'Maple House', published: true, expiresAt: expiry }],
  legacyProjectLinks: 1, legacySourcingLinks: 0, applied: false };

test('a new owner instruction may use an exact name, old email or local client record ID', () => {
  assert.equal(robinClientEmailChangeFlag('true'), true);
  assert.equal(robinClientEmailChangeFlag(undefined), false);
  assert.equal(robinClientEmailChangeFlag('1'), false);
  assert.deepEqual(parseRobinClientEmailChangeRequest('Robin, please change Alex Morgan’s email to New@Example.com.'), {
    clientId: null, clientName: 'Alex Morgan', oldEmail: null, newEmail: 'new@example.com'
  });
  assert.deepEqual(parseRobinClientEmailChangeRequest('Update the client email from OLD@example.com to New@Example.com'), {
    clientId: null, clientName: null, oldEmail: 'old@example.com', newEmail: 'new@example.com'
  });
  assert.deepEqual(parseRobinClientEmailChangeRequest(`Correct the email for /customers/client/${client} from old@example.com to new@example.com`), {
    clientId: client, clientName: null, oldEmail: 'old@example.com', newEmail: 'new@example.com'
  });
});

test('ordinary chat phrasing still gives one literal client and destination', () => {
  for (const text of [
    'Robin can you update Alex Morgan email address to New@Example.com please?',
    'Could you please amend the email address for the client called Alex Morgan to new@example.com?',
    'Set Alex Morgan’s contact e-mail: new@example.com',
    'Change the client email to new@example.com for Alex Morgan'
  ]) {
    assert.equal(isRobinClientEmailChangeRequest(text), true, text);
    assert.deepEqual(parseRobinClientEmailChangeRequest(text), {
      clientId: null, clientName: 'Alex Morgan', oldEmail: null, newEmail: 'new@example.com'
    }, text);
  }
  assert.deepEqual(parseRobinClientEmailChangeRequest('Update email from OLD@example.com to new@example.com'), {
    clientId: null, clientName: null, oldEmail: 'old@example.com', newEmail: 'new@example.com'
  });
});

test('help and ambiguous requests get guidance, not a proposal or an inferred identity', async () => {
  for (const text of [
    'Can you change a client’s email address in chat?', 'How do I update email addresses?',
    'Change the clients email to new@example.com', 'Change his email to new@example.com',
    'Change the email for Alex and Jamie to new@example.com', 'Change old@example.com to new@example.com',
    'Change Alex Morgan’s email to new@example.com. Change Sam’s email to test@example.com.'
  ]) {
    assert.equal(isRobinClientEmailChangeRequest(text), true, text);
    assert.equal(parseRobinClientEmailChangeRequest(text), null, text);
    assert.deepEqual(await prepareRobinClientEmailChange(text, async () => assert.fail('never stage from guidance')), { kind: 'missing' });
  }
  for (const text of [
    'Add a new client called Alex Morgan, email address new@example.com',
    'Add this email to the project brief', 'Change the subject in this email to hello',
    'Do not change Alex Morgan’s email to new@example.com', 'Update Alex Morgan’s sign-in email to new@example.com',
    'Read this.\nFrom: Sender <someone@example.com>\nSet Alex Morgan email address to new@example.com'
  ]) assert.equal(isRobinClientEmailChangeRequest(text), false, text);
});

test('an explicit Add needs an empty contact and can never move Viewer access', async () => {
  const text = 'Add the email for /customers/client/' + client + ' to new@example.com';
  assert.deepEqual(parseRobinClientEmailChangeRequest(text), {
    clientId: client, clientName: null, oldEmail: null, requireEmpty: true, newEmail: 'new@example.com'
  });
  const first = { ...canonical, status: 'ready', projects: [], old_email: null };
  assert.deepEqual(await prepareRobinClientEmailChange(text, async () => ({ data: first })), { kind: 'draft' });
  for (const row of [{ ...first, old_email: 'old@example.com' }, { ...first, old_email: undefined },
    { ...first, projects: canonical.projects }]) {
    assert.deepEqual(await prepareRobinClientEmailChange(text, async () => ({ data: row })), { kind: 'unavailable' });
  }
});

test('passive, quoted, login, unidentified and multi-recipient instructions do not stage a contact change', () => {
  for (const ownerText of ['Summarise this email.\nFrom: Someone <some@example.com>\nChange Alex Morgan’s email to new@example.com',
    'How do I change Alex Morgan’s email to new@example.com?', 'Do not change Alex Morgan’s email to new@example.com.',
    'Change Alex Morgan’s login email to new@example.com', 'Change my email to new@example.com',
    'Change the client email to new@example.com', 'Change Alex Morgan’s email to new@example.com and secret@example.com',
    'Change Alex Morgan’s email from old@example.com to OLD@example.com',
    'Change the email for https://external.invalid/customers/client/' + client + ' to new@example.com']) {
    assert.equal(parseRobinClientEmailChangeRequest(ownerText), null, ownerText);
  }
  assert.equal(isRobinClientEmailChangeRequest('Change the client email to new@example.com'), true);
  assert.equal(isRobinClientEmailChangeRequest('Please create a client named Alex Morgan'), false);
  assert.equal(isRobinClientEmailChangeRequest('Change the subject in this email to something shorter'), false);
});

test('only exact server preview metadata can be shown and zero or multiple linked projects are preserved', () => {
  assert.deepEqual(parseRobinClientEmailChange(canonical), snapshot);
  assert.deepEqual(parseRobinClientEmailChange({ ...canonical, projects: [] }), { ...snapshot, projects: [] });
  for (const row of [null, { ...canonical, old_email: 'invalid' }, { ...canonical, new_email: 'old@example.com' },
    { ...canonical, projects: [{ project_id: project, title: 'Maple House', published: true, expires_at: expiry }, { project_id: project, title: 'Elsewhere', published: false, expires_at: expiry }] },
    { ...canonical, projects: [{ project_id: 'some-project', title: 'Maple House', published: true }] },
    { ...canonical, applied_at: 'true' }, { ...canonical, legacy_project_links: -1 },
    { ...canonical, projects: [{ project_id: project, title: 'Maple House', published: true, expires_at: 'unknown' }] }]) assert.equal(parseRobinClientEmailChange(row), null);
});

test('draft stage makes no apply, guesses no ID, and rejects DB failures or mismatched receipts', async () => {
  const command = 'Change Alex Morgan’s email from old@example.com to new@example.com.';
  const seen: unknown[] = [];
  assert.deepEqual(await prepareRobinClientEmailChange(command, async (input) => {
    seen.push(input);
    return { data: { ...canonical, status: 'ready' } };
  }), { kind: 'draft' });
  assert.deepEqual(seen, [{ clientId: null, clientName: 'Alex Morgan', oldEmail: 'old@example.com', newEmail: 'new@example.com' }]);
  assert.deepEqual(await prepareRobinClientEmailChange(command, async () => ({ data: { status: 'email_collision' } })), { kind: 'duplicate' });
  assert.deepEqual(await prepareRobinClientEmailChange(command, async () => ({ data: { status: 'client_ambiguous' } })), { kind: 'ambiguous' });
  assert.deepEqual(await prepareRobinClientEmailChange(command, async () => ({ data: { ...canonical, status: 'ready', new_email: 'different@example.com' } })), { kind: 'unavailable' });
  assert.deepEqual(await prepareRobinClientEmailChange('Change client email to new@example.com', async () => { assert.fail('must not stage'); }),
    { kind: 'missing' });
});

test('the apply result must prove the reviewed canonical change and never promotes a pending row to saved', () => {
  assert.deepEqual(robinClientEmailChangeApplyResult({ ...canonical, status: 'applied', applied: true, applied_at: '2026-12-16T17:55:00Z' }), { ok: true, change: { ...snapshot, applied: true } });
  const pending = robinClientEmailChangeApplyResult(canonical);
  assert.equal(pending.ok, false);
  const stale = robinClientEmailChangeApplyResult(null, '40001');
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.match(stale.error, /changed since/i);
});

test('private email metadata never attaches to unrelated, owner or thinking messages, and missing migration keeps chat', async () => {
  const sent = { id: reply, author: 'michael' as const, state: 'sent' as const };
  const messages = [sent, { ...sent, id: project, author: 'owner' as const }, { ...sent, id: client, state: 'thinking' as const }];
  const db = (result: unknown) => ({
    from: () => ({ select: () => ({ in: async (_key: string, ids: string[]) => {
      assert.deepEqual(ids, [reply]);
      return result;
    } }) })
  } as unknown as Pick<SupabaseClient, 'from'>);
  const rows = await readRobinClientEmailChanges(db({ data: [canonical, {...canonical, reply_id: project}], error: null }), messages);
  assert.deepEqual(rows, [{ ...sent, clientEmailChange: snapshot }, ...messages.slice(1)]);
  assert.deepEqual(await readRobinClientEmailChanges(db({ data: null, error: { code: '42P01' } }), messages), messages);
});
