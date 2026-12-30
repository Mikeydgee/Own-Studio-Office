import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000011',
  staff: '10000000-0000-4000-8000-000000000012',
  client: '10000000-0000-4000-8000-000000000013'
};
const projectId = '20000000-0000-4000-8000-000000000001';
const hashes = {
  staff: 'a'.repeat(40),
  client: 'b'.repeat(40)
};

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (
      id uuid primary key, email text, last_sign_in_at timestamptz, email_confirmed_at timestamptz
    );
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
    insert into auth.users (id, email, last_sign_in_at, email_confirmed_at) values
      ('${ids.owner}', 'owner@example.com', '2026-12-29T09:00:00Z', now()),
      ('${ids.staff}', 'staff@example.com', '2026-12-28T10:30:00Z', now()),
      ('${ids.client}', 'client@example.com', null, now());
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  return db;
}

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string, sessionId?: string) {
  if (role === 'authenticated' && sub && !sessionId) sessionId = (await ensureTestSession(db, sub)) ?? undefined;
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal, session_id: sessionId })]);
}

/** Setup and checks on tables without a service_role grant use the migration owner. */
async function superuser(db: PGlite) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims', '{}', false)");
}

test('account directory is staff-safe and owner RPCs refuse staff, anon and single-factor sessions', async () => {
  const db = await install();
  try {
    const ownerSession = '60000000-0000-4000-8000-000000000001';
    const staffSession = '60000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);

    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_account_directory()'), /not authorized|permission denied/);

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    const directory = await db.query<{ user_id: string; email: string; role: string; enabled: boolean }>(
      'select user_id, email, role, enabled from studio_account_directory() order by user_id'
    );
    assert.deepEqual(directory.rows, [
      { user_id: ids.owner, email: 'owner@example.com', role: 'owner', enabled: true },
      { user_id: ids.staff, email: 'staff@example.com', role: 'staff', enabled: true }
    ]);
    for (const call of [
      'select * from studio_owner_account_list()',
      "select * from studio_owner_security_events(10)",
      'select * from studio_owner_access_failures(14)',
      'select * from studio_owner_client_access()',
      'select * from studio_owner_client_projects()',
      `select studio_owner_park_member('${ids.owner}', 'not allowed')`,
      `select studio_owner_unpark_member('${ids.owner}')`,
      `select studio_owner_remove_member('${ids.owner}')`,
      `select studio_owner_queue_account_email('${ids.owner}', 'access', 'Hi', 'Body', '${'30000000-0000-4000-8000-000000000001'}')`
    ]) {
      await assert.rejects(db.query(call), /not authorized/, call);
    }

    await assume(db, 'authenticated', ids.owner, 'aal1', ownerSession);
    await assert.rejects(db.query('select * from studio_owner_account_list()'), /not authorized/);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const listed = await db.query<{
      user_id: string; email: string; role: string; enabled: boolean;
      parked_at: string | null; last_sign_in_at: string | null; session_count: number; project_count: number;
    }>('select user_id, email, role, enabled, parked_at, last_sign_in_at, session_count, project_count from studio_owner_account_list() order by user_id');
    assert.deepEqual(listed.rows.map((row) => ({
      user_id: row.user_id, email: row.email, role: row.role, enabled: row.enabled,
      parked: row.parked_at !== null, hasSignIn: row.last_sign_in_at !== null,
      session_count: row.session_count, project_count: row.project_count
    })), [
      { user_id: ids.owner, email: 'owner@example.com', role: 'owner', enabled: true, parked: false, hasSignIn: true, session_count: 1, project_count: 0 },
      { user_id: ids.staff, email: 'staff@example.com', role: 'staff', enabled: true, parked: false, hasSignIn: true, session_count: 1, project_count: 0 }
    ]);
  } finally {
    await db.close();
  }
});

