import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002',
  other: '10000000-0000-4000-8000-000000000003'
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
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}'), ('${ids.other}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff'), ($3,'staff')", [ids.owner, ids.staff, ids.other]);
  return db;
}

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string) {
  const sessionId = role === 'authenticated' && sub ? await ensureTestSession(db, sub) : null;
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal, session_id: sessionId })]);
}

test('knowledge reviews need an owner, a reject reason and real text without leaking drafts', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.staff, 'aal1');
    assert.equal((await db.query<{ doc: string | null }>(
      "select studio_create_document($1,$2,$3,$4,null) as doc",
      ['Refund policy', 'policy', 'Refunds within 14 days.', 'Agreed on 1 December.']
    )).rows[0].doc, null, 'MFA is required before creating a document');

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ doc: string | null }>(
      "select studio_create_document($1,$2,$3,$4,null) as doc",
      ['Blank policy', 'policy', '   \n\t ', 'Only whitespace.']
    )).rows[0].doc, null, 'a document body cannot be whitespace only');
    const doc = (await db.query<{ doc: string }>(
      "select studio_create_document($1,$2,$3,$4,null) as doc",
      ['Refund policy', 'policy', 'Refunds within 14 days of delivery.', 'Agreed on 1 December.']
    )).rows[0].doc;
    assert.match(doc, /^[0-9a-f-]{36}$/);
    assert.equal((await db.query("select * from studio_search_documents('')")).rows.length, 0, 'a draft is hidden from agents');

    const otherDoc = (await db.query<{ doc: string }>(
      "select studio_create_document($1,$2,$3,$4,null) as doc",
      ['Terms of business', 'terms', 'Fees are due on invoice.', 'Standard terms.']
    )).rows[0].doc;
    await assume(db, 'authenticated', ids.other, 'aal2');
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_documents where id=$1', [doc]
    )).rows[0].count, 0, 'another staff member cannot read a colleague’s draft');
    assert.equal((await db.query<{ rev: number | null }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 10 days.', 'Trying to revise someone else’s draft.']
    )).rows[0].rev, null, 'another staff member cannot revise a pending new document');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'approve','Not allowed') as ok", [otherDoc]
    )).rows[0].ok, false, 'staff cannot approve a document');

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'approve','Not allowed') as ok", [doc]
    )).rows[0].ok, false, 'the submitting staff member cannot approve their own document');
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_documents where id=$1', [doc]
    )).rows[0].count, 1, 'staff can read their own pending document');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'reject',null) as ok", [doc]
    )).rows[0].ok, false, 'rejecting without a reason is refused');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'reject','no') as ok", [doc]
    )).rows[0].ok, false, 'a one-word reject reason is refused');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'reject','  Missing the returns address.  ') as ok", [doc]
    )).rows[0].ok, true, 'the owner can reject with a reason');
    const rejected = (await db.query<{ status: string; version: number; review_note: string | null }>(
      'select status,version,review_note from studio_documents where id=$1', [doc]
    )).rows[0];
    assert.deepEqual(rejected, { status: 'rejected', version: 0, review_note: 'Missing the returns address.' });
    assert.deepEqual((await db.query<{ status: string; review_note: string | null }>(
      'select status,review_note from studio_document_revisions where document_id=$1 and revision=1', [doc]
    )).rows[0], { status: 'rejected', review_note: 'Missing the returns address.' });
    assert.equal((await db.query("select * from studio_search_documents('refund')")).rows.length, 0, 'a rejected document never reaches agents');

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ rev: number | null }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, '  \n  ', 'Trying a blank revision.']
    )).rows[0].rev, null, 'a revision body cannot be whitespace only');
    assert.equal((await db.query<{ rev: number }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 30 days of delivery.', 'Added the returns address.']
    )).rows[0].rev, 2);
    assert.equal((await db.query("select * from studio_search_documents('refund')")).rows.length, 0, 'a resubmitted draft waits for approval');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,2,'approve',null) as ok", [doc]
    )).rows[0].ok, true, 'approval keeps the note optional');
    assert.deepEqual((await db.query<{ status: string; version: number; review_note: string | null }>(
      'select status,version,review_note from studio_documents where id=$1', [doc]
    )).rows[0], { status: 'approved', version: 2, review_note: null });
    assert.deepEqual((await db.query<{ revision: number; status: string }>(
      'select revision,status from studio_document_revisions where document_id=$1 order by revision', [doc]
    )).rows, [{ revision: 1, status: 'rejected' }, { revision: 2, status: 'approved' }]);
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 30 days of delivery.', 'agents see the newly approved revision at once');

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ rev: number }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 45 days of delivery.', 'Extended again.']
    )).rows[0].rev, 3);
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 30 days of delivery.', 'agents keep the approved copy while a revision waits');
    assert.equal((await db.query<{ rev: number | null }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 60 days.', 'Second open revision.']
    )).rows[0].rev, null, 'only one revision can wait for review');
    await assume(db, 'authenticated', ids.other, 'aal2');
    assert.equal((await db.query<{ rev: number | null }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 90 days.', 'Blocked by the open revision.']
    )).rows[0].rev, null, 'another staff member is blocked while a revision waits');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,3,'reject','Too generous.') as ok", [doc]
    )).rows[0].ok, true);
    assert.deepEqual((await db.query<{ status: string; version: number; review_note: string | null }>(
      'select status,version,review_note from studio_documents where id=$1', [doc]
    )).rows[0], { status: 'approved', version: 2, review_note: 'Too generous.' }, 'a rejected revision keeps the approved copy in use');
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 30 days of delivery.');
    assert.equal((await db.query<{ rev: number }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 40 days of delivery.', 'Compromise window.']
    )).rows[0].rev, 4);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,4,'approve','Checked with the team.') as ok", [doc]
    )).rows[0].ok, true);
    assert.deepEqual((await db.query<{ revision: number; status: string }>(
      'select revision,status from studio_document_revisions where document_id=$1 order by revision', [doc]
    )).rows, [
      { revision: 1, status: 'rejected' },
      { revision: 2, status: 'superseded' },
      { revision: 3, status: 'rejected' },
      { revision: 4, status: 'approved' }
    ]);
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 40 days of delivery.');

    await assume(db, 'anon');
    await assert.rejects(db.query('select count(*) from studio_documents'));
    await assert.rejects(db.query("select studio_create_document('Anon','policy','Text','Note',null)"));
    await assume(db, 'service_role');
    assert.equal((await db.query<{ title: string }>("select title from studio_search_documents('refund')")).rows[0].title, 'Refund policy');
  } finally {
    await db.close();
  }
});
