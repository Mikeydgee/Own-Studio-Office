import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const another = '10000000-0000-4000-8000-000000000002';
const staff = '10000000-0000-4000-8000-000000000003';
const session = (user: string) => user.replace(/^1/, '5');
const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('chat action cards are owner-read only and draft edits stay owner-checked', async () => {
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
    for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, directory), 'utf8'));
    }
    for (const user of [owner, another, staff]) {
      await db.query('insert into auth.users(id, email) values ($1,$2)', [user, `user-${user.slice(-1)}@example.test`]);
      await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session(user), user]);
    }
    await db.query("insert into studio_members(user_id,role) values ($1,'owner'),($2,'owner'),($3,'staff')",
      [owner, another, staff]);

    const auth = async (role: 'authenticated' | 'service_role' | 'anon', user = owner, aal = 'aal2') => {
      await db.exec(`set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)",
        [JSON.stringify({ sub: user, aal, session_id: session(user), role })]);
    };
    const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

    const task = id(1);
    const doc = id(2);
    const draftReply = id(10);
    const docReply = id(11);
    const unusedReply = id(12);
    await auth('service_role');
    await db.query(`insert into studio_chat_messages(id,author,body,state)
      values ($1,'owner','Check the draft','sent'),($2,'michael','Your draft is ready.','sent'),($3,'michael','The policy is ready.','sent')`,
      [id(20), draftReply, docReply]);
    await db.query(`insert into studio_tasks(id,title,detail,lane,agent,status,draft_sections)
      values ($1,'Reply to Sam','Fixture detail','Studio','pam','review',$2)`, [task, JSON.stringify({
        summary: 'Reply to Sam.', nextAction: 'Check the wording.', missing: [], draft: 'Hi Sam, original words.'
      })]);
    const revisionBefore = (await one<{ approval_revision: string }>(
      'select approval_revision from studio_tasks where id=$1', [task])).approval_revision;
    await db.query(`insert into studio_documents(id,title,kind,status,version)
      values ($1,'Refund policy','policy','needs_review',0)`, [doc]);
    await db.query(`insert into studio_document_revisions(document_id,revision,body,change_note,status)
      values ($1,1,'Refund text, original words.','Clearer steps','needs_review')`, [doc]);
    await db.query(`insert into studio_robin_chat_actions(reply_id,owner_id,task_id,choices)
      values ($1,$2,$3,'["Yes","No"]'::jsonb)`, [draftReply, owner, task]);
    await db.query('insert into studio_robin_chat_actions(reply_id,owner_id,document_id) values ($1,$2,$3)',
      [docReply, owner, doc]);

    // A card with no record and no options, or a blank option, cannot be stored.
    await assert.rejects(() => db.query('insert into studio_robin_chat_actions(reply_id,owner_id) values ($1,$2)',
      [unusedReply, owner]));
    await assert.rejects(() => db.query(`insert into studio_robin_chat_actions(reply_id,owner_id,choices)
      values ($1,$2,'[""]'::jsonb)`, [unusedReply, owner]));

    // The browser role reads the card columns only, and anon reads nothing.
    await auth('authenticated', owner);
    assert.equal((await db.query('select reply_id, task_id, document_id, choices, state, resolution from studio_robin_chat_actions')).rows.length, 2);
    await assert.rejects(() => db.query('select owner_id from studio_robin_chat_actions'));
    await assert.rejects(() => db.query('select * from studio_robin_chat_actions'));
    await auth('anon');
    await assert.rejects(() => db.query('select reply_id from studio_robin_chat_actions'));

    // Only the active owner with MFA sees their own cards.
    await auth('authenticated', owner);
    await auth('authenticated', another);
    assert.equal((await db.query('select reply_id from studio_robin_chat_actions')).rows.length, 0);
    await auth('authenticated', staff);
    assert.equal((await db.query('select reply_id from studio_robin_chat_actions')).rows.length, 0);
    await auth('authenticated', owner, 'aal1');
    assert.equal((await db.query('select reply_id from studio_robin_chat_actions')).rows.length, 0);

    await auth('authenticated', owner);
    await assert.rejects(() => db.query("update studio_robin_chat_actions set state='done' where reply_id=$1", [draftReply]));
    await assert.rejects(() => db.query(`insert into studio_robin_chat_actions(reply_id,owner_id,choices)
      values ($1,$2,'["Yes"]'::jsonb)`, [unusedReply, owner]));

    const saveTask = async (reply = draftReply, body = 'Hi Sam, edited words.') =>
      (await one<{ ok: boolean }>('select public.studio_robin_save_task_draft($1,$2) as ok', [reply, body])).ok;
    const taskRow = async () => one<{
      draft_sections: { draft: string; summary: string; nextAction: string }; status: string; approval_revision: string;
    }>('select draft_sections, status, approval_revision from studio_tasks where id=$1', [task]);

    // Another owner, staff, a missing MFA claim, the wrong card and a blank body all fail.
    await auth('authenticated', another);
    assert.equal(await saveTask(), false);
    await auth('authenticated', staff);
    assert.equal(await saveTask(), false);
    await auth('authenticated', owner, 'aal1');
    assert.equal(await saveTask(), false);
    await auth('authenticated', owner);
    assert.equal(await saveTask(docReply), false);
    assert.equal(await saveTask(unusedReply), false);
    assert.equal(await saveTask(draftReply, '   '), false);
    assert.equal((await taskRow()).draft_sections.draft, 'Hi Sam, original words.');

    // The owner edits the draft words only; status and the other sections stay.
    // The task's own trigger moves the approval revision, so an older approval form is stale.
    assert.equal(await saveTask(), true);
    const edited = await taskRow();
    assert.equal(edited.draft_sections.draft, 'Hi Sam, edited words.');
    assert.equal(edited.draft_sections.summary, 'Reply to Sam.');
    assert.equal(edited.draft_sections.nextAction, 'Check the wording.');
    assert.equal(edited.status, 'review');
    assert.notEqual(edited.approval_revision, revisionBefore);

    // A card put aside for later can still be edited; a closed card cannot.
    await auth('service_role');
    await db.query("update studio_robin_chat_actions set state='later' where reply_id=$1", [draftReply]);
    await auth('authenticated', owner);
    assert.equal(await saveTask(draftReply, 'Hi Sam, edited after later.'), true);
    assert.equal((await taskRow()).draft_sections.draft, 'Hi Sam, edited after later.');
    await auth('service_role');
    await db.query("update studio_robin_chat_actions set state='done', resolution='Marked complete.' where reply_id=$1", [draftReply]);
    await auth('authenticated', owner);
    assert.equal(await saveTask(draftReply, 'Hi Sam, too late.'), false);
    assert.equal((await taskRow()).draft_sections.draft, 'Hi Sam, edited after later.');

    const saveDoc = async (body = 'Refund text, edited words.') =>
      (await one<{ ok: boolean }>('select public.studio_robin_save_document_draft($1,$2) as ok', [docReply, body])).ok;
    await auth('authenticated', staff);
    assert.equal(await saveDoc(), false);
    await auth('authenticated', owner);
    assert.equal(await saveDoc('   '), false);
    // A card for a task cannot be used to edit a document, and the reverse is true too.
    assert.equal((await one<{ ok: boolean }>('select public.studio_robin_save_document_draft($1,$2) as ok',
      [draftReply, 'Refund text, wrong card.'])).ok, false);
    assert.equal((await one<{ ok: boolean }>('select public.studio_robin_save_task_draft($1,$2) as ok',
      [docReply, 'Task text, wrong card.'])).ok, false);
    assert.equal((await one<{ body: string }>(
      'select body from studio_document_revisions where document_id=$1 and revision=1', [doc])).body, 'Refund text, original words.');
    assert.equal(await saveDoc(), true);
    const revision = await one<{ body: string; revision: number; change_note: string; status: string }>(
      'select body, revision, change_note, status from studio_document_revisions where document_id=$1 and revision=1', [doc]);
    assert.deepEqual(revision, {
      body: 'Refund text, edited words.', revision: 1, change_note: 'Clearer steps', status: 'needs_review'
    });

    // Once the revision is approved, a late edit from the card is refused.
    await auth('service_role');
    await db.query("update studio_document_revisions set status='approved' where document_id=$1 and revision=1", [doc]);
    await auth('authenticated', owner);
    assert.equal(await saveDoc('Refund text, late edit.'), false);
    assert.equal((await one<{ body: string }>(
      'select body from studio_document_revisions where document_id=$1 and revision=1', [doc])).body, 'Refund text, edited words.');

    // Removing a reply removes its card.
    await auth('service_role');
    await db.query('delete from studio_chat_messages where id=$1', [draftReply]);
    assert.equal((await one<{ count: number }>(
      'select count(*)::int as count from studio_robin_chat_actions where owner_id=$1', [owner])).count, 1);
  } finally {
    await db.close();
  }
});