test('an owner parks and restores an account, ends its sessions and cannot park themselves', async () => {
  const db = await install();
  try {
    const ownerSession = '61000000-0000-4000-8000-000000000001';
    const staffSession = '61000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);

    assert.equal((await db.query<{ ok: boolean }>("select studio_owner_park_member($1, 'no') as ok", [ids.staff])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>("select studio_owner_park_member($1, 'x') as ok", [ids.staff])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>("select studio_owner_park_member($1, 'Leaving the studio') as ok", [ids.owner])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>("select studio_owner_park_member($1, 'Left the studio') as ok", [ids.staff])).rows[0].ok, true);

    await assume(db, 'service_role');
    const parked = await db.query<{ enabled: boolean; parked_at: string | null; park_reason: string | null }>(
      'select enabled, parked_at, park_reason from studio_members where user_id = $1', [ids.staff]
    );
    assert.equal(parked.rows[0].enabled, false);
    assert.ok(parked.rows[0].parked_at);
    assert.equal(parked.rows[0].park_reason, 'Left the studio');
    assert.deepEqual((await db.query('select id from auth.sessions where user_id = $1', [ids.staff])).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const listed = await db.query<{ user_id: string; enabled: boolean; park_reason: string | null }>(
      'select user_id, enabled, park_reason from studio_owner_account_list() order by user_id'
    );
    assert.equal(listed.rows.find((row) => row.user_id === ids.staff)?.park_reason, 'Left the studio');
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_unpark_member($1) as ok', [ids.staff])).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_unpark_member($1) as ok', [ids.staff])).rows[0].ok, false);
    await assume(db, 'service_role');
    const restored = await db.query<{ enabled: boolean; parked_at: string | null; park_reason: string | null }>(
      'select enabled, parked_at, park_reason from studio_members where user_id = $1', [ids.staff]
    );
    assert.deepEqual(restored.rows[0], { enabled: true, parked_at: null, park_reason: null });
  } finally {
    await db.close();
  }
});

test('deleting access removes client grants, sessions and membership but refuses self and missing accounts', async () => {
  const db = await install();
  try {
    const ownerSession = '62000000-0000-4000-8000-000000000001';
    const staffSession = '62000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);
    await superuser(db);
    await db.query("insert into studio_projects(id,title,project_type) values ($1,'Maple House','Residential')", [projectId]);
    await db.query(`insert into studio_client_memberships(project_id,user_id,email,display_name,expires_at)
      values ($1,$2,'staff@example.com','Sam Staff', now() + interval '30 days')`, [projectId, ids.staff]);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_remove_member($1) as ok', [ids.owner])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_remove_member($1) as ok', ['10000000-0000-4000-8000-000000000099'])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_remove_member($1) as ok', [ids.staff])).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_remove_member($1) as ok', [ids.staff])).rows[0].ok, false);

    await superuser(db);
    assert.deepEqual((await db.query('select * from studio_members where user_id = $1', [ids.staff])).rows, []);
    assert.deepEqual((await db.query('select * from studio_client_memberships where user_id = $1', [ids.staff])).rows, []);
    assert.deepEqual((await db.query('select * from auth.sessions where user_id = $1', [ids.staff])).rows, []);
    assert.equal((await db.query('select user_id from studio_members where user_id = $1', [ids.owner])).rows.length, 1);
  } finally {
    await db.close();
  }
});

