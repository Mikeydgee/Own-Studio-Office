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
const inputId = '40000000-0000-4000-8000-000000000001';

test('space review drafts stay owner-only until confirmed, and confirmation supersedes the old review', async () => {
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
    await asService();
    const rooms = await db.query<{ id: string; project_id: string }>(
      'select id, project_id from studio_project_rooms order by project_id'
    );
    const room = rooms.rows.find((row) => row.project_id === project)?.id;
    const otherRoom = rooms.rows.find((row) => row.project_id === otherProject)?.id;
    assert.ok(room && otherRoom);

    // Staff cannot create a draft directly, and a direct confirmed insert is refused.
    await asUser(ids.staff, 'aal2');
    await assert.rejects(db.query(
      `insert into studio_space_reviews (project_id, room_id, status, payload, source_input_ids, prompt_version)
       values ($1, $2, 'draft', '{"n":1}'::jsonb, array[$3::uuid], 'test-v1')`,
      [project, room, inputId]
    ), /row-level security/);
    await asUser(ids.owner, 'aal2');
    await assert.rejects(db.query(
      `insert into studio_space_reviews (project_id, room_id, status, payload, source_input_ids, prompt_version, confirmed_by, confirmed_at)
       values ($1, $2, 'confirmed', '{"n":1}'::jsonb, array[$3::uuid], 'test-v1', $4, now())`,
      [project, room, inputId, ids.owner]
    ), /row-level security/);

    // Owner saves a draft. Staff cannot see it yet.
    const draftA = (await db.query<{ id: string }>(
      `insert into studio_space_reviews (project_id, room_id, payload, source_input_ids, prompt_version)
       values ($1, $2, '{"n":1}'::jsonb, array[$3::uuid], 'test-v1') returning id`,
      [project, room, inputId]
    )).rows[0].id;
    assert.match(draftA, /^[0-9a-f-]{36}$/);
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_space_reviews')).rows.length, 0);
    assert.equal(await sql<string | null>('studio_space_review_confirm($1)', [draftA]), null, 'staff cannot confirm');
    assert.equal(await sql<boolean>('studio_space_review_discard($1)', [draftA]), false, 'staff cannot discard');
    assert.equal((await db.query('select id from studio_space_reviews')).rows.length, 0);
    await assert.rejects(db.query('update studio_space_reviews set payload = \'{"n":2}\'::jsonb where id=$1', [draftA]),
      /permission denied/, 'there is no direct update grant');

    // Owner confirms. Staff can now read the confirmed review.
    await asUser(ids.owner, 'aal2');
    const confirmed = await sql<{ id: string; status: string }>('studio_space_review_confirm($1)', [draftA]);
    assert.deepEqual(confirmed, { id: draftA, status: 'confirmed' });
    await asUser(ids.staff, 'aal2');
    assert.deepEqual((await db.query<{ id: string; status: string }>(
      'select id, status from studio_space_reviews order by id'
    )).rows, [{ id: draftA, status: 'confirmed' }]);

    // A new draft does not replace the confirmed review.
    await asUser(ids.owner, 'aal2');
    const draftB = (await db.query<{ id: string }>(
      `insert into studio_space_reviews (project_id, room_id, payload, source_input_ids, prompt_version)
       values ($1, $2, '{"n":2}'::jsonb, array[$3::uuid], 'test-v1') returning id`,
      [project, room, inputId]
    )).rows[0].id;
    await asUser(ids.staff, 'aal2');
    assert.deepEqual((await db.query<{ id: string; status: string }>(
      'select id, status from studio_space_reviews order by id'
    )).rows, [{ id: draftA, status: 'confirmed' }]);
    await asUser(ids.owner, 'aal2');
    assert.deepEqual(await sql('studio_space_review_confirm($1)', [draftB]), { id: draftB, status: 'confirmed' });
    await asService();
    const statuses = (await db.query<{ id: string; status: string }>(
      'select id, status from studio_space_reviews order by id'
    )).rows;
    assert.deepEqual(Object.fromEntries(statuses.map((row) => [row.id, row.status])), {
      [draftA]: 'superseded',
      [draftB]: 'confirmed'
    });

    // Owner discards only a draft. Staff cannot delete a draft directly.
    await asUser(ids.owner, 'aal2');
    const draftC = (await db.query<{ id: string }>(
      `insert into studio_space_reviews (project_id, room_id, payload, source_input_ids, prompt_version)
       values ($1, $2, '{"n":3}'::jsonb, array[$3::uuid], 'test-v1') returning id`,
      [project, room, inputId]
    )).rows[0].id;
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('delete from studio_space_reviews where id=$1 returning id', [draftC])).rows.length, 0);
    assert.equal(await sql<boolean>('studio_space_review_discard($1)', [draftC]), false);
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql<boolean>('studio_space_review_discard($1)', [draftC]), true);
    assert.equal(await sql<boolean>('studio_space_review_discard($1)', [draftC]), false);
    assert.equal((await db.query('select id from studio_space_reviews where id=$1', [draftC])).rows.length, 0);
    assert.equal((await db.query('select id from studio_space_reviews where id=$1 and status=$2', [draftB, 'confirmed'])).rows.length, 1);

    // A confirmed review in another project and a project-wide review are independent.
    await asService();
    const otherConfirmed = (await db.query<{ id: string }>(
      `insert into studio_space_reviews (project_id, room_id, status, payload, source_input_ids, prompt_version, confirmed_by, confirmed_at)
       select $1, $2, 'confirmed', '{"n":9}'::jsonb, array[$3::uuid], 'test-v1', $4, now() returning id`,
      [otherProject, otherRoom, inputId, ids.owner]
    )).rows[0].id;
    await asUser(ids.owner, 'aal2');
    const wideDraft = (await db.query<{ id: string }>(
      `insert into studio_space_reviews (project_id, room_id, payload, source_input_ids, prompt_version)
       values ($1, null, '{"n":10}'::jsonb, array[$2::uuid], 'test-v1') returning id`,
      [project, inputId]
    )).rows[0].id;
    assert.deepEqual(await sql('studio_space_review_confirm($1)', [wideDraft]), { id: wideDraft, status: 'confirmed' });
    const wideDraftTwo = (await db.query<{ id: string }>(
      `insert into studio_space_reviews (project_id, room_id, payload, source_input_ids, prompt_version)
       values ($1, null, '{"n":11}'::jsonb, array[$2::uuid], 'test-v1') returning id`,
      [project, inputId]
    )).rows[0].id;
    assert.deepEqual(await sql('studio_space_review_confirm($1)', [wideDraftTwo]), { id: wideDraftTwo, status: 'confirmed' });
    await asService();
    const finalStatuses = Object.fromEntries((await db.query<{ id: string; status: string }>(
      'select id, status from studio_space_reviews'
    )).rows.map((row) => [row.id, row.status]));
    assert.equal(finalStatuses[draftB], 'confirmed');
    assert.equal(finalStatuses[otherConfirmed], 'confirmed');
    assert.equal(finalStatuses[wideDraft], 'superseded');
    assert.equal(finalStatuses[wideDraftTwo], 'confirmed');

    // Anon has no access at all.
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select id from studio_space_reviews'), /permission denied/);
  } finally {
    await db.close();
  }
});
