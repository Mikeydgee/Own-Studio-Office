import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const staff = '10000000-0000-4000-8000-000000000002';
const client = '10000000-0000-4000-8000-000000000003';
const disabled = '10000000-0000-4000-8000-000000000004';
const session = (user: string) => user.replace(/^1/, '5');
const project = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('owner browses, filters and pages explicit project clients without combining people', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets(id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id),
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet);
      create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant select on auth.sessions to service_role;
    `);
    const directory = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, directory), 'utf8'));
    }
    for (const user of [owner, staff, client, disabled]) {
      await db.query('insert into auth.users(id) values ($1)', [user]);
      await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session(user), user]);
    }
    await db.query(`insert into studio_members(user_id,role,enabled) values ($1,'owner',true),($2,'staff',true),($3,'owner',false)`,
      [owner, staff, disabled]);

    const add = (n: number, title: string, name: string | null, company: string | null, date = '2026-11-01') =>
      db.query(`insert into studio_projects(id,title,project_type,client_name,client_company,updated_at,source_brief)
        values ($1,$2,'Residential',$3,$4,$5,'PRIVATE FIXTURE context')`, [project(n), title, name, company, date]);
    await add(1, 'Blue room', ' Jordan Sample ', 'Airlark', '2026-11-02');
    await add(2, 'Red room', 'Jordan Sample', 'Bramble Atelier', '2026-11-02');
    await add(3, 'No named client', '   ', '\t\n', '2026-11-03');
    await add(4, 'Company-only brief', null, 'Dune & Co', '2026-11-03');
    await add(5, 'Literal term', 'Maple 20% design', null);
    for (let n = 6; n <= 33; n++) await add(n, `Room ${n}`, `West sample ${n}`, null);

    const identity = async (role: 'authenticated' | 'anon', user: string, aal = 'aal2') => {
      await db.exec(`set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)",
        [JSON.stringify({ sub: user, aal, session_id: session(user) })]);
    };
    const list = async (term: string | null = null, after: string | null = null) =>
      (await db.query<{ project_id: string; client_name: string | null; client_company: string | null; project_title: string }>(
        'select * from public.studio_owner_client_directory($1,$2)', [term, after])).rows;

    await identity('authenticated', owner);
    const first = await list();
    assert.equal(first.length, 26, '25 rows plus one look-ahead, not an unbounded fetch');
    assert.deepEqual(first.slice(0, 3).map(row => row.project_id), [project(4), project(2), project(1)]);
    assert.deepEqual(first[0], { project_id: project(4), client_name: null, client_company: 'Dune & Co', project_title: 'Company-only brief' });
    const second = await list('', first[24].project_id);
    assert.equal(second.length, 7);
    assert.equal(second[0].project_id, first[25].project_id);
    assert.equal(new Set([...first.slice(0, 25), ...second].map(row => row.project_id)).size, 32);
    assert.deepEqual((await list('jordan')).map(row => [row.project_id, row.client_name]), [
      [project(2), 'Jordan Sample'], [project(1), 'Jordan Sample']
    ]);
    assert.deepEqual((await list('  BRAMBLE  ')).map(row => row.project_id), [project(2)]);
    assert.deepEqual((await list('dune & co')).map(row => row.project_id), [project(4)]);
    assert.deepEqual((await list('20%')).map(row => row.project_id), [project(5)]);
    assert.deepEqual(await list('_'), []);
    assert.deepEqual(await list('missing@example.test'), []);
    assert.deepEqual(await list('Blue room'), [], 'project titles are not promoted to client names');

    const az = async (after: string | null = null) =>
      (await db.query<{ project_id: string }>('select * from public.studio_owner_client_directory($1,$2,$3)', ['', after, 'az'])).rows
        .map(row => row.project_id);
    const azFirst = await az();
    assert.deepEqual(azFirst.slice(0, 4), [project(4), project(1), project(2), project(5)]);
    assert.equal((await az(azFirst[24]))[0], azFirst[25]);

    for (const user of [staff, client, disabled]) {
      await identity('authenticated', user);
      await assert.rejects(list(), { code: '42501' });
    }
    await identity('authenticated', owner, 'aal1');
    await assert.rejects(list(), { code: '42501' });
    await identity('anon', owner);
    await assert.rejects(list(), { code: '42501' });
    await db.exec('reset role');
    await db.query('delete from auth.sessions where id=$1', [session(owner)]);
    await identity('authenticated', owner);
    await assert.rejects(list(), { code: '42501' });
  } finally {
    await db.close();
  }
});
