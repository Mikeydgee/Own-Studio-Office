import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { accessNotices, canDisableMember } from '../lib/owner-access.ts';

const owner = { user_id: '10000000-0000-4000-8000-000000000001', role: 'owner', enabled: true };
const staff = { user_id: '10000000-0000-4000-8000-000000000002', role: 'staff', enabled: true };

test('an owner can disable staff but never themselves or the last enabled owner', () => {
  assert.equal(canDisableMember(staff, owner.user_id, [owner, staff]).ok, true);
  assert.equal(canDisableMember(owner, owner.user_id, [owner, staff]).ok, false);
  assert.match(canDisableMember(owner, owner.user_id, [owner, staff]).reason, /your own account/);
  assert.equal(canDisableMember({ ...staff, enabled: false }, owner.user_id, [owner, staff]).ok, false);
  const secondOwner = { user_id: '10000000-0000-4000-8000-000000000003', role: 'owner', enabled: true };
  assert.equal(canDisableMember(secondOwner, owner.user_id, [owner, secondOwner, staff]).ok, true);
  assert.notEqual(accessNotices.refused, undefined);
});

test('owner access actions run the owner check before any service-role passkey delete', async () => {
  const source = await readFile(new URL('../app/access-actions.ts', import.meta.url), 'utf8');
  const action = source.slice(source.indexOf('export async function removeMemberPasskey'));
  const ownerCheck = action.indexOf('requireOwner()');
  const adminDelete = action.indexOf('deletePasskey');
  assert.ok(ownerCheck > -1 && adminDelete > ownerCheck, 'owner check comes before admin deletePasskey');
  const page = await readFile(new URL('../app/integrations/access/page.tsx', import.meta.url), 'utf8');
  assert.ok(page.indexOf('requireMember()') < page.indexOf('listPasskeys'), 'owner page check runs before listing passkeys');
});
