import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000011',
  staff: '10000000-0000-4000-8000-000000000012',
  staff2: '10000000-0000-4000-8000-000000000013'
};

async function financeDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (id uuid primary key);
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
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}'), ('${ids.staff2}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query(
    "insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff'), ($3,'staff')",
    [ids.owner, ids.staff, ids.staff2]
  );
  return db;
}

async function assume(db: PGlite, role: 'anon' | 'service_role' | 'authenticated', sub?: string, aal = 'aal2') {
  if (role === 'authenticated') {
    const sessionId = await ensureTestSession(db, sub);
    await db.exec('set role authenticated');
    await db.query('select set_config($1, $2, false)', ['request.jwt.claims', JSON.stringify({ sub, aal, session_id: sessionId })]);
    return;
  }
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', '', false)");
}

async function submit(db: PGlite, reference: string, status: 'committed' | 'invoiced') {
  return (await db.query<{ id: string | null }>(
    "select studio_submit_expense(null::uuid, null::uuid, null::uuid, 'Courier', $1, 'delivery', '2020-01-15'::date, 5000, 0, $2, null, null) as id",
    [reference, status]
  )).rows[0].id;
}

test('receipt links can be added by the submitter or owner and stay locked for others', async () => {
  const db = await financeDatabase();
  try {
    await assume(db, 'authenticated', ids.staff);
    const row = await submit(db, 'INV-3', 'invoiced');
    assert.ok(row);
    const later = await submit(db, 'INV-4', 'committed');
    assert.ok(later);

    // Bad links and stale versions are refused.
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 1, 'http://example.com/receipt') as ok", [row]
    )).rows[0], { ok: false });
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 2, 'https://example.com/receipt') as ok", [row]
    )).rows[0], { ok: false });

    // The submitter can add a receipt link to their own row.
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 1, ' https://example.com/staff-receipt ') as ok", [row]
    )).rows[0], { ok: true });
    let state = (await db.query<{ receipt_url: string | null; version: number }>(
      'select receipt_url, version from studio_expenses where id=$1', [row]
    )).rows[0];
    assert.deepEqual(state, { receipt_url: 'https://example.com/staff-receipt', version: 2 });

    // Another staff member cannot read the row or change its receipt link.
    await assume(db, 'authenticated', ids.staff2);
    assert.equal((await db.query('select id from studio_expenses where id=$1', [row])).rows.length, 0);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 2, 'https://example.com/other') as ok", [row]
    )).rows[0], { ok: false });

    // Staff still cannot record payment or void.
    await assume(db, 'authenticated', ids.staff);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_mark_paid($1::uuid, 2, '2020-01-20'::date) as ok", [row]
    )).rows[0], { ok: false });
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_void($1::uuid, 2, 'Mistake') as ok", [row]
    )).rows[0], { ok: false });

    // The owner can edit any receipt link and can settle the row.
    await assume(db, 'authenticated', ids.owner);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 2, 'https://example.com/owner-fix') as ok", [row]
    )).rows[0], { ok: true });
    state = (await db.query<{ receipt_url: string | null; version: number }>(
      'select receipt_url, version from studio_expenses where id=$1', [row]
    )).rows[0];
    assert.deepEqual(state, { receipt_url: 'https://example.com/owner-fix', version: 3 });
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_mark_paid($1::uuid, 3, '2020-01-20'::date) as ok", [row]
    )).rows[0], { ok: true });

    // Staff cannot change the receipt on an owner-submitted row.
    const ownerRow = await submit(db, 'INV-OWNER', 'committed');
    assert.ok(ownerRow);
    await assume(db, 'authenticated', ids.staff);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 1, 'https://example.com/not-mine') as ok", [ownerRow]
    )).rows[0], { ok: false });

    // Voided rows keep their frozen receipt link.
    await assume(db, 'authenticated', ids.owner);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_void($1::uuid, 4, 'Duplicate') as ok", [row]
    )).rows[0], { ok: true });
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 5, 'https://example.com/after-void') as ok", [row]
    )).rows[0], { ok: false });

    // A disabled member loses the receipt action on their own row.
    await assume(db, 'service_role');
    await db.query('update studio_members set enabled=false where user_id=$1', [ids.staff]);
    await assume(db, 'authenticated', ids.staff);
    assert.equal((await db.query('select id from studio_expenses where id=$1', [later])).rows.length, 0);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_expense_set_receipt($1::uuid, 1, 'https://example.com/disabled') as ok", [later]
    )).rows[0], { ok: false });

    // Anonymous visitors cannot call the function at all.
    await assume(db, 'anon');
    await assert.rejects(
      () => db.query("select studio_expense_set_receipt($1::uuid, 1, 'https://example.com/anon')", [later]),
      /permission denied/
    );
  } finally {
    await db.close();
  }
});