test('account emails queue once through the approved outbox and never send directly', async () => {
  const db = await install();
  try {
    const ownerSession = '63000000-0000-4000-8000-000000000001';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$2,'aal2')", [ownerSession, ids.owner]);
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const request = '30000000-0000-4000-8000-000000000001';

    const queued = await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1, 'access', 'Your Studio Desk sign-in details', 'Sign in with your email code.', $2) as id",
      [ids.staff, request]
    );
    assert.ok(queued.rows[0].id);
    const duplicate = await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1, 'access', 'Your Studio Desk sign-in details', 'Sign in with your email code.', $2) as id",
      [ids.staff, request]
    );
    assert.equal(duplicate.rows[0].id, null);

    assert.equal((await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1, 'access', 'Bad\u0007subject', 'Body', '30000000-0000-4000-8000-000000000002') as id",
      [ids.staff]
    )).rows[0].id, null);
    assert.equal((await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1, 'access', 'Subject', '   ', '30000000-0000-4000-8000-000000000003') as id",
      [ids.staff]
    )).rows[0].id, null);
    assert.equal((await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email('10000000-0000-4000-8000-000000000099', 'urgent', 'Subject', 'Body', '30000000-0000-4000-8000-000000000004') as id"
    )).rows[0].id, null);

    const urgent = await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1, 'urgent', 'Urgent: Studio Desk account alert', 'Please review your sessions now.', '30000000-0000-4000-8000-000000000005') as id",
      [ids.client]
    );
    assert.ok(urgent.rows[0].id);

    await assume(db, 'service_role');
    const tasks = await db.query<{ id: string; title: string; detail: string; status: string; agent: string; source_email: string; source_event: string }>(
      'select id, title, detail, status, agent, source_email, source_event from studio_tasks order by source_event'
    );
    assert.equal(tasks.rows.length, 2);
    assert.equal(tasks.rows[0].status, 'review');
    assert.equal(tasks.rows[0].agent, 'pam');
    assert.equal(tasks.rows[0].source_email, 'staff@example.com');
    assert.equal(tasks.rows[0].title, 'Account access email — staff@example.com');
    assert.equal(tasks.rows[0].source_event, `account-mail:${request}`);
    assert.equal(tasks.rows[1].title, 'Urgent account alert — client@example.com');
    assert.equal(tasks.rows[1].source_email, 'client@example.com');

    const outbox = await db.query<{ recipient: string; subject: string; body: string; approved_by: string; status: string; task_id: string }>(
      'select recipient, subject, body, approved_by, status, task_id from studio_outbox order by recipient'
    );
    assert.equal(outbox.rows.length, 2);
    const staffMail = outbox.rows.find((row) => row.recipient === 'staff@example.com')!;
    assert.equal(staffMail.subject, 'Your Studio Desk sign-in details');
    assert.equal(staffMail.body, 'Sign in with your email code.');
    assert.equal(staffMail.approved_by, ids.owner);
    assert.equal(staffMail.status, 'queued');
    const clientMail = outbox.rows.find((row) => row.recipient === 'client@example.com')!;
    assert.equal(clientMail.subject, 'Urgent: Studio Desk account alert');
    assert.ok(tasks.rows.some((task) => task.id === clientMail.task_id));
  } finally {
    await db.close();
  }
});

test('failed access attempts are service-only, validated and summarised only for the owner', async () => {
  const db = await install();
  try {
    const ownerSession = '64000000-0000-4000-8000-000000000001';
    const staffSession = '64000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);

    const rls = await db.query<{ rowsecurity: boolean }>("select rowsecurity from pg_tables where schemaname='public' and tablename='studio_access_failures'");
    assert.equal(rls.rows[0].rowsecurity, true);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    await assert.rejects(db.query("select studio_access_failure_record($1,'email_code',null,null)", [hashes.staff]));
    await assert.rejects(db.query('select * from studio_access_failures'));
    await assume(db, 'anon');
    await assert.rejects(db.query("select studio_access_failure_record($1,'email_code',null,null)", [hashes.staff]));

    await assume(db, 'service_role');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record($1,'email_code',$2,$3) as ok", [hashes.staff, 'c'.repeat(40), ids.staff]
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record($1,'verify_throttle',null,$2) as ok", [hashes.staff, ids.staff]
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record($1,'client_code',null,$2) as ok", [hashes.client, ids.client]
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record('not-a-hash','email_code',null,null) as ok"
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record($1,'unknown_kind',null,null) as ok", [hashes.staff]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record($1,'email_code','bad-ip',null) as ok", [hashes.staff]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_access_failure_record($1,'not_member',null,$2) as ok", [hashes.client, ids.client]
    )).rows[0].ok, true);

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    await assert.rejects(db.query('select * from studio_owner_access_failures(14)'), /not authorized/);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const rows = await db.query<{ email_hash: string; kind: string }>('select email_hash, kind from studio_owner_access_failures(14)');
    assert.equal(rows.rows.length, 4);
    assert.equal(rows.rows.filter((row) => row.email_hash === hashes.staff).length, 2);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_owner_access_failures(0)')).rows[0].count, 4);
  } finally {
    await db.close();
  }
});

