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
const issueA = '30000000-0000-4000-8000-000000000001';
const issueB = '30000000-0000-4000-8000-000000000002';
const fileA = '40000000-0000-4000-8000-000000000001';
const fileB = '40000000-0000-4000-8000-000000000002';

test('design inputs, evidence snapshots and annotation carries keep owner-only writes', async () => {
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
      insert into studio_projects (id, title, project_type, client_name) values
        ('${project}', 'Maple House', 'Residential', 'Sam Client'),
        ('${otherProject}', 'Other job', 'Residential', 'Other Client');
      insert into studio_drawing_issues (id, project_id, drawing_ref, revision, issued_on) values
        ('${issueA}', '${project}', 'A-101', 'A', '2026-12-01'),
        ('${issueB}', '${project}', 'A-101', 'B', '2026-12-10');
      reset role;
    `);

    // The original four-argument call still works and leaves the new fields unset.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql<boolean>('studio_set_design_inputs($1,$2,$3,$4)', [project, 'scotland', 'existing', true]), true);
    let saved = (await db.query<{
      jurisdiction: string; building_type: string; unusual_geometry: boolean;
      building_use: string | null; work_type: string | null; storey_count: number | null; building_height_m: string | null;
    }>('select jurisdiction, building_type, unusual_geometry, building_use, work_type, storey_count, building_height_m from studio_project_design_inputs where project_id=$1', [project])).rows[0];
    assert.equal(saved.jurisdiction, 'scotland');
    assert.equal(saved.building_type, 'existing');
    assert.equal(saved.unusual_geometry, true);
    assert.equal(saved.building_use, null);
    assert.equal(saved.work_type, null);
    assert.equal(saved.storey_count, null);
    assert.equal(saved.building_height_m, null);

    // The wider eight-argument call stores the optional fields and can update them.
    assert.equal(await sql<boolean>('studio_set_design_inputs($1,$2,$3,$4,$5,$6,$7,$8)', [
      project, 'scotland', 'commercial', false, 'offices', 'fit-out', 6, 24.5
    ]), true);
    saved = (await db.query<{
      jurisdiction: string; building_type: string; unusual_geometry: boolean;
      building_use: string | null; work_type: string | null; storey_count: number | null; building_height_m: string | null;
    }>('select jurisdiction, building_type, unusual_geometry, building_use, work_type, storey_count, building_height_m from studio_project_design_inputs where project_id=$1', [project])).rows[0];
    assert.equal(saved.jurisdiction, 'scotland');
    assert.equal(saved.building_type, 'commercial');
    assert.equal(saved.unusual_geometry, false);
    assert.equal(saved.building_use, 'offices');
    assert.equal(saved.work_type, 'fit-out');
    assert.equal(saved.storey_count, 6);
    assert.equal(saved.building_height_m, '24.50');

    assert.equal(await sql<boolean>('studio_set_design_inputs($1,$2,$3,$4,$5,$6,$7,$8)', [
      project, 'wales', 'existing', true, 'dwelling', 'extension', 2, 8.25
    ]), true);
    saved = (await db.query<{
      jurisdiction: string; building_type: string; unusual_geometry: boolean;
      building_use: string | null; work_type: string | null; storey_count: number | null; building_height_m: string | null;
    }>('select jurisdiction, building_type, unusual_geometry, building_use, work_type, storey_count, building_height_m from studio_project_design_inputs where project_id=$1', [project])).rows[0];
    assert.deepEqual(
      [saved.jurisdiction, saved.building_type, saved.unusual_geometry, saved.building_use, saved.work_type, saved.storey_count, saved.building_height_m],
      ['wales', 'existing', true, 'dwelling', 'extension', 2, '8.25']
    );

    // Invalid values return false and do not overwrite the stored row.
    for (const invalid of [
      ['wales', 'existing', true, 'castle', 'extension', 2, 8.25],
      ['wales', 'existing', true, 'dwelling', 'demolition', 2, 8.25],
      ['wales', 'existing', true, 'dwelling', 'extension', 0, 8.25],
      ['wales', 'existing', true, 'dwelling', 'extension', 201, 8.25],
      ['wales', 'existing', true, 'dwelling', 'extension', 2, 0],
      ['wales', 'existing', true, 'dwelling', 'extension', 2, 2001],
      ['france', 'existing', true, 'dwelling', 'extension', 2, 8.25],
      ['wales', 'tower', true, 'dwelling', 'extension', 2, 8.25]
    ]) {
      assert.equal(await sql<boolean>('studio_set_design_inputs($1,$2,$3,$4,$5,$6,$7,$8)', [project, ...invalid]), false, `rejects ${invalid.join('/')}`);
    }
    assert.equal((await db.query<{ building_use: string; storey_count: number }>(
      'select building_use, storey_count from studio_project_design_inputs where project_id=$1', [project]
    )).rows[0].building_use, 'dwelling');

    // Staff and anonymous callers cannot change design inputs; staff can read them.
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('select project_id from studio_project_design_inputs where project_id=$1', [project])).rows.length, 1);
    assert.equal(await sql<boolean>('studio_set_design_inputs($1,$2,$3,$4,$5,$6,$7,$8)', [
      otherProject, 'england-other', 'new-home', false, 'dwelling', 'new-build', 2, 8
    ]), false);
    await asUser(ids.owner, 'aal2');
    assert.equal((await db.query('select project_id from studio_project_design_inputs where project_id=$1', [otherProject])).rows.length, 0);
    await asUser(ids.staff, 'aal2');
    await assert.rejects(db.query(
      `insert into studio_project_design_inputs(project_id,jurisdiction,building_type,unusual_geometry)
       values ($1,'england-other','new-home',false)`, [otherProject]
    ), /permission denied/);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select project_id from studio_project_design_inputs'), /permission denied/);
    await assert.rejects(db.query('select studio_set_design_inputs($1,$2,$3,$4)', [project, 'wales', 'existing', true]), /permission denied/);

    // Drawing checks hold bounded numeric arrays from the migration onward.
    await asUser(ids.owner, 'aal2');
    const issueRows = (await db.query<{ id: string }>('select id from studio_drawing_issues where project_id=$1', [project])).rows;
    assert.equal(issueRows.length, 2);
    await db.query(
      `insert into studio_drawing_files(id,project_id,drawing_issue_id,revision,file_path,name,media_type,bytes)
       values ($1,$2,$3,'A',$4,'Plan rev A.pdf','application/pdf',1024),
              ($5,$2,$6,'B',$7,'Plan rev B.pdf','application/pdf',1024)`,
      [fileA, project, issueA, `drawings/${project}/${fileA}.pdf`, fileB, issueB, `drawings/${project}/${fileB}.pdf`]
    );
    const checkId = (await db.query<{ id: string }>(
      `insert into studio_drawing_checks(drawing_file_id,status,summary) values ($1,'complete','Checked') returning id`, [fileA]
    )).rows[0].id;
    assert.deepEqual((await db.query<{ numeric_values: unknown }>('select numeric_values from studio_drawing_checks where id=$1', [checkId])).rows[0].numeric_values, []);
    await db.query(
      `update studio_drawing_checks set numeric_values = $2::jsonb where id=$1`,
      [checkId, JSON.stringify([{ metric: 'stair rise', value: 200, unit: 'mm' }])]
    );
    assert.equal((await db.query<{ numeric_values: unknown[] }>('select numeric_values from studio_drawing_checks where id=$1', [checkId])).rows[0].numeric_values.length, 1);
    await assert.rejects(db.query(
      `update studio_drawing_checks set numeric_values = '{"metric":"stair rise"}'::jsonb where id=$1`, [checkId]
    ), /check constraint/);

    // Annotations default to original and can point at the mark they were carried from.
    const oldOne = (await db.query<{ id: string }>(
      `insert into studio_drawing_annotations(drawing_file_id,x,y,kind,text) values ($1,100,100,'question','Check the kitchen socket') returning id`, [fileA]
    )).rows[0].id;
    const oldTwo = (await db.query<{ id: string }>(
      `insert into studio_drawing_annotations(drawing_file_id,x,y,kind,text) values ($1,300,300,'issue','Window opening clashes') returning id`, [fileA]
    )).rows[0].id;
    const newOne = (await db.query<{ id: string }>(
      `insert into studio_drawing_annotations(drawing_file_id,x,y,kind,text,carried_from_annotation_id,carry_state)
       values ($1,105,105,'question','Check the kitchen socket',$2,'carried') returning id`, [fileB, oldOne]
    )).rows[0].id;
    assert.equal((await db.query<{ carry_state: string; carried_from_annotation_id: string | null }>(
      'select carry_state, carried_from_annotation_id from studio_drawing_annotations where id=$1', [newOne]
    )).rows[0].carried_from_annotation_id, oldOne);
    assert.equal((await db.query<{ carry_state: string }>('select carry_state from studio_drawing_annotations where id=$1', [oldOne])).rows[0].carry_state, 'original');

    // Carries record matched and stale marks without changing the old drawing or its marks.
    const carryOne = await db.query<{ id: string }>(
      `insert into studio_annotation_carries(project_id,from_drawing_file_id,to_drawing_file_id,old_annotation_id,new_annotation_id,state,score)
       values ($1,$2,$3,$4,$5,'carried',0.8125) returning id`, [project, fileA, fileB, oldOne, newOne]
    );
    assert.ok(carryOne.rows[0].id);
    const carryTwo = await db.query<{ id: string }>(
      `insert into studio_annotation_carries(project_id,from_drawing_file_id,to_drawing_file_id,old_annotation_id,new_annotation_id,state,score)
       values ($1,$2,$3,$4,null,'stale',0) returning id`, [project, fileA, fileB, oldTwo]
    );
    assert.ok(carryTwo.rows[0].id);
    await assert.rejects(db.query(
      `insert into studio_annotation_carries(project_id,from_drawing_file_id,to_drawing_file_id,old_annotation_id,state)
       values ($1,$2,$3,$4,'stale')`, [project, fileA, fileB, oldOne]
    ), /unique|duplicate/i);
    await assert.rejects(db.query(
      `insert into studio_annotation_carries(project_id,from_drawing_file_id,to_drawing_file_id,old_annotation_id,state)
       values ($1,$2,$2,$3,'stale')`, [project, fileA, oldTwo]
    ), /check constraint/);
    await assert.rejects(db.query(
      `insert into studio_annotation_carries(project_id,from_drawing_file_id,to_drawing_file_id,old_annotation_id,state,score)
       values ($1,$2,$3,$4,'stale',1.5)`, [project, fileA, fileB, oldTwo]
    ), /check constraint|unique|duplicate/i);

    // Staff can read carries but cannot insert or delete them. Only the owner can.
    await asUser(ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_annotation_carries order by state')).rows.length, 2);
    await assert.rejects(db.query(
      `insert into studio_annotation_carries(project_id,from_drawing_file_id,to_drawing_file_id,old_annotation_id,state)
       values ($1,$2,$3,$4,'stale')`, [project, fileA, fileB, oldOne]
    ), /row-level security/);
    assert.equal((await db.query('delete from studio_annotation_carries where id=$1 returning id', [carryTwo.rows[0].id])).rows.length, 0);
    await asUser(ids.owner, 'aal2');
    assert.equal((await db.query<{ carry_state: string; text: string }>('select carry_state, text from studio_drawing_annotations where id=$1', [oldOne])).rows[0].carry_state, 'original');
    assert.equal((await db.query<{ carry_state: string; text: string }>('select carry_state, text from studio_drawing_annotations where id=$1', [oldOne])).rows[0].text, 'Check the kitchen socket');
    assert.equal((await db.query('delete from studio_annotation_carries where id=$1 returning id', [carryTwo.rows[0].id])).rows.length, 1);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select id from studio_annotation_carries'), /permission denied/);
    await db.exec('reset role');

    // Sibling migration seeds devolved sources with official devolved links only.
    const devolved = (await db.query<{ nation: string; count: number; official_url: string; approved: boolean; current: boolean }>(
      `select nation, count(*)::int as count, min(official_url) as official_url,
              bool_and(approval_state = 'approved') as approved, bool_and(status = 'current') as current
       from studio_regulation_sources where nation <> 'england' group by nation order by nation`
    )).rows;
    assert.deepEqual(devolved.map((row) => row.nation), ['northern-ireland', 'scotland', 'wales']);
    for (const row of devolved) {
      assert.ok(row.count >= 3, `${row.nation} has at least three sources`);
      assert.equal(row.approved, true, `${row.nation} sources are approved`);
      assert.equal(row.current, true, `${row.nation} sources are current`);
      const host = new URL(row.official_url).hostname;
      if (row.nation === 'wales') assert.match(host, /(^|\.)gov\.wales$/);
      if (row.nation === 'scotland') assert.match(host, /(^|\.)gov\.scot$/);
      if (row.nation === 'northern-ireland') assert.match(host, /(^|\.)finance-ni\.gov\.uk$/);
    }
    const crossed = (await db.query<{ count: number }>(
      `select count(*)::int as count from studio_regulation_sources
       where nation = 'england' and (official_url like '%gov.wales%' or official_url like '%gov.scot%' or official_url like '%finance-ni.gov.uk%')`
    )).rows[0].count;
    assert.equal(crossed, 0);
    // Scotland covers all five handbook topics in both domestic and non-domestic scopes.
    const scotlandTopics = (await db.query<{ building_scope: string; topics: string[] }>(
      `select building_scope, array_agg(distinct topic order by topic) as topics
       from studio_regulation_sources where nation = 'scotland' group by building_scope order by building_scope`
    )).rows;
    assert.deepEqual(scotlandTopics, [
      { building_scope: 'commercial', topics: ['access', 'falls', 'fire', 'sanitation', 'ventilation'] },
      { building_scope: 'domestic', topics: ['access', 'falls', 'fire', 'sanitation', 'ventilation'] }
    ]);
  } finally {
    await db.close();
  }
});
