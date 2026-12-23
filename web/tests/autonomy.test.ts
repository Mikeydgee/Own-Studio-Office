import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002',
  customer: '10000000-0000-4000-8000-000000000003'
};

async function install(before?: string) {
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
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}'), ('${ids.customer}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  assert.ok(migrations.length, 'at least one migration');
  const versions = migrations.map((file) => file.match(/^(\d{14})_[a-z0-9_]+\.sql$/)?.[1]);
  assert.ok(versions.every(Boolean), 'migrations use Supabase CLI filenames');
  assert.equal(new Set(versions).size, versions.length, 'migration versions are unique');
  for (const file of migrations) {
    if (before && file >= before) break;
    await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  return db;
}

const sessionFor = (sub: string) =>
  `4f000000-0000-4000-8000-${createHash('sha256').update(sub).digest('hex').slice(0, 12)}`;

async function assume(db: PGlite, role: 'authenticated' | 'service_role', sub?: string, aal?: string) {
  await db.exec('reset role');
  let sessionId: string | undefined;
  if (role === 'authenticated' && aal === 'aal2' && sub) {
    sessionId = sessionFor(sub);
    await db.query("insert into auth.sessions(id,user_id,aal) select $1, u.id, 'aal2' from auth.users u where u.id = $2 on conflict (id) do nothing", [sessionId, sub]);
  }
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role, sub, aal, session_id: sessionId })]);
  await db.exec(`set role ${role}`);
}

test('answer and continue resumes only the exact question once without approving mail', async () => {
  const db = await install();
  try {
    const first = (await db.query<{ id: string }>("insert into studio_tasks(title,detail,lane,agent,status,result) values ('Kitchen','Check cabinet fit','Home','pam','review','Old draft') returning id")).rows[0].id;
    const second = (await db.query<{ id: string }>("insert into studio_tasks(title,detail,lane,agent,status) values ('Hall','Check stairs','Home','pam','review') returning id")).rows[0].id;
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const q = (await db.query<{ id: string }>("select studio_raise_task_question($1,'What is the finished ceiling height?') as id", [first])).rows[0].id;
    assert.ok(q);
    const answer = async (task: string, text: string) =>
      (await db.query<{ ok: boolean }>('select studio_answer_and_continue_task($1,$2,$3) as ok', [task, q, text])).rows[0].ok;
    assert.equal(await answer(first, '2.71 m from the measured plan'), false);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await answer(second, '2.71 m from the measured plan'), false);
    assert.equal(await answer(first, '2.71 m from the measured plan'), true);
    assert.equal(await answer(first, '3 m, duplicate submit'), false);
    assert.deepEqual((await db.query('select status,result,resume_question_id from studio_tasks where id=$1', [first])).rows,
      [{ status: 'queued', result: null, resume_question_id: q }]);
    assert.deepEqual((await db.query('select answer from studio_task_questions where id=$1', [q])).rows,
      [{ answer: '2.71 m from the measured plan' }]);
    assert.equal((await db.query('select id from studio_outbox')).rows.length, 0);
    await assume(db, 'service_role');
    assert.equal((await db.query('select id from studio_claim_task($1)', [first])).rows.length, 1);
    assert.equal((await db.query('select id from studio_claim_task($1)', [first])).rows.length, 0);
  } finally { await db.close(); }
});

test('review email requires an enabled owner and current draft revision; approved payload is immutable', async () => {
  const db = await install();
  try {
    const task = (await db.query<{ id: string; approval_revision: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status) values ('Kitchen','Review the estimate','Home','pam','review') returning id,approval_revision")).rows[0];
    const approve = async (revision: string) => (await db.query<{ outcome: string }>(
      "select studio_approve_review_email($1,$2,'Client@Example.com','Estimate','Approved words',null,'Studio Desk <desk@example.com>') as outcome", [task.id, revision])).rows[0].outcome;
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await approve(task.approval_revision), 'denied');
    await assume(db, 'service_role');
    await db.query("update studio_tasks set draft_sections='{\"missing\":[\"Ceiling height\"],\"draft\":\"Guess\"}' where id=$1", [task.id]);
    const changed = (await db.query<{ approval_revision: string }>('select approval_revision from studio_tasks where id=$1', [task.id])).rows[0].approval_revision;
    assert.notEqual(changed, task.approval_revision);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await approve(task.approval_revision), 'stale');
    assert.equal(await approve(changed), 'blocked');
    await assume(db, 'service_role');
    const ready = (await db.query<{ approval_revision: string }>("update studio_tasks set draft_sections=null where id=$1 returning approval_revision", [task.id])).rows[0].approval_revision;
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await approve(ready), 'queued');
    assert.equal(await approve(ready), 'duplicate');
    assert.deepEqual((await db.query('select recipient, subject, body, approved_by, approval_snapshot from studio_outbox')).rows, [
      { recipient: 'client@example.com', subject: 'Estimate', body: 'Approved words', approved_by: ids.owner,
        approval_snapshot: { revision: ready, recipient: 'client@example.com', subject: 'Estimate', body: 'Approved words',
          mailbox: null, sender: 'Studio Desk <desk@example.com>' } }
    ]);
    const question = (await db.query<{ id: string }>("select studio_raise_task_question($1,'Is the revised estimate final?') as id", [task.id])).rows[0].id;
    assert.ok(question);
    assert.deepEqual((await db.query('select studio_answer_task_question($1,$2) as answered', [question, 'Use the originally confirmed amount'])).rows, [{ answered: true }]);
    assert.notEqual((await db.query<{ approval_revision: string }>('select approval_revision from studio_tasks where id=$1', [task.id])).rows[0].approval_revision, ready);
    await assume(db, 'service_role');
    await assert.rejects(db.exec("update studio_outbox set recipient='another@example.com'"), /approved payload/i);
    await db.exec("update studio_outbox set status='attention'");
  } finally { await db.close(); }
});

