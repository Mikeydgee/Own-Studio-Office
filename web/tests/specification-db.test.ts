import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002'
};
const project = '20000000-0000-4000-8000-000000000001';
const otherProject = '20000000-0000-4000-8000-000000000002';

test('materials are owner-managed and specification approval supersedes older packs', async () => {
  const db = new PGlite();
  const asUser = async (sub: string, aal: string) => {
    await db.exec('reset role');
    const sessionId = await ensureTestSession(db, sub);
    await db.query("select set_config('request.jwt.claims', $1, false)",
      [JSON.stringify({ sub, aal, role: 'authenticated', session_id: sessionId })]);
    await db.exec('set role authenticated');
  };
  const asService = async () => {
    await db.exec('reset role; set role service_role');
  };
  const sql = async <T,>(expression: string, params: unknown[] = []) =>
    (await db.query<{ result: T }>(`select ${expression} as result`, params)).rows[0].result;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table auth.users (id uuid primary key);
      create table auth.sessions (
        id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
      );
      create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant select on auth.sessions to service_role;
      insert into auth.users values ('${ids.owner}'), ('${ids.staff}');
    `);
    const directory = new URL('../supabase/migrations/', import.meta.url);
    const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
    for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
    await db.exec(`
      alter table auth.users add column if not exists email text;
      alter table auth.users add column if not exists email_confirmed_at timestamptz;
      update auth.users set email = case id when '${ids.owner}' then 'owner@example.com' else 'staff@example.com' end,
        email_confirmed_at = now();
      insert into studio_members(user_id, role) values ('${ids.owner}', 'owner'), ('${ids.staff}', 'staff');
      set role service_role;
      insert into studio_projects (id, title, project_type, client_name, rooms) values
        ('${project}', 'Maple House', 'Residential', 'Sam Client', array['Kitchen']),
        ('${otherProject}', 'Other job', 'Residential', 'Other Client', array['Kitchen']);
      reset role;
    `);

    // Staff can read materials but cannot create or change them.
    await asUser(ids.staff, 'aal2');
    await assert.rejects(db.query(
      `insert into studio_materials (name, supplier) values ('Oak flooring', 'Supplier')`
    ), /row-level security/);
    await asUser(ids.owner, 'aal2');
    const material = (await db.query<{ id: string }>(
      `insert into studio_materials (project_id, name, supplier, code, finish, fire_rating, fire_source, slip_rating, slip_source, approval_state)
       values ($1, 'Oak flooring', 'Supplier', 'OAK-1', 'Natural oil', 'Dfl-s1', 'Supplier test report', 'R10', 'Supplier test report', 'approved')
       returning id`, [project]
    )).rows[0].id;
    const studioWide = (await db.query<{ id: string }>(
      `insert into studio_materials (project_id, name, approval_state) values (null, 'Studio white paint', 'pending') returning id`
    )).rows[0].id;
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_materials order by id')).rows.length, 2);
    assert.equal((await db.query(`update studio_materials set approval_state = 'archived' where id = $1 returning id`, [material])).rows.length, 0);
    assert.equal((await db.query(`delete from studio_materials where id = $1 returning id`, [material])).rows.length, 0);

    // A rating without its source is refused even for the owner.
    await asUser(ids.owner, 'aal2');
    await assert.rejects(db.query(
      `insert into studio_materials (name, fire_rating) values ('Bad rating', 'Dfl-s1')`
    ), /check constraint/);
    await db.query(`update studio_materials set approval_state = 'archived', updated_at = now() where id = $1`, [studioWide]);
    await db.query(`delete from studio_materials where id = $1`, [studioWide]);

    // Owner starts a draft; staff can read it but cannot approve or archive it.
    const draftA = (await db.query<{ id: string }>(
      `insert into studio_spec_packs (project_id, version, payload, sources)
       values ($1, 1, $2::jsonb, '[]'::jsonb) returning id`,
      [project, JSON.stringify({ projectId: project, sections: [] })]
    )).rows[0].id;
    await assert.rejects(db.query(
      `insert into studio_spec_packs (project_id, version, status, payload, approved_by, approved_at)
       values ($1, 2, 'approved', $2::jsonb, $3, now())`,
      [project, JSON.stringify({ projectId: project }), ids.owner]
    ), /row-level security/);
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_spec_packs')).rows.length, 1);
    assert.equal(await sql<string | null>('studio_spec_pack_approve($1)', [draftA]), null, 'staff cannot approve');
    assert.equal(await sql<boolean>('studio_spec_pack_archive($1)', [draftA]), false, 'staff cannot archive');
    await asUser(ids.owner, 'aal2');
    await db.query(`update studio_spec_packs set payload = $2::jsonb, updated_at = now() where id = $1`,
      [draftA, JSON.stringify({ projectId: project, sections: [{ key: 'project', body: 'Edited' }] })]);

    // Owner approves. Staff can read the approved pack.
    const approved = await sql<{ id: string; status: string; version: number }>('studio_spec_pack_approve($1)', [draftA]);
    assert.deepEqual(approved, { id: draftA, status: 'approved', version: 1 });
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query<{ status: string }>('select status from studio_spec_packs where id=$1', [draftA])).rows[0].status, 'approved');

    // A newer draft leaves the approved pack in place; approving it supersedes the old pack.
    await asUser(ids.owner, 'aal2');
    const draftB = (await db.query<{ id: string }>(
      `insert into studio_spec_packs (project_id, version, payload, sources)
       values ($1, 2, $2::jsonb, '[]'::jsonb) returning id`,
      [project, JSON.stringify({ projectId: project, sections: [] })]
    )).rows[0].id;
    await asService();
    assert.equal((await db.query<{ status: string }>('select status from studio_spec_packs where id=$1', [draftA])).rows[0].status, 'approved');
    await asUser(ids.owner, 'aal2');
    assert.deepEqual(await sql('studio_spec_pack_approve($1)', [draftB]), { id: draftB, status: 'approved', version: 2 });
    await asService();
    const statuses = Object.fromEntries((await db.query<{ id: string; status: string }>(
      'select id, status from studio_spec_packs order by version'
    )).rows.map((row) => [row.id, row.status]));
    assert.deepEqual(statuses, { [draftA]: 'superseded', [draftB]: 'approved' });

    // A draft with a mismatched project id cannot be approved, and owner can archive it.
    await asUser(ids.owner, 'aal2');
    const badDraft = (await db.query<{ id: string }>(
      `insert into studio_spec_packs (project_id, version, payload, sources)
       values ($1, 3, $2::jsonb, '[]'::jsonb) returning id`,
      [project, JSON.stringify({ projectId: otherProject, sections: [] })]
    )).rows[0].id;
    assert.equal(await sql('studio_spec_pack_approve($1)', [badDraft]), null);
    assert.equal(await sql<boolean>('studio_spec_pack_archive($1)', [badDraft]), true);
    assert.equal(await sql<boolean>('studio_spec_pack_archive($1)', [badDraft]), false);
    await asService();
    assert.equal((await db.query<{ status: string }>('select status from studio_spec_packs where id=$1', [draftB])).rows[0].status, 'approved');
    assert.equal((await db.query<{ status: string }>('select status from studio_spec_packs where id=$1', [badDraft])).rows[0].status, 'superseded');

    // Anon has no access at all.
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select id from studio_materials'), /permission denied/);
    await assert.rejects(db.query('select id from studio_spec_packs'), /permission denied/);
  } finally {
    await db.close();
  }
});
