import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatContractTable, isProductionUrl, parseContractResults, SESSION_FIELDS } from '../scripts/check-auth-contract.mjs';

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

test('contract guard refuses the production Desk host unless explicitly allowed', () => {
  assert.equal(isProductionUrl('https://own-studio-desk.vercel.app', ''), true);
  assert.equal(isProductionUrl('https://stage-desk.example.com', 'https://own-studio-desk.vercel.app'), false);
  assert.equal(isProductionUrl('https://stage-desk.example.com', 'https://stage-desk.example.com'), true);
  assert.equal(isProductionUrl('not a url'), true);
});
