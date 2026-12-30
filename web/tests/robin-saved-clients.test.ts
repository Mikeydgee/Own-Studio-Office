import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('owner-private Clients register opens exact stable records without an email URL', async () => {
  const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
  const index = await read('../app/customers/page.tsx');
  assert.match(index, /SavedClients/);
  const register = await read('../app/customers/saved-clients.tsx');
  assert.match(register, /Saved clients/);
  assert.match(register, /customers\/client\/\$\{client\.id\}/);
  assert.doesNotMatch(register, /mailto:|email=/);
  const profile = await read('../app/customers/client/[id]/page.tsx');
  assert.match(profile, /if \(!owner\) notFound\(\)/);
  assert.match(profile, /intake_client_id/);
  assert.match(profile, /studio_auth_session_active/);
});