test('owner security events, client access summaries and the new event kinds stay owner-scoped', async () => {
  const db = await install();
  try {
    const ownerSession = '65000000-0000-4000-8000-000000000001';
    const staffSession = '65000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);
    await superuser(db);
    await db.query("insert into studio_projects(id,title,project_type) values ($1,'Maple House','Residential')", [projectId]);
    await db.query(`insert into studio_client_memberships(project_id,user_id,email,display_name,expires_at)
      values ($1,$2,'client@example.com','Casey Client', now() + interval '20 days')`, [projectId, ids.client]);
    await db.query(`insert into studio_client_views(project_id,title,published_at) values ($1,'Maple House', now())`, [projectId]);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    for (const event of ['account_added', 'account_parked', 'account_unparked', 'account_deleted',
      'access_email_queued', 'urgent_alert_queued', 'client_access_granted', 'client_access_revoked']) {
      await db.query("select studio_security_event_record($1, '{\"target\":\"u1\",\"role\":\"staff\",\"kind\":\"access\"}'::jsonb)", [event]);
    }
    await db.query("select studio_security_event_record('passkey_removed', '{\"passkey_id\":\"abc\"}'::jsonb)");
    await assert.rejects(db.query("select studio_security_event_record('made_up_event', '{}'::jsonb)"));

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    await assert.rejects(db.query('select * from studio_owner_security_events(50)'), /not authorized/);
    await assert.rejects(db.query('select * from studio_owner_client_access()'), /not authorized/);
    await assert.rejects(db.query('select * from studio_owner_client_projects()'), /not authorized/);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const events = await db.query<{ email: string; event: string; detail: Record<string, unknown> }>(
      'select email, event, detail from studio_owner_security_events(50)'
    );
    assert.equal(events.rows.length, 9);
    assert.ok(events.rows.every((row) => row.email === 'owner@example.com'));
    assert.ok(events.rows.some((row) => row.event === 'urgent_alert_queued' && row.detail.kind === 'access'));

    const access = await db.query<{
      project_title: string; email: string; display_name: string; active: boolean; revoked_at: string | null;
    }>('select project_title, email, display_name, active, revoked_at from studio_owner_client_access()');
    assert.deepEqual(access.rows, [{
      project_title: 'Maple House', email: 'client@example.com', display_name: 'Casey Client', active: true, revoked_at: null
    }]);
    const projects = await db.query<{ project_id: string; title: string; published: boolean }>(
      'select project_id, title, published from studio_owner_client_projects()'
    );
    assert.deepEqual(projects.rows, [{ project_id: projectId, title: 'Maple House', published: true }]);

    await superuser(db);
    await db.query('delete from studio_client_views where project_id = $1', [projectId]);
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const unpublished = await db.query<{ published: boolean }>('select published from studio_owner_client_projects()');
    assert.equal(unpublished.rows[0].published, false);
  } finally {
    await db.close();
  }
});

