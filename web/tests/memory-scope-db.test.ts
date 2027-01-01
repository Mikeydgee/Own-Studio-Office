import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ownerA = '10000000-0000-4000-8000-000000000001';
const ownerB = '10000000-0000-4000-8000-000000000002';

test('the memory scope migration seeds the latest owner chat once and blocks changes', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key);
      create table public.studio_members (
        user_id uuid primary key references auth.users(id) on delete cascade,
        role text not null,
        enabled boolean not null default true
      );
      create table public.studio_chat_messages (
        id uuid primary key default gen_random_uuid(),
        author text not null,
        owner_user_id uuid,
        created_at timestamptz not null default now()
      );
      grant usage on schema public to service_role;
      insert into auth.users values ('${ownerA}'), ('${ownerB}');
      insert into public.studio_members values ('${ownerA}','owner',true), ('${ownerB}','owner',true);
      insert into public.studio_chat_messages(author, owner_user_id, created_at) values
        ('owner', '${ownerA}', '2027-01-01T10:00:00Z'),
        ('owner', '${ownerB}', '2027-01-01T11:00:00Z');
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20270101120000_memory_scope.sql', import.meta.url), 'utf8'));
    const rows = (await db.query<{ owner_user_id: string }>('select owner_user_id from public.studio_memory_scope')).rows;
    assert.deepEqual(rows, [{ owner_user_id: ownerB }]);

    await db.exec('set role service_role');
    await assert.rejects(db.query(
      'insert into public.studio_memory_scope(singleton, owner_user_id) values (true, $1)', [ownerA]
    ), /duplicate key|unique/i);
    await assert.rejects(db.query(
      'update public.studio_memory_scope set owner_user_id = $1', [ownerA]
    ), /permission denied|denied/i);
    await assert.rejects(db.query('delete from public.studio_memory_scope'), /permission denied|denied/i);
    await db.exec('reset role');

    await assert.rejects(db.query(
      'insert into public.studio_memory_scope(singleton, owner_user_id) values (false, $1)', [ownerA]
    ), /check constraint|violates/i);
  } finally {
    await db.close();
  }
});
