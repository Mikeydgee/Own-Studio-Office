import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { handleMailApi, mailApiBearer, mailApiTokenMatches, type MailApiScope } from '../lib/mail-api.ts';
import {
  HANDOFF_FAILURE_WARNING, handoffWarningSections, queueWorkerHandoff
} from '../lib/handoff-delivery.ts';
import type { HandoffRequest } from '../lib/handoffs.ts';

const owner = '10000000-0000-4000-8000-000000000001';
const project = '20000000-0000-4000-8000-000000000001';
const session = '50000000-0000-4000-8000-000000000001';

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets(id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create table auth.sessions(
      id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
    );
    create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant select on auth.sessions to service_role;
    insert into auth.users(id) values ('${owner}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  await db.query("insert into studio_members(user_id, role) values ($1,'owner')", [owner]);
  await db.query("insert into studio_projects(id, title, project_type) values ($1,'Harbour View','Residential')", [project]);
  return db;
}

test('SEC-13: a live session passes the legacy gate and a revoked session token is refused', async () => {
  const db = await install();
  try {
    await db.query("insert into auth.sessions(id, user_id, aal) values ($1,$2,'aal2')", [session, owner]);
    const claims = (sessionId: string | null) => JSON.stringify({
      sub: owner, aal: 'aal2', ...(sessionId ? { session_id: sessionId } : {})
    });
    await db.query("select set_config('request.jwt.claims', $1, false)", [claims(session)]);
    await db.exec('set role authenticated');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_private.project_staff(true) as ok'
    )).rows[0].ok, true);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_projects'
    )).rows[0].count, 1);

    // Revoke the session. The unexpired token now fails both the helper and
    // the legacy table policy.
    await db.exec('reset role');
    await db.query('delete from auth.sessions where id=$1', [session]);
    await db.exec('set role authenticated');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_private.project_staff(true) as ok'
    )).rows[0].ok, false);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_projects'
    )).rows[0].count, 0);

    // A token with no session claim is refused too.
    await db.query("select set_config('request.jwt.claims', $1, false)", [claims(null)]);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_private.project_staff(true) as ok'
    )).rows[0].ok, false);

    // Restoring a live session allows the normal MFA journey again.
    await db.exec('reset role');
    await db.query("insert into auth.sessions(id, user_id, aal) values ($1,$2,'aal2')", [session, owner]);
    await db.query("select set_config('request.jwt.claims', $1, false)", [claims(session)]);
    await db.exec('set role authenticated');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_private.project_staff(true) as ok'
    )).rows[0].ok, true);
  } finally {
    await db.close();
  }
});

interface FakeToken {
  token_id: string;
  token_name: string;
  scopes: string[];
  token: string;
  revoked?: boolean;
}

function fakeMailDb(tokens: FakeToken[]) {
  const now = 1_800_000_000_000;
  const activity: Array<{ bucket: string; token: string | null; route: string; status: number; at: number }> = [];
  const db = {
    rpc(name: string, args: Record<string, unknown> = {}) {
      if (name === 'studio_api_token_resolve') {
        const hash = createHash('sha256').update(String(args.p_token)).digest('hex');
        const row = tokens.find((item) => item.token === args.p_token
          && createHash('sha256').update(item.token).digest('hex') === hash && !item.revoked);
        return Promise.resolve({
          data: row ? [{ token_id: row.token_id, token_name: row.token_name, scopes: row.scopes }] : [],
          error: null
        });
      }
      if (name === 'studio_api_rate_state') {
        const bucket = String(args.p_bucket);
        const limit = Number(args.p_limit);
        const rows = activity.filter((row) => row.bucket === bucket && row.at > now - 60_000);
        return Promise.resolve({
          data: [{
            allowed: rows.length < limit,
            remaining: Math.max(0, limit - rows.length),
            reset_at: new Date(now + 30_000).toISOString()
          }],
          error: null
        });
      }
      if (name === 'studio_api_record_request') {
        activity.push({
          bucket: String(args.p_bucket), token: (args.p_token as string | null) ?? null,
          route: String(args.p_route), status: Number(args.p_status), at: now
        });
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `unknown rpc ${name}` } });
    }
  };
  return { db, activity, now };
}

