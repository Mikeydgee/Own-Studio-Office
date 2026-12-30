import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '71000000-0000-4000-8000-000000000001',
  staff: '71000000-0000-4000-8000-000000000002'
};
const session = (user: string) => user.replace(/^71000000/, '72000000');

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (id uuid primary key, email text);
    create table auth.sessions (
      id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
    );
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant select on auth.sessions to service_role;
    insert into auth.users(id, email) values
      ('${ids.owner}', 'owner@example.test'), ('${ids.staff}', 'staff@example.test');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  await db.query("insert into auth.sessions(id, user_id, aal) values ($1,$3,'aal2'), ($2,$4,'aal2')",
    [session(ids.owner), session(ids.staff), ids.owner, ids.staff]);
  await db.query("insert into studio_projects(title, project_type) values ('Session gate fixture','Residential')");
  return db;
}

async function assume(db: PGlite, sub: string, sessionId?: string | null) {
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub, aal: 'aal2', session_id: sessionId === undefined ? session(sub) : sessionId })
  ]);
}

test('SP-01: the shared staff gate and owner account RPCs require a live auth session', async () => {
  const db = await install();
  try {
    await assume(db, ids.owner);
    assert.equal((await db.query<{ active: boolean }>('select studio_auth_session_active() as active')).rows[0].active, true);
    assert.equal((await db.query<{ staff: boolean }>('select studio_private.project_staff() as staff')).rows[0].staff, true, 'nested read uses the shared gate');
    assert.equal((await db.query('select id from studio_projects')).rows.length, 1);
    assert.equal((await db.query('select * from studio_owner_account_list()')).rows.length, 2, 'owner RPC works with a live session');

    // Revoke the session (as park/remove or sign-out does) but keep the token.
    await db.exec('reset role');
    await db.query('delete from auth.sessions where user_id = $1', [ids.owner]);

    await assume(db, ids.owner);
    assert.equal((await db.query<{ active: boolean }>('select studio_auth_session_active() as active')).rows[0].active, false);
    assert.equal((await db.query<{ staff: boolean }>('select studio_private.project_staff() as staff')).rows[0].staff, false);
    assert.deepEqual((await db.query('select id from studio_projects')).rows, [], 'RLS reads are refused after session revocation');
    await assert.rejects(db.query("insert into studio_projects(title, project_type) values ('After revoke','Residential')"), /row-level security/i);
    await assert.rejects(db.query('select * from studio_owner_account_list()'), { code: '42501' });
    await assert.rejects(db.query('select * from studio_owner_security_events()'), { code: '42501' });
    await assert.rejects(db.query("select studio_owner_park_member($1,'test reason')", [ids.staff]), { code: '42501' });
    await assert.rejects(db.query('select * from studio_account_directory()'), { code: '42501' });

    // A missing session claim fails closed too.
    await assume(db, ids.owner, null);
    assert.equal((await db.query<{ staff: boolean }>('select studio_private.project_staff() as staff')).rows[0].staff, false);
    await assert.rejects(db.query('select * from studio_owner_account_list()'), { code: '42501' });

    // The staff member's live session still passes, and aal1 is still refused.
    await assume(db, ids.staff);
    assert.equal((await db.query('select * from studio_account_directory()')).rows.length, 2, 'staff directory works with a live session');
    await assert.rejects(db.query('select * from studio_owner_account_list()'), { code: '42501' });
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: ids.staff, aal: 'aal1', session_id: session(ids.staff) })
    ]);
    assert.equal((await db.query<{ staff: boolean }>('select studio_private.project_staff() as staff')).rows[0].staff, false, 'aal1 is still refused');
  } finally {
    await db.close();
  }
});

test('SP-01R: inline membership policies and approved documents/templates require a live session', async () => {
  const db = await install();
  try {
    await db.exec('reset role');
    await db.query("insert into studio_tasks(title, detail, lane, agent) values ('Gate task', 'Gate detail', 'Studio', 'michael')");
    await db.query("insert into studio_documents(title, kind, status) values ('Gate policy', 'policy', 'approved')");
    await db.query("insert into studio_email_templates(name, use_case, status) values ('Gate template', 'general', 'approved')");

    await assume(db, ids.staff);
    assert.equal((await db.query("select id from studio_tasks where title = 'Gate task'")).rows.length, 1, 'live session reads tasks');
    assert.equal((await db.query("select id from studio_documents where title = 'Gate policy'")).rows.length, 1, 'live session reads approved documents');
    assert.equal((await db.query("select id from studio_email_templates where name = 'Gate template'")).rows.length, 1, 'live session reads approved templates');
    assert.equal((await db.query('select user_id from studio_members')).rows.length, 1, 'member sees only their own row');

    // Revoke the staff session but keep the unexpired aal2 JWT claims.
    await db.exec('reset role');
    await db.query('delete from auth.sessions where user_id = $1', [ids.staff]);
    await assume(db, ids.staff);
    assert.deepEqual((await db.query('select id from studio_tasks')).rows, [], 'revoked session cannot read tasks');
    assert.deepEqual((await db.query('select id from studio_documents')).rows, [], 'revoked session cannot read approved documents');
    assert.deepEqual((await db.query('select id from studio_email_templates')).rows, [], 'revoked session cannot read approved templates');
    assert.deepEqual((await db.query('select user_id from studio_members')).rows, [], 'revoked session cannot read member rows');
  } finally {
    await db.close();
  }
});