test('parking a member clears client grants and studio members cannot use client access', async () => {
  const db = await install();
  try {
    const ownerSession = '66000000-0000-4000-8000-000000000001';
    const staffSession = '66000000-0000-4000-8000-000000000002';
    const clientSession = '66000000-0000-4000-8000-000000000003';
    const staffSession2 = '66000000-0000-4000-8000-000000000004';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$4,'aal2'),($2,$5,'aal2'),($3,$6,'aal2')",
      [ownerSession, staffSession, clientSession, ids.owner, ids.staff, ids.client]);
    await superuser(db);
    await db.query("insert into studio_projects(id,title,project_type) values ($1,'Maple House','Residential')", [projectId]);
    await db.query("insert into studio_client_views(project_id,title,published_at) values ($1,'Maple House', now())", [projectId]);
    await db.query(`insert into studio_client_memberships(project_id,user_id,email,display_name,expires_at)
      values ($1,$2,'staff@example.com','Sam Staff', now() + interval '30 days'),
             ($1,$3,'client@example.com','Casey Client', now() + interval '30 days')`, [projectId, ids.staff, ids.client]);

    // A studio member is not eligible for client sign-in or grants, even while enabled.
    assert.equal((await db.query<{ allowed: boolean }>(
      "select studio_client_access_request_allowed('staff@example.com') as allowed"
    )).rows[0].allowed, false);
    assert.equal((await db.query<{ allowed: boolean }>(
      "select studio_client_access_request_allowed('client@example.com') as allowed"
    )).rows[0].allowed, true);
    await assume(db, 'authenticated', ids.client, 'aal2', clientSession);
    assert.deepEqual((await db.query<{ project_id: string }>('select project_id from studio_client_viewer_list()')).rows,
      [{ project_id: projectId }]);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_client_viewer_grant($1,'staff@example.com','Sam Staff', now() + interval '10 days') as ok", [projectId]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_owner_park_member($1,'Left the studio') as ok", [ids.staff]
    )).rows[0].ok, true);
    await superuser(db);
    assert.deepEqual((await db.query('select * from studio_client_memberships where user_id = $1', [ids.staff])).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_unpark_member($1) as ok', [ids.staff])).rows[0].ok, true);
    await superuser(db);
    // Restoring the member does not restore client grants, and a member never sees client projects.
    assert.deepEqual((await db.query('select * from studio_client_memberships where user_id = $1', [ids.staff])).rows, []);
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$2,'aal2')", [staffSession2, ids.staff]);
    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession2);
    assert.deepEqual((await db.query('select project_id from studio_client_viewer_list()')).rows, []);
  } finally {
    await db.close();
  }
});

test('account email bodies reject control characters except newline', async () => {
  const db = await install();
  try {
    const ownerSession = '67000000-0000-4000-8000-000000000001';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$2,'aal2')", [ownerSession, ids.owner]);
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const bad = await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1,'access','Subject',$2,$3) as id",
      [ids.staff, 'Hello\u0007there', '30000000-0000-4000-8000-000000000010']
    );
    assert.equal(bad.rows[0].id, null);
    const badEscape = await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1,'access','Subject',$2,$3) as id",
      [ids.staff, 'Hello\u001b[31m', '30000000-0000-4000-8000-000000000011']
    );
    assert.equal(badEscape.rows[0].id, null);
    const ok = await db.query<{ id: string | null }>(
      "select studio_owner_queue_account_email($1,'access','Subject',$2,$3) as id",
      [ids.staff, 'Line one\nLine two', '30000000-0000-4000-8000-000000000012']
    );
    assert.ok(ok.rows[0].id);
    await assume(db, 'service_role');
    const outbox = await db.query<{ body: string }>('select body from studio_outbox');
    assert.deepEqual(outbox.rows, [{ body: 'Line one\nLine two' }]);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_tasks')).rows[0].count, 1);
  } finally {
    await db.close();
  }
});

