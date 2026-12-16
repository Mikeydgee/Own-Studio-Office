import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const uid = (n: number) => '11000000-0000-4000-8000-' + String(n).padStart(12, '0');
const clientId = (n: number) => '21000000-0000-4000-8000-' + String(n).padStart(12, '0');
const sid = (user: string) => user.replace(/^1/, '5');

test('only an active MFA owner can search and page stable canonical clients without projecting email', async () => {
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
    const migrations = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    }
    const [owner, staff, viewer, disabled] = [uid(1), uid(2), uid(3), uid(4)];
    for (const user of [owner, staff, viewer, disabled]) {
      await db.query('insert into auth.users(id) values ($1)', [user]);
      await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [sid(user), user]);
    }
    await db.query("insert into studio_members(user_id,role,enabled) values ($1,'owner',true),($2,'staff',true),($3,'owner',false)",
      [owner, staff, disabled]);

    for (let n = 1; n <= 37; n++) {
      const name = n < 3 ? 'Robin Sample' : `Saved Entry ${n}`;
      const company = n === 1 ? 'Oak (20%) Studio' : null;
      const email = n === 1 ? 'older.client@example.test' : null;
      await db.query("insert into studio_clients(id,display_name,company,email,created_at) values ($1,$2,$3,$4,'2026-12-16')",
        [clientId(n), name, company, email]);
    }
    await db.exec("insert into studio_projects(title,project_type,client_name) values ('Legacy project','Residential','Legacy name')");

    const as = async (role: 'authenticated' | 'anon' | 'service_role', user: string, aal = 'aal2') => {
      await db.exec(`set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)",
        [JSON.stringify({ sub: user, aal, session_id: sid(user) })]);
    };
    const search = async (term: string | null = null, after: string | null = null) =>
      (await db.query<{ id: string; display_name: string; company: string | null }>(
        'select * from public.studio_owner_saved_clients($1,$2)', [term, after])).rows;

    await as('authenticated', owner);
    const first = await search();
    assert.equal(first.length, 26, '25 visible rows and one look-ahead');
    assert.equal(first[0].id, clientId(37));
    const lastOnFirst = first[24].id;
    await db.exec('reset role');
    // New first-page rows do not move the keyset boundary for the next page.
    await db.query("insert into studio_clients(id,display_name,created_at) values ($1,'New Client','2026-12-17')", [clientId(38)]);
    await as('authenticated', owner);
    const second = await search('', lastOnFirst);
    assert.equal(second.length, 12);
    assert.equal(second[0].id, first[25].id);
    assert.equal(new Set([...first.slice(0, 25), ...second].map(row => row.id)).size, 37);
    assert.deepEqual(second.at(-1), { id: clientId(1), display_name: 'Robin Sample', company: 'Oak (20%) Studio' });
    assert.deepEqual(await search('  OlDER.client@EXAMPLE.test  '), [second.at(-1)]);
    assert.deepEqual(await search('older.client@'), [], 'no partial email matching');
    assert.deepEqual((await search('SaMpl')).map(row => row.id), [clientId(2), clientId(1)]);
    assert.deepEqual((await search('oak (20%)')).map(row => row.id), [clientId(1)]);
    assert.deepEqual(await search('_'), [], 'SQL wildcards are literal');
    assert.deepEqual(await search('Legacy name'), [], 'no inferred records from project labels');
    assert.deepEqual(await search('', clientId(99)), []);

    for (const user of [staff, viewer, disabled]) {
      await as('authenticated', user);
      await assert.rejects(search('older.client@example.test'), { code: '42501' });
    }
    await as('authenticated', owner, 'aal1');
    await assert.rejects(search(), { code: '42501' });
    await as('anon', owner);
    await assert.rejects(search(), { code: '42501' });
    await as('service_role', owner);
    await assert.rejects(search(), { code: '42501' });
    await db.exec('reset role');
    await db.query('delete from auth.sessions where id=$1', [sid(owner)]);
    await as('authenticated', owner);
    await assert.rejects(search(), { code: '42501' });
  } finally {
    await db.close();
  }
});
