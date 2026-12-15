import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAccessDigest } from '../lib/access-digest.ts';

const now = new Date('2026-12-15T10:00:00Z');

test('access digest summarises members, passkeys, revocations and stale sign-ins', () => {
  const digest = buildAccessDigest({
    now,
    members: [
      { user_id: '10000000-0000-4000-8000-000000000001', role: 'owner', enabled: true, last_sign_in_at: '2026-12-14T09:00:00Z' },
      { user_id: '10000000-0000-4000-8000-000000000002', role: 'staff', enabled: true, last_sign_in_at: '2026-10-01T09:00:00Z' },
      { user_id: '10000000-0000-4000-8000-000000000003', role: 'staff', enabled: false, last_sign_in_at: null }
    ],
    events: [
      { user_id: '10000000-0000-4000-8000-000000000001', event: 'passkey_added', created_at: '2026-12-13T09:00:00Z' },
      { user_id: '10000000-0000-4000-8000-000000000001', event: 'passkey_removed', created_at: '2026-12-13T10:00:00Z' },
      { user_id: '10000000-0000-4000-8000-000000000001', event: 'session_revoked', created_at: '2026-12-14T09:00:00Z' },
      { user_id: '10000000-0000-4000-8000-000000000002', event: 'sign_in_failed', created_at: '2026-12-14T09:00:00Z' }
    ]
  });
  assert.equal(digest.empty, false);
  assert.match(digest.subject, /weekly access review/i);
  assert.match(digest.text, /2 enabled members/);
  assert.match(digest.text, /1 disabled/);
  assert.match(digest.text, /Passkeys added: 1\. Passkeys removed: 1/);
  assert.match(digest.text, /Failed sign-in attempts: 1/);
  assert.match(digest.text, /1 enabled member has not signed in for 30 days/);
  assert.match(digest.text, /\/integrations\/access/);
});

test('access digest is suppressed when nothing changed and no one is stale', () => {
  const quiet = buildAccessDigest({
    now,
    members: [{ user_id: '10000000-0000-4000-8000-000000000001', role: 'owner', enabled: true, last_sign_in_at: '2026-12-14T09:00:00Z' }],
    events: []
  });
  assert.equal(quiet.empty, true);
  assert.equal(quiet.text, '');
  const empty = buildAccessDigest({ now, members: [], events: [] });
  assert.equal(empty.empty, true);
});
