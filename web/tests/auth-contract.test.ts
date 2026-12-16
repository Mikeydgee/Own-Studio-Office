import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatContractTable, isIsolatedStaging, parseContractResults, decodeFixtureSession, SESSION_FIELDS } from '../scripts/check-auth-contract.mjs';

test('contract parser fails on any failed check and allows skips', () => {
  const good = parseContractResults([
    { name: 'sign-in', status: 'pass', detail: 'ok' },
    { name: 'passkeys', status: 'skip', detail: 'disabled' }
  ]);
  assert.equal(good.ok, true);
  assert.equal(good.skipped.length, 1);
  assert.match(formatContractTable(good), /passed \(1 skipped\)/);

  const bad = parseContractResults([
    { name: 'sign-in', status: 'pass' },
    { name: 'revoke', status: 'fail', detail: 'drift' },
    { name: 'unknown', status: 'weird' }
  ]);
  assert.equal(bad.ok, false);
  assert.equal(bad.failures.length, 2);
  assert.match(formatContractTable(bad), /2 failure/);
  assert.ok(SESSION_FIELDS.includes('session_id') && SESSION_FIELDS.includes('is_current'));
});


test('isolated contract target needs matching staging and a separate known live project', () => {
  const stage = 'abcdefghijklmnopqrst';
  const live = 'zyxwvutsrqponmlkjihg';
  const url = `https://${stage}.supabase.co`;
  assert.equal(isIsolatedStaging(url, stage, live), true);
  for (const [target, staging, prod] of [
    [url, stage, stage], [url, stage, ''], [url, live, stage],
    [url + '.example.net', stage, live], [url + '/unsafe', stage, live],
    ['http://' + stage + '.supabase.co', stage, live], ['https://own-studio-desk.vercel.app', stage, live]
  ]) assert.equal(isIsolatedStaging(target, staging, prod), false);
});

test('an interrupted or incomplete contract cannot be reported as green', () => {
  const list = [{ name: 'list', status: 'pass' }];
  assert.equal(parseContractResults(list, ['list', 'revoked']).ok, false);
  assert.equal(parseContractResults([], []).ok, false);
  assert.equal(parseContractResults(list, ['list']).ok, true);
});

test('fixture assertions use the actual JWT session identifier, never some other session', () => {
  const payload = { sub: '9e5481c6-38a9-4363-982c-3c9044abeb7c', session_id: '0be00e06-7a54-4d9a-876f-ccb2cab2ffcb', aal: 'aal2' };
  const token = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
  assert.deepEqual(decodeFixtureSession(token), { user: payload.sub, session: payload.session_id, aal: 'aal2' });
  assert.equal(decodeFixtureSession('invalid'), null);
});