const request = (token?: string) => new Request('https://desk.example/api/v1/mail/queue', {
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` }
});
const okHandler = async () => Response.json({ data: [] });

test('BQ-24: mail token parsing is strict and compares the full value', () => {
  assert.equal(mailApiBearer(request('abc')), 'abc');
  assert.equal(mailApiBearer(request()), null);
  assert.equal(mailApiTokenMatches('abc', 'abc'), true);
  assert.equal(mailApiTokenMatches('abc', 'abd'), false);
  assert.equal(mailApiTokenMatches('abc', 'abcd'), false);
});

test('BQ-24: owner-issued tokens enforce scope, record activity and rotate by revoking', async () => {
  const token = 'studio_' + 'a'.repeat(64);
  const fake = fakeMailDb([{
    token_id: '60000000-0000-4000-8000-000000000001', token_name: 'Queue monitor',
    scopes: ['mail:read'], token
  }]);
  let called = 0;
  const handler = async () => { called += 1; return Response.json({ data: [] }); };

  // A token without the retry scope cannot call retry.
  const refused = await handleMailApi(request(token), 'mail:retry', handler, {
    db: fake.db, now: () => fake.now
  });
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error.code, 'insufficient_scope');
  assert.equal(refused.headers.get('x-studio-required-scope'), 'mail:retry');
  assert.equal(called, 0);
  assert.ok(refused.headers.get('x-ratelimit-limit'));
  assert.ok(refused.headers.get('x-ip-ratelimit-limit'));

  const allowed = await handleMailApi(request(token), 'mail:read', handler, {
    db: fake.db, now: () => fake.now
  });
  assert.equal(allowed.status, 200);
  assert.equal(called, 1);
  const recorded = fake.activity.filter((row) => row.route === '/api/v1/mail/queue');
  assert.ok(recorded.some((row) => row.token === '60000000-0000-4000-8000-000000000001' && row.status === 200));
  assert.equal(JSON.stringify(fake.activity).includes(token), false, 'no raw token in activity');

  // Rotation: the old token stops working once revoked.
  const revoked = {
    token_id: '60000000-0000-4000-8000-000000000001', token_name: 'Queue monitor',
    scopes: ['mail:read'], token, revoked: true
  };
  const rotated = fakeMailDb([revoked]);
  const afterRotate = await handleMailApi(request(token), 'mail:read', handler, {
    db: rotated.db, now: () => rotated.now
  });
  assert.equal(afterRotate.status, 401);
  assert.equal((await afterRotate.json()).error.code, 'invalid_token');
  assert.equal(called, 1);
});

test('BQ-24: missing and invalid tokens return neutral 401 responses and rate limits return 429 headers', async () => {
  const token = 'studio_' + 'b'.repeat(64);
  const fake = fakeMailDb([{
    token_id: '60000000-0000-4000-8000-000000000002', token_name: 'Queue monitor',
    scopes: ['mail:read'], token
  }]);
  const missing = await handleMailApi(request(), 'mail:read', okHandler, {
    db: fake.db, now: () => fake.now
  });
  assert.equal(missing.status, 401);
  assert.deepEqual(await missing.json(), {
    error: { code: 'missing_token', message: 'Send a valid bearer token in the Authorization header.' }
  });
  assert.equal(missing.headers.get('www-authenticate'), 'Bearer');
  assert.equal(missing.headers.get('cache-control'), 'no-store');

  const invalid = await handleMailApi(request('studio_' + 'f'.repeat(64)), 'mail:read', okHandler, {
    db: fake.db, now: () => fake.now
  });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers.get('www-authenticate'), 'Bearer');
  const invalidBody = await invalid.json();
  assert.equal(invalidBody.error.code, 'invalid_token');
  assert.equal(JSON.stringify(invalidBody).includes('migration'), false);

  // Token window: two requests are allowed, the third is rate limited.
  const limited = fakeMailDb([{
    token_id: '60000000-0000-4000-8000-000000000002', token_name: 'Queue monitor',
    scopes: ['mail:read'], token
  }]);
  const first = await handleMailApi(request(token), 'mail:read', okHandler, {
    db: limited.db, tokenLimit: 2, ipLimit: 50, now: () => limited.now
  });
  const second = await handleMailApi(request(token), 'mail:read', okHandler, {
    db: limited.db, tokenLimit: 2, ipLimit: 50, now: () => limited.now
  });
  const third = await handleMailApi(request(token), 'mail:read', okHandler, {
    db: limited.db, tokenLimit: 2, ipLimit: 50, now: () => limited.now
  });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 429);
  assert.equal((await third.json()).error.code, 'rate_limited');
  assert.equal(third.headers.get('x-ratelimit-limit'), '2');
  assert.equal(third.headers.get('x-ratelimit-remaining'), '0');
  assert.ok(third.headers.get('x-ratelimit-reset'));
  assert.ok(third.headers.get('retry-after'));
  assert.ok(third.headers.get('x-ip-ratelimit-limit'));

  // Address window: failed token attempts from one address are rate limited.
  const burst = fakeMailDb([]);
  const one = await handleMailApi(request(), 'mail:read', okHandler, {
    db: burst.db, tokenLimit: 50, ipLimit: 1, now: () => burst.now
  });
  const two = await handleMailApi(request(), 'mail:read', okHandler, {
    db: burst.db, tokenLimit: 50, ipLimit: 1, now: () => burst.now
  });
  assert.equal(one.status, 401);
  assert.equal(two.status, 429);
  assert.equal(two.headers.get('x-ip-ratelimit-remaining'), '0');
  assert.equal(two.headers.get('x-ratelimit-remaining'), '0');
});

test('BQ-24: the legacy environment token keeps working with the same limits and scopes', async () => {
  const fake = fakeMailDb([]);
  let seen: { legacy: boolean; tokenId: string | null } | null = null;
  const handler: (context: { legacy: boolean; tokenId: string | null }) => Promise<Response> =
    async (context) => { seen = { legacy: context.legacy, tokenId: context.tokenId }; return Response.json({ data: [] }); };
  const response = await handleMailApi(request('legacy-secret'), 'mail:retry', handler, {
    db: fake.db, envToken: 'legacy-secret', now: () => fake.now
  });
  assert.equal(response.status, 200);
  assert.deepEqual(seen, { legacy: true, tokenId: null });
  const row = fake.activity.find((item) => item.route === '/api/v1/mail/queue');
  assert.ok(row?.bucket.startsWith('mail-env:'));
  assert.equal(JSON.stringify(fake.activity).includes('legacy-secret'), false);

  // A wrong value is not treated as the legacy token.
  const wrong = await handleMailApi(request('wrong-secret'), 'mail:read', okHandler, {
    db: fake.db, envToken: 'legacy-secret', now: () => fake.now
  });
  assert.equal(wrong.status, 401);
});

test('BQ-24: a failed rate check returns a neutral 503 and calls no handler', async () => {
  let called = 0;
  const db = { rpc: async () => ({ data: null, error: { message: 'offline' } }) };
  const response = await handleMailApi(request('studio_' + 'c'.repeat(64)), 'mail:read',
    async () => { called += 1; return Response.json({}); }, { db, envToken: null });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'database_error');
  assert.equal(called, 0);
});

test('BQ-23: a failed handoff is retried, returns one task id and never duplicates', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let failures = 1;
  const handoff: HandoffRequest = { to: 'pam', subject: 'Review the brief', message: 'Please review.', data: {}, reason: null };
  const first = await queueWorkerHandoff({
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (failures > 0) { failures -= 1; return { data: null, error: { message: 'temporary' } }; }
      return { data: 'task-2', error: null };
    },
    openTask: async () => null
  }, { source: 'task-1', claim: 'claim-1', handoff });
  assert.deepEqual(first, { taskId: 'task-2', error: null, attempts: 2 });
  assert.equal(calls.length, 2);

  // A lost response after the database committed resolves through the open task check.
  let lookup = 0;
  const lost = await queueWorkerHandoff({
    rpc: async () => ({ data: null, error: { message: 'connection reset' } }),
    openTask: async () => { lookup += 1; return 'task-existing'; }
  }, { source: 'task-1', claim: 'claim-1', handoff });
  assert.equal(lost.error, null);
  assert.equal(lost.taskId, 'task-existing');
  assert.equal(lookup >= 1, true);

  // A persistent failure returns the error after the bounded attempts.
  let attempts = 0;
  const failed = await queueWorkerHandoff({
    rpc: async () => ({ data: null, error: { message: 'still down' } }),
    openTask: async () => null,
    attempts: 2
  }, { source: 'task-1', claim: 'claim-1', handoff });
  assert.equal(failed.taskId, null);
  assert.ok(failed.error);
  assert.equal(failed.attempts, 2);

  // The warning survives in the draft blockers without duplicates.
  const sections = { missing: ['brief'], draft: 'text' };
  const warned = handoffWarningSections(sections);
  assert.equal(warned?.missing.includes(HANDOFF_FAILURE_WARNING), true);
  const again = handoffWarningSections(warned);
  assert.equal(again?.missing.filter((item) => item === HANDOFF_FAILURE_WARNING).length, 1);
  assert.equal(handoffWarningSections(null), null);
});