test('firm quote and aftercare queue RPCs freeze approved content and exact source', async () => {
  const db = await install();
  try {
    const enquiry = '20000000-0000-4000-8000-000000000001';
    const quote = '20000000-0000-4000-8000-000000000002';
    await db.query('insert into studio_enquiries(enquiry_id) values ($1)', [enquiry]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.ok((await db.query(
      "select studio_create_quote_document($1,3,$2,'Client','Work','Quoted scope','[{\"description\":\"Work\",\"amount_pence\":4500}]',current_date,current_date+1,$3,$4,50) as saved",
      [quote, enquiry, 'quotes/' + enquiry + '/' + quote + '.pdf', 'a'.repeat(64)])).rows[0]);
    const followup = (await db.query<{ id: string }>(
      "select studio_create_followup('Client','client@example.com','check_in','Aftercare review',current_date) as id"
    )).rows[0].id;
    const queue = async (route: 'quote' | 'followup') => (await db.query<{ ok: boolean }>(
      'select ' + (route === 'quote' ? 'studio_queue_quote_document' : 'studio_queue_followup_message')
      + "($1,'client@example.com','Approved subject','Approved body') as ok", [route === 'quote' ? quote : followup])).rows[0].ok;
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await queue('quote'), false);
    assert.equal(await queue('followup'), false);
    await assume(db, 'service_role');
    assert.equal(await queue('quote'), false);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await queue('quote'), true);
    assert.equal(await queue('followup'), true);
    const { rows } = await db.query<{ approval_snapshot: Record<string, unknown> }>(
      "select approval_snapshot from studio_outbox order by approval_snapshot->>'kind'");
    assert.deepEqual(rows.map(row => row.approval_snapshot), [
      { kind: 'followup', sourceId: followup, recipient: 'client@example.com', subject: 'Approved subject', body: 'Approved body', mailbox: null },
      { kind: 'quote', sourceId: quote, version: 3, artifactSha256: 'a'.repeat(64),
        recipient: 'client@example.com', subject: 'Approved subject', body: 'Approved body', mailbox: null }
    ]);
    await assume(db, 'service_role');
    await assert.rejects(db.exec("update studio_outbox set body='Unreviewed change'"), /approved payload/i);
    await db.exec("update studio_outbox set status='attention'");
  } finally { await db.close(); }
});

test('changing work acceptance or evidence rotates the approval revision without changing its draft text', async () => {
  const db = await install();
  try {
    // The same column names/types as the scoped-context migration. Installing
    // them here exercises the optional integration even in this lane alone.
    await db.exec(`alter table studio_tasks
      add column if not exists work_goal text,
      add column if not exists done_when text,
      add column if not exists context_evidence_unavailable boolean not null default false,
      add column if not exists context_draft_dependencies jsonb not null default '[]'`);
    const initial = (await db.query<{ id: string; approval_revision: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status,result) values ('Kitchen','Draft the reply','Home','pam','review','Unchanged') returning id,approval_revision")).rows[0];
    let last = initial.approval_revision;
    for (const change of [
      "work_goal='Review the measured kitchen'",
      "done_when='The reviewed revision is linked'",
      'context_evidence_unavailable=true',
      "context_draft_dependencies='[{\"id\":\"fixture\",\"revision\":3}]'"
    ]) {
      const updated = (await db.query<{ approval_revision: string; result: string }>(
        `update studio_tasks set ${change} where id=$1 returning approval_revision,result`, [initial.id])).rows[0];
      assert.notEqual(updated.approval_revision, last);
      assert.equal(updated.result, 'Unchanged');
      last = updated.approval_revision;
    }
  } finally { await db.close(); }
});