test('owner account changes record events on the target member with the owner as actor', async () => {
  const db = await install();
  try {
    const ownerSession = '68000000-0000-4000-8000-000000000001';
    const staffSession = '68000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const recorded = await db.query<{ ok: boolean }>(
      "select studio_owner_record_security_event($1,'account_parked',$2::jsonb) as ok",
      [ids.staff, JSON.stringify({ reason: 'Left the studio', role: 'staff', kind: 'member', secret: 'drop', target: 'ignored' })]
    );
    assert.equal(recorded.rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_owner_record_security_event($1,'made_up_event','{}'::jsonb) as ok", [ids.staff]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_owner_record_security_event('10000000-0000-4000-8000-000000000099','account_parked','{}'::jsonb) as ok"
    )).rows[0].ok, false);

    await superuser(db);
    const stored = await db.query<{ user_id: string; actor_id: string; event: string; detail: Record<string, unknown> }>(
      'select user_id, actor_id, event, detail from studio_security_events'
    );
    assert.equal(stored.rows.length, 1);
    assert.equal(stored.rows[0].user_id, ids.staff);
    assert.equal(stored.rows[0].actor_id, ids.owner);
    assert.equal(stored.rows[0].event, 'account_parked');
    assert.deepEqual(stored.rows[0].detail, { target: ids.staff, role: 'staff', kind: 'member', reason: 'Left the studio' });

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    await assert.rejects(
      db.query("select studio_owner_record_security_event($1,'account_parked','{}'::jsonb)", [ids.owner]), /not authorized/
    );
    await assume(db, 'anon');
    await assert.rejects(
      db.query("select studio_owner_record_security_event($1,'account_parked','{}'::jsonb)", [ids.staff]), /not authorized|permission denied/
    );
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const listed = await db.query<{ email: string; event: string; actor_id: string; user_id: string }>(
      'select email, event, actor_id, user_id from studio_owner_security_events(10)'
    );
    assert.deepEqual(listed.rows, [{ email: 'staff@example.com', event: 'account_parked', actor_id: ids.owner, user_id: ids.staff }]);
  } finally {
    await db.close();
  }
});

test('client portal payment status comes from non-void ledger invoices', async () => {
  const db = await install();
  try {
    const ownerSession = '69000000-0000-4000-8000-000000000001';
    const staffSession = '69000000-0000-4000-8000-000000000002';
    const linkHash = 'd'.repeat(64);
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [ownerSession, staffSession, ids.owner, ids.staff]);
    await superuser(db);
    await db.query("insert into studio_projects(id,title,project_type,payment_status) values ($1,'Maple House','Residential','deposit_due')", [projectId]);
    await db.query(`insert into studio_client_links(project_id, token_hash, next_step, expires_at)
      values ($1,$2,'Review the samples', now() + interval '30 days')`, [projectId, linkHash]);
    await db.query(`insert into studio_income(project_id, customer, kind, status, amount_pence, paid_pence, issued_on)
      values ($1,'Casey Client','invoice','due',120000,0,current_date)`, [projectId]);
    // A voided invoice never counts towards the client-facing payment line.
    await db.query(`insert into studio_income(project_id, customer, kind, status, amount_pence, paid_pence, issued_on, voided_at, voided_by, void_reason)
      values ($1,'Casey Client','invoice','void',50000,0,current_date, now(), $2, 'Duplicate')`, [projectId, ids.owner]);

    await assume(db, 'service_role');
    const status = async () => (await db.query<{ portal: { project: { payment_status: string } } }>(
      'select * from studio_client_portal($1)', [linkHash]
    )).rows[0].portal.project.payment_status;
    assert.equal(await status(), 'payment_due');

    await superuser(db);
    await db.query("update studio_income set status='part_paid', paid_pence=30000 where project_id=$1 and status='due'", [projectId]);
    await assume(db, 'service_role');
    assert.equal(await status(), 'part_paid');

    await superuser(db);
    await db.query("update studio_income set status='paid', paid_pence=amount_pence, paid_on=issued_on where project_id=$1 and status='part_paid'", [projectId]);
    await assume(db, 'service_role');
    assert.equal(await status(), 'paid_in_full');

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    assert.equal((await db.query<{ status: string }>('select studio_project_client_payment($1) as status', [projectId])).rows[0].status, 'paid_in_full');
    await assume(db, 'anon');
    await assert.rejects(db.query('select studio_project_client_payment($1)', [projectId]), /not authorized|permission denied/);
  } finally {
    await db.close();
  }
});
