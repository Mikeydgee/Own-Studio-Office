import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('owner can create and optimistically edit a client without sending or changing portal access', async () => {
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


    const id = (n: number) => '35500000-0000-4000-8000-' + String(n).padStart(12, '0');
    const owner = id(1), staff = id(2), client = id(4);
    await db.exec(`insert into auth.users(id,email) values ('${owner}','sydney@example.test'),('${staff}','staff@example.test');
      insert into auth.sessions(id,user_id) values ('${id(11)}','${owner}'),('${id(12)}','${staff}');
      insert into studio_members(user_id,role) values ('${owner}','owner'),('${staff}','staff');`);
    async function actor(user: string, sid: string, aal = 'aal2') {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user, aal, role: 'authenticated', session_id: sid })]);
    }
    type Create = { status: string; client_id: string | null };
    type Update = { status: string; contact_version: number | null };
    const create = async (request = client, email = ' Customer@Example.test ') => (await db.query<Create>(
      'select * from public.studio_create_client_contact($1,$2,$3,$4,$5,$6,$7)',
      [request,' Hayden Sample ',email,' Studio Example ','+44 20 7496 0001','phone','Internal note'])).rows[0];
    const update = async (version: number, phone: string | null = '+44 20 7496 0002') => (await db.query<Update>(
      'select * from public.studio_update_client_contact($1,$2,$3,$4,$5,$6,$7)',
      [client,version,'Hayden Updated',null,phone,'phone',null])).rows[0];

    for (const [user,sid,aal] of [[staff,id(12),'aal2'],[owner,id(11),'aal1'],[owner,id(19),'aal2']]) {
      await actor(user,sid,aal);
      await assert.rejects(create(), { code: '42501' });
      await assert.rejects(update(1), { code: '42501' });
    }
    await actor(owner,id(11));
    assert.deepEqual(await create(), { status:'created', client_id:client });
    assert.deepEqual(await create(), { status:'existing', client_id:client });
    assert.deepEqual(await create(id(5)), { status:'duplicate_email', client_id:null });
    assert.deepEqual(await create(client,'different@example.test'), { status:'conflict', client_id:null });
    assert.deepEqual(await update(1,null), { status:'invalid', contact_version:null });
    assert.deepEqual(await update(1), { status:'updated', contact_version:2 });
    assert.deepEqual(await update(1), { status:'stale', contact_version:null });
    assert.deepEqual(await update(2), { status:'unchanged', contact_version:2 });
    await assert.rejects(db.query('update studio_clients set phone = null where id = $1',[client]), { code:'42501' });
    const record = (await db.query('select display_name,email,company,phone,contact_preference,private_notes,contact_version from studio_clients where id=$1',[client])).rows[0];
    assert.deepEqual(record,{display_name:'Hayden Updated',email:'customer@example.test',company:null,phone:'+44 20 7496 0002',contact_preference:'phone',private_notes:null,contact_version:2});
    await actor(staff,id(12));
    assert.deepEqual((await db.query('select id,private_notes,phone from studio_clients where id=$1',[client])).rows, []);
    await db.exec('reset role');
    await db.query("update studio_clients set email='verified-edit@example.test' where id=$1",[client]);
    await actor(owner,id(11));
    assert.deepEqual(await update(2), { status:'stale', contact_version:null });
    await db.exec('reset role');
    const sideEffects = (await db.query('select (select count(*)::int from studio_client_memberships) as memberships, (select count(*)::int from studio_outbox) as messages')).rows[0];
    assert.deepEqual(sideEffects,{ memberships:0, messages:0 });
  } finally { await db.close(); }
});
