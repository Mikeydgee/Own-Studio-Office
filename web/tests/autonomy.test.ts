import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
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
  const sessionId = role === 'authenticated' && sub ? await ensureTestSession(db, sub) : null;
  await db.exec('reset role');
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

test('a chat task that asks for details in a handoff gets a question card and resumes on the answer', async () => {
  const db = await install();
  try {
    const reply = '30000000-0000-4000-8000-000000000001';
    const source = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Set up the project 30 Clumber Court','Create a new project','Studio','meredith','done',$1,$2) returning id`,
      [`chat:${reply}`, JSON.stringify({
        summary: 'New project setup is held for missing facts.', nextAction: 'Ask John for the missing facts.', draft: '',
        missing: [
          "Client's full name and contact details (holds up project record creation).",
          'Full project address including postcode (holds up site verification and planning checks).',
          "Client's full name and contact details (holds up project record creation).",
          'Full project address including postcode — holds planning checks.'
        ]
      })])).rows[0].id;
    // The owner who sent the chat message is the card owner.
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply, ids.owner]);
    const relay = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref)
       values ('New project setup: 30 Clumber Court','Handoff from Meredith to Michael.','Studio','michael','review','handoff') returning id`
    )).rows[0].id;
    await db.query(`insert into studio_handoffs(chain_id,source_task_id,task_id,hop,from_agent,to_agent,subject,message,payload,status)
      values (gen_random_uuid(),$1,$2,1,'meredith','michael','New project setup: 30 Clumber Court',
        'Please confirm the client''s full name, full address with postcode, and whether the property is listed or in a conservation area.','{}'::jsonb,'accepted')`,
      [source, relay]);
    const message = (await db.query<{ id: string }>(
      `insert into studio_chat_messages(author,body,state,needs_input,task_id)
       values ('michael','Meredith''s handoff asks for the client name and address.','sent',true,$1) returning id`, [relay]
    )).rows[0].id;

    await assume(db, 'service_role');
    const stage = async (task: string, msg: string) => (await db.query<{ ok: boolean }>(
      'select studio_stage_handoff_question($1,$2) as ok', [task, msg])).rows[0].ok;
    assert.equal(await stage(relay, message), true);
    // A second run for the same note changes nothing.
    assert.equal(await stage(relay, message), false);
    const card = (await db.query<{ kind: string; agent: string; title: string; fields: unknown; state: string; task_id: string; question_id: string }>(
      'select kind,agent,title,fields,state,task_id,question_id from studio_robin_chat_requests where reply_id=$1', [message])).rows[0];
    assert.equal(card.kind, 'question');
    assert.equal(card.agent, 'meredith');
    assert.equal(card.title, 'Set up the project 30 Clumber Court');
    assert.equal(card.state, 'open');
    assert.equal(card.task_id, source);
    assert.deepEqual((card.fields as { key: string; label: string; required: boolean; multiline: boolean }[]).map((f) => [f.key, f.label, f.required, f.multiline]), [
      ['fact_1', "Client's full name and contact details", true, false],
      ['fact_2', 'Full project address including postcode', true, false]
    ]);
    const question = (await db.query<{ task_id: string; asked_by: string; question: string; status: string }>(
      'select task_id,asked_by,question,status from studio_task_questions where id=$1', [card.question_id])).rows[0];
    assert.deepEqual(question, {
      task_id: source, asked_by: 'meredith', status: 'waiting',
      question: "Please confirm the client's full name, full address with postcode, and whether the property is listed or in a conservation area."
    });

    // The owner answers: the task is queued with the question, the relay closes
    // and the handoff chain is free for the continued task.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const answer = async () => (await db.query<{ ok: boolean }>(
      'select studio_answer_and_continue_task($1,$2,$3) as ok',
      [source, card.question_id, "Client's full name and contact details: Test Client\nFull project address including postcode: 30 Clumber Court"])).rows[0].ok;
    assert.equal(await answer(), true);
    assert.equal(await answer(), false);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select status,result,draft_sections,resume_question_id from studio_tasks where id=$1', [source])).rows, [
      { status: 'queued', result: null, draft_sections: null, resume_question_id: card.question_id }
    ]);
    assert.deepEqual((await db.query(
      'select q.status as status, r.status as relay_status from studio_task_questions q, studio_tasks r where q.id=$1 and r.id=$2',
      [card.question_id, relay])).rows, [{ status: 'answered', relay_status: 'done' }]);
    assert.equal((await db.query<{ completed: boolean }>(
      "select bool_and(status='completed' and completed_at is not null) as completed from studio_handoffs where source_task_id=$1", [source])).rows[0].completed, true);
    assert.equal((await db.query<{ id: string }>('select id from studio_claim_task($1)', [source])).rows.length, 1);

    // A closed task that did not start in chat still needs a manual reopen.
    const closed = (await db.query<{ id: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status,result) values ('Other','Done work','Studio','pam','done','Closed step') returning id")).rows[0].id;
    const otherQuestion = (await db.query<{ id: string }>(
      "insert into studio_task_questions(task_id,asked_by,question) values ($1,'pam','What is the finish?') returning id", [closed])).rows[0].id;
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_answer_and_continue_task($1,$2,$3) as ok', [closed, otherQuestion, 'Oak'])).rows[0].ok, false);
  } finally { await db.close(); }
});

test('a chat task that ends with missing facts gets a question card and resumes on the answer', async () => {
  const db = await install();
  try {
    const reply = '40000000-0000-4000-8000-000000000001';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply, ids.owner]);
    const task = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Set up the project 30 Clumber Court','Create a new project','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply}`, JSON.stringify({
        summary: 'John confirmed the client and address. A measured survey is still needed.',
        nextAction: 'Ask John to commission a measured survey.', draft: '',
        missing: [
          'Measured survey of finished floor-to-ceiling height and ceiling obstructions — holds up dimensioned design, fitted joinery and compliance checks.',
          'Confirmation that the party wall agreement (if any) has been checked — holds up fixing joinery to any shared wall.'
        ]
      })])).rows[0].id;

    await assume(db, 'service_role');
    const stage = async (taskId: string, message: string | null, body: string | null, question: string | null) =>
      (await db.query<{ id: string | null }>(
        'select studio_stage_chat_task_question($1,$2,$3,$4) as id', [taskId, message, body, question])).rows[0].id;
    const message = await stage(task, null, 'John, a measured survey is still needed before the design can continue.', 'Meredith needs more details before this task can continue.');
    assert.ok(message);
    // A second run for the same task adds no note, question or card.
    assert.equal(await stage(task, null, 'Duplicate note', 'Duplicate question for the task.'), null);
    assert.deepEqual((await db.query('select author,body,state,needs_input,task_id from studio_chat_messages where id=$1', [message])).rows, [
      { author: 'michael', body: 'John, a measured survey is still needed before the design can continue.',
        state: 'sent', needs_input: true, task_id: null }
    ]);
    const card = (await db.query<{ kind: string; agent: string; title: string; fields: { key: string; label: string }[]; state: string; task_id: string; question_id: string; owner_id: string }>(
      'select kind,agent,title,fields,state,task_id,question_id,owner_id from studio_robin_chat_requests where reply_id=$1', [message])).rows[0];
    assert.equal(card.kind, 'question');
    assert.equal(card.agent, 'meredith');
    assert.equal(card.title, 'Set up the project 30 Clumber Court');
    assert.equal(card.state, 'open');
    assert.equal(card.task_id, task);
    assert.equal(card.owner_id, ids.owner);
    assert.deepEqual(card.fields.map((f) => [f.key, f.label]), [
      ['fact_1', 'Measured survey of finished floor-to-ceiling height and ceiling obstructions'],
      ['fact_2', 'Confirmation that the party wall agreement (if any) has been checked']
    ]);
    assert.deepEqual((await db.query('select task_id,asked_by,question,status from studio_task_questions where id=$1', [card.question_id])).rows, [
      { task_id: task, asked_by: 'meredith', status: 'waiting',
        question: 'Meredith needs more details before this task can continue.' }
    ]);

    // The owner answers: the task is queued with the question so it continues.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const answer = async () => (await db.query<{ ok: boolean }>(
      'select studio_answer_and_continue_task($1,$2,$3) as ok',
      [task, card.question_id, 'Measured survey of finished floor-to-ceiling height and ceiling obstructions: 2.6 m\nConfirmation that the party wall agreement (if any) has been checked: Yes'])).rows[0].ok;
    assert.equal(await answer(), true);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select status,resume_question_id from studio_tasks where id=$1', [task])).rows,
      [{ status: 'queued', resume_question_id: card.question_id }]);

    // Michael's own chat task: the card sits on the note he delivered, and no second note is added.
    const reply2 = '40000000-0000-4000-8000-000000000002';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply2, ids.owner]);
    const michaels = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Plan the studio open day','Answer John''s question','Studio','michael','review',$1,$2) returning id`,
      [`chat:${reply2}`, JSON.stringify({
        summary: 'Two choices are still open.', nextAction: 'Ask John which date works.', draft: '',
        missing: ['Preferred date for the studio open day (holds up booking the room).']
      })])).rows[0].id;
    const delivered = (await db.query<{ id: string }>(
      `insert into studio_chat_messages(author,body,state,needs_input,task_id)
       values ('michael','Which date suits you for the studio open day?','sent',true,$1) returning id`, [michaels])).rows[0].id;
    const messagesBefore = (await db.query('select id from studio_chat_messages')).rows.length;
    assert.equal(await stage(michaels, delivered, null, 'Robin Banks needs more details before this task can continue.'), delivered);
    assert.equal((await db.query('select id from studio_chat_messages')).rows.length, messagesBefore);
    const second = (await db.query<{ agent: string; fields: { key: string; label: string }[]; question: string; question_id: string }>(
      `select r.agent, r.fields, q.question, q.id as question_id from studio_robin_chat_requests r
       join studio_task_questions q on q.id = r.question_id where r.reply_id=$1`, [delivered])).rows[0];
    assert.equal(second.agent, 'michael');
    assert.deepEqual(second.fields.map((f) => [f.key, f.label]), [['fact_1', 'Preferred date for the studio open day']]);
    assert.equal(second.question, 'Robin Banks needs more details before this task can continue.');
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_answer_and_continue_task($1,$2,$3) as ok', [michaels, second.question_id, 'Preferred date for the studio open day: 12 March'])).rows[0].ok, true);

    // A task that did not start in chat gets no card, and another task's note is not reused.
    await assume(db, 'service_role');
    const other = (await db.query<{ id: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status) values ('Other','Done work','Studio','pam','review') returning id")).rows[0].id;
    await db.query('update studio_tasks set draft_sections=$2 where id=$1', [other, JSON.stringify({ missing: ['What is the finish?'] })]);
    assert.equal(await stage(other, null, 'Note for a non-chat task.', 'Pam needs more details before this task can continue.'), null);
    const reply3 = '40000000-0000-4000-8000-000000000003';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply3, ids.owner]);
    const unrelated = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Another chat task','More work','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply3}`, JSON.stringify({ missing: ['Which room is included?'] })])).rows[0].id;
    assert.equal(await stage(unrelated, delivered, 'Should not attach to the other task.', 'Meredith needs more details before this task can continue.'), null);
  } finally { await db.close(); }
});

test('a continued chat task that needs nothing more posts its outcome in the chat once', async () => {
  const db = await install();
  try {
    const reply = '50000000-0000-4000-8000-000000000001';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply, ids.owner]);
    const task = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Set up the project 30 Clumber Court','Create a new project','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply}`, JSON.stringify({
        summary: 'Project record for 30 Clumber Court can be created: Test Client, freehold, not listed.',
        nextAction: 'Create the project record and hold dimensioned design until the survey.', draft: '', missing: []
      })])).rows[0].id;
    const answered = async (question: string, answer: string) => (await db.query<{ id: string }>(
      `insert into studio_task_questions(task_id,asked_by,question,status,answer,answered_at)
       values ($1,'meredith',$2,'answered',$3,now()) returning id`, [task, question, answer])).rows[0].id;
    const first = await answered('Please confirm the client and address.', 'Client: Test Client');
    await db.query('update studio_tasks set resume_question_id=$2 where id=$1', [task, first]);

    await assume(db, 'service_role');
    assert.equal((await db.query<{ rowsecurity: boolean }>(
      "select rowsecurity from pg_tables where schemaname='public' and tablename='studio_chat_task_outcomes'")).rows[0].rowsecurity, true);
    const post = async (taskId: string, body: string | null) => (await db.query<{ id: string | null }>(
      'select studio_stage_chat_task_outcome($1,$2) as id', [taskId, body])).rows[0].id;
    const message = await post(task, null);
    assert.ok(message);
    assert.deepEqual((await db.query('select author,body,state,needs_input,task_id from studio_chat_messages where id=$1', [message])).rows, [{
      author: 'michael',
      body: 'Project record for 30 Clumber Court can be created: Test Client, freehold, not listed.\n\nCreate the project record and hold dimensioned design until the survey.',
      state: 'sent', needs_input: false, task_id: null
    }]);
    // A retry for the same answered round adds no second note.
    assert.equal(await post(task, 'Duplicate outcome'), null);
    assert.equal((await db.query<{ count: number }>("select count(*)::int as count from studio_chat_messages where author='michael'")).rows[0].count, 2);

    // A later answered round posts its own outcome.
    const second = await answered('What is the survey date?', '8 January');
    await db.query('update studio_tasks set resume_question_id=$2 where id=$1', [task, second]);
    assert.ok(await post(task, 'Survey booked for 8 January.'));

    // Nothing is posted while a fact, an assumption, a held draft or a customer draft is open.
    const open = async (patch: Record<string, unknown>) => {
      await db.query('update studio_tasks set draft_sections=$2 where id=$1', [task, JSON.stringify({
        summary: 'Checked.', nextAction: 'Continue.', draft: '', missing: [], ...patch
      })]);
      return post(task, null);
    };
    assert.equal(await open({ missing: ['Ceiling height'] }), null);
    assert.equal(await open({ assumptions: [{ statement: '2.4 m ceiling', verify: 'Measure', affects: 'Joinery' }] }), null);
    assert.equal(await open({ heldForVerification: true }), null);
    assert.equal(await open({ draft: 'Dear client, here is your estimate.' }), null);

    // A fresh chat task that needs nothing more posts its own outcome once.
    await open({});
    const reply2 = '50000000-0000-4000-8000-000000000002';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply2, ids.owner]);
    const fresh = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Another chat task','More work','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply2}`, JSON.stringify({ summary: 'Done.', nextAction: 'Close.', draft: '', missing: [] })])).rows[0].id;
    assert.ok(await post(fresh, 'Done.'));
    assert.equal(await post(fresh, 'Done again.'), null);
    // A fresh chat task that already delivered its own note to the chat adds no second note.
    const replyFresh = '50000000-0000-4000-8000-000000000003';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [replyFresh, ids.owner]);
    const noted = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Noted chat task','More work','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${replyFresh}`, JSON.stringify({ summary: 'Done.', nextAction: 'Close.', draft: '', missing: [] })])).rows[0].id;
    await db.query(`insert into studio_chat_messages(author,body,state,needs_input,task_id)
      values ('michael','Here is the update.','sent',true,$1)`, [noted]);
    assert.equal(await post(noted, 'Done.'), null);

    // A waiting question on the task blocks the outcome note.
    const third = await answered('When is the survey?', '8 January');
    await db.query('update studio_tasks set resume_question_id=$2 where id=$1', [task, third]);
    await db.query("insert into studio_task_questions(task_id,asked_by,question) values ($1,'meredith','What is the finish?')", [task]);
    assert.equal(await post(task, null), null);
  } finally { await db.close(); }
});

test('a question card answer saves one confirmed fact for each field on the task', async () => {
  const db = await install();
  try {
    const reply = '60000000-0000-4000-8000-000000000001';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply, ids.owner]);
    const task = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Set up the project 30 Clumber Court','Create a new project','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply}`, JSON.stringify({ summary: 'Needs details.', nextAction: 'Ask John.', draft: '', missing: [
        'Full project address including postcode — holds up the project record.',
        "Client's full name and contact details — holds up the project record."
      ] })])).rows[0].id;
    await assume(db, 'service_role');
    const stage = async () => (await db.query<{ id: string | null }>(
      'select studio_stage_chat_task_question($1,$2,$3,$4) as id',
      [task, null, 'John, I need two details.', 'Meredith needs more details before this task can continue.'])).rows[0].id;
    const message = await stage();
    assert.ok(message);
    const questionOf = async (replyId: string) => (await db.query<{ question_id: string }>(
      'select question_id from studio_robin_chat_requests where reply_id=$1', [replyId])).rows[0].question_id;
    const firstQuestion = await questionOf(message!);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const answer = async (question: string, text: string) => (await db.query<{ ok: boolean }>(
      'select studio_answer_and_continue_task($1,$2,$3) as ok', [task, question, text])).rows[0].ok;
    assert.equal(await answer(firstQuestion,
      "Full project address including postcode: 30 Clumber Court, The Park Estate, Nottingham NG1 5AA\nClient's full name and contact details: Test Client — test.client@example.com"), true);
    await assume(db, 'service_role');
    type Fact = { label: string; value: string; question_id: string; confirmed_at: string };
    const factsOf = async (taskId: string) => (await db.query<{ confirmed_facts: Fact[] }>(
      'select confirmed_facts from studio_tasks where id=$1', [taskId])).rows[0].confirmed_facts;
    const firstFacts = await factsOf(task!);
    assert.deepEqual(firstFacts.map(({ label, value, question_id }) => ({ label, value, question_id })), [
      { label: 'Full project address including postcode', value: '30 Clumber Court, The Park Estate, Nottingham NG1 5AA', question_id: firstQuestion },
      { label: "Client's full name and contact details", value: 'Test Client — test.client@example.com', question_id: firstQuestion }
    ]);
    assert.ok(firstFacts.every((fact) => typeof fact.confirmed_at === 'string' && fact.confirmed_at.length > 0));

    // The answer queued the task and cleared its draft, not its facts.
    assert.deepEqual((await db.query('select status,resume_question_id,draft_sections from studio_tasks where id=$1', [task])).rows,
      [{ status: 'queued', resume_question_id: firstQuestion, draft_sections: null }]);

    // A second card replaces the address value and keeps the list without a duplicate label.
    await db.query('update studio_tasks set status=$2, draft_sections=$3 where id=$1', [task, 'review', JSON.stringify({
      summary: 'Needs one correction.', nextAction: 'Ask John.', draft: '', missing: ['Full project address including postcode']
    })]);
    const next = await stage();
    assert.ok(next);
    const nextQuestion = await questionOf(next!);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await answer(nextQuestion, 'Full project address including postcode: 30 Clumber Court, The Park Estate, Nottingham NG1 5AA, United Kingdom'), true);
    await assume(db, 'service_role');
    assert.deepEqual((await factsOf(task!)).map(({ label, value, question_id }) => ({ label, value, question_id })), [
      { label: "Client's full name and contact details", value: 'Test Client — test.client@example.com', question_id: firstQuestion },
      { label: 'Full project address including postcode', value: '30 Clumber Court, The Park Estate, Nottingham NG1 5AA, United Kingdom', question_id: nextQuestion }
    ]);
  } finally { await db.close(); }
});

test('a plain answer box adds no fact, and a saved answer without continuing still keeps card facts', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const task = (await db.query<{ id: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status) values ('Kitchen measurements','Check the kitchen','Home','pam','review') returning id")).rows[0].id;
    const reply = '60000000-0000-4000-8000-000000000002';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Which finish?','sent',$2)`, [reply, ids.owner]);
    const plainQuestion = (await db.query<{ id: string }>(
      "insert into studio_task_questions(task_id,asked_by,question) values ($1,'pam','What is the finish?') returning id", [task])).rows[0].id;
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,agent,title,fields,state,task_id,question_id)
      values ($1,$2,'question','pam','Kitchen measurements',$3,'open',$4,$5)`,
      [reply, ids.owner, JSON.stringify([{ key: 'answer', label: 'Your answer', required: true, multiline: true }]), task, plainQuestion]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>('select studio_answer_task_question($1,$2) as ok', [plainQuestion, '2.6 m'])).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select confirmed_facts from studio_tasks where id=$1', [task])).rows, [{ confirmed_facts: [] }]);

    // A card with fact fields on a task with a project saves its facts with the answer.
    const project = (await db.query<{ id: string }>(
      "insert into studio_projects(title,project_type) values ('Kitchen','Residential') returning id")).rows[0].id;
    await db.query('update studio_tasks set project_id=$2 where id=$1', [task, project]);
    const cardQuestion = (await db.query<{ id: string }>(
      "insert into studio_task_questions(task_id,asked_by,question) values ($1,'pam','Tell me the scope.') returning id", [task])).rows[0].id;
    const reply2 = '60000000-0000-4000-8000-000000000003';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me the scope.','sent',$2)`, [reply2, ids.owner]);
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,agent,title,fields,state,task_id,question_id)
      values ($1,$2,'question','pam','Kitchen measurements',$3,'open',$4,$5)`,
      [reply2, ids.owner, JSON.stringify([
        { key: 'fact_1', label: 'Scope of the work', required: true, multiline: false },
        { key: 'fact_2', label: 'Rooms in scope', required: true, multiline: false }
      ]), task, cardQuestion]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>('select studio_answer_task_question($1,$2) as ok',
      [cardQuestion, 'Scope of the work: Full kitchen redesign\nRooms in scope: Kitchen\nDining room'])).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query<{ confirmed_facts: { label: string; value: string }[] }>(
      'select confirmed_facts from studio_tasks where id=$1', [task])).rows[0].confirmed_facts.map(({ label, value }) => ({ label, value })), [
      { label: 'Scope of the work', value: 'Full kitchen redesign' },
      { label: 'Rooms in scope', value: 'Kitchen\nDining room' }
    ]);
  } finally { await db.close(); }
});

test('chat task follow-ups close answered cards, count rounds, add the next step and alert on a failed outcome', async () => {
  const db = await install();
  try {
    const reply = '70000000-0000-4000-8000-000000000001';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply, ids.owner]);
    const task = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Set up the project 30 Clumber Court','Create a new project','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply}`, JSON.stringify({ summary: 'Needs one fact.', nextAction: 'Ask John.', draft: '', missing: [
        'Client name; Full project address with postcode — holds up the record.'
      ] })])).rows[0].id;
    await assume(db, 'service_role');
    const stage = async (message: string | null, body: string | null) => (await db.query<{ id: string | null }>(
      'select studio_stage_chat_task_question($1,$2,$3,$4) as id',
      [task, message, body, 'Meredith needs more details before this task can continue.'])).rows[0].id;
    const firstMessage = await stage(null, 'John, I need two details.');
    assert.ok(firstMessage);
    const firstCard = (await db.query<{ fields: { key: string; label: string }[]; question_id: string; state: string }>(
      'select fields,question_id,state from studio_robin_chat_requests where reply_id=$1', [firstMessage])).rows[0];
    // One paragraph with two facts becomes two short fields.
    assert.deepEqual(firstCard.fields.map((f) => [f.key, f.label]), [
      ['fact_1', 'Client name'], ['fact_2', 'Full project address with postcode']
    ]);
    // Answering the card question closes the open card and counts the round.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_answer_and_continue_task($1,$2,$3) as ok',
      [task, firstCard.question_id, 'Client name: Test Client\nFull project address with postcode: NG1 5AA'])).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select state,resolution from studio_robin_chat_requests where reply_id=$1', [firstMessage])).rows,
      [{ state: 'done', resolution: 'Question answered.' }]);
    assert.equal((await db.query<{ answered_rounds: number }>('select answered_rounds from studio_tasks where id=$1', [task])).rows[0].answered_rounds, 1);

    // A newer question card replaces an open one; the earlier card stays closed.
    await db.query("update studio_tasks set status='review', resume_question_id=null where id=$1", [task]);
    await db.query("update studio_robin_chat_requests set state='open', resolution=null where reply_id=$1", [firstMessage]);
    const secondQuestion = (await db.query<{ id: string }>(
      "insert into studio_task_questions(task_id,asked_by,question) values ($1,'meredith','Which room is included?') returning id", [task])).rows[0].id;
    const nextReply = '70000000-0000-4000-8000-000000000002';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','One more detail.','sent',$2)`, [nextReply, ids.owner]);
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,agent,title,fields,state,task_id,question_id)
      values ($1,$2,'question','meredith','Set up the project 30 Clumber Court',$3,'open',$4,$5)`,
      [nextReply, ids.owner, JSON.stringify([{ key: 'fact_1', label: 'Rooms in scope', required: true, multiline: false }]), task, secondQuestion]);
    assert.deepEqual((await db.query('select state,resolution from studio_robin_chat_requests where reply_id=$1', [firstMessage])).rows,
      [{ state: 'done', resolution: 'Replaced by a newer question.' }]);
    assert.equal((await db.query<{ state: string }>('select state from studio_robin_chat_requests where reply_id=$1', [nextReply])).rows[0].state, 'open');

    // The outcome note with confirmed facts offers the next step and posts once.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>('select studio_answer_task_question($1,$2) as ok',
      [secondQuestion, 'Rooms in scope: Kitchen and dining room'])).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select state,resolution from studio_robin_chat_requests where reply_id=$1', [nextReply])).rows,
      [{ state: 'done', resolution: 'Question answered.' }]);
    assert.equal((await db.query<{ answered_rounds: number }>('select answered_rounds from studio_tasks where id=$1', [task])).rows[0].answered_rounds, 2);
    await db.query('update studio_tasks set status=$2, draft_sections=$3 where id=$1',
      [task, 'review', JSON.stringify({ summary: 'The project record can be created.', nextAction: 'Create the project record.', draft: '', missing: [] })]);
    const outcome = (await db.query<{ id: string | null }>('select studio_stage_chat_task_outcome($1,null) as id', [task])).rows[0].id;
    assert.ok(outcome);
    assert.equal((await db.query<{ id: string | null }>('select studio_stage_chat_task_outcome($1,null) as id', [task])).rows[0].id, null);
    const nextCard = (await db.query<{ kind: string; agent: string | null; task_id: string; state: string; title: string; fields: unknown[] }>(
      'select kind,agent,task_id,state,title,fields from studio_robin_chat_requests where reply_id=$1', [outcome])).rows[0];
    assert.deepEqual({ ...nextCard, fields: nextCard.fields.length }, {
      kind: 'next', agent: null, task_id: task, state: 'done', title: 'Set up the project 30 Clumber Court', fields: 0
    });
    // A failed outcome note raises an in-app owner alert.
    await db.query("insert into studio_notifications(event_key,kind,payload) values ('chat-outcome:' || $1,'outcome_failed',jsonb_build_object('task_id',$1))", [task]);
    assert.deepEqual((await db.query("select kind,status from studio_notifications where kind='outcome_failed'")).rows,
      [{ kind: 'outcome_failed', status: 'in_app' }]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ kind: string }>('select kind from studio_owner_alerts()')).rows, [{ kind: 'outcome_failed' }]);
  } finally { await db.close(); }
});

test('a held chat task asks for checks, a ready draft gets a decision card, and a campaign gets no project next step', async () => {
  const db = await install();
  try {
    const heldReply = '80000000-0000-4000-8000-000000000001';
    const draftReply = '80000000-0000-4000-8000-000000000002';
    const campaignReply = '80000000-0000-4000-8000-000000000003';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'owner','Plan a campaign','sent',$4),($2,'owner','Draft a reply','sent',$4),($3,'owner','Plan a campaign','sent',$4)`,
      [heldReply, draftReply, campaignReply, ids.owner]);

    // A held task with no missing list falls back to its assumptions' checks.
    const held = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Plan a social media campaign for our new kitchen offer','Plan a campaign.','Studio','angela','review',$1,$2) returning id`,
      [`chat:${heldReply}`, JSON.stringify({
        summary: 'The campaign is held for checks.', nextAction: 'Confirm the offer details.', draft: '', missing: [],
        heldForVerification: true,
        assumptions: [
          { statement: 'Organic only', verify: 'Confirm organic-only and that email is dropped', affects: 'Channel' },
          { statement: 'Fee not set', verify: 'Get the fixed fee and inclusions from John', affects: 'Posts' }
        ]
      })])).rows[0].id;
    await assume(db, 'service_role');
    const heldNote = (await db.query<{ id: string | null }>(
      'select studio_stage_chat_task_question($1,null,null,null) as id', [held])).rows[0].id;
    assert.ok(heldNote);
    assert.deepEqual((await db.query('select author,needs_input from studio_chat_messages where id=$1', [heldNote])).rows,
      [{ author: 'michael', needs_input: true }]);
    const heldCard = (await db.query<{ kind: string; agent: string; fields: { key: string; label: string }[]; question_id: string; state: string }>(
      'select kind,agent,fields,question_id,state from studio_robin_chat_requests where reply_id=$1', [heldNote])).rows[0];
    assert.equal(heldCard.kind, 'question');
    assert.equal(heldCard.agent, 'angela');
    assert.equal(heldCard.state, 'open');
    assert.deepEqual(heldCard.fields.map((field) => [field.key, field.label]), [
      ['fact_1', 'Confirm organic-only and that email is dropped'],
      ['fact_2', 'Get the fixed fee and inclusions from John']
    ]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>('select studio_answer_and_continue_task($1,$2,$3) as ok',
      [held, heldCard.question_id, 'Confirm organic-only and that email is dropped: Yes\nGet the fixed fee and inclusions from John: £2,500 fixed fee'])).rows[0].ok, true);

    // A ready draft gets a chat decision card, once for its round.
    await assume(db, 'service_role');
    const draftTask = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Reply to Sam','Reply to the client.','Studio','pam','review',$1,$2) returning id`,
      [`chat:${draftReply}`, JSON.stringify({
        summary: 'The reply to Sam is ready.', nextAction: 'Check the words, then send.', draft: 'Hi Sam, thanks for your note.', missing: []
      })])).rows[0].id;
    const stageDraft = async () => (await db.query<{ id: string | null }>(
      'select studio_stage_chat_task_draft($1,null) as id', [draftTask])).rows[0].id;
    const draftNote = await stageDraft();
    assert.ok(draftNote);
    assert.equal(await stageDraft(), null);
    assert.deepEqual((await db.query('select author,needs_input from studio_chat_messages where id=$1', [draftNote])).rows,
      [{ author: 'michael', needs_input: true }]);
    assert.deepEqual((await db.query('select task_id,choices,state from studio_robin_chat_actions where reply_id=$1', [draftNote])).rows,
      [{ task_id: draftTask, choices: [], state: 'open' }]);

    // A campaign outcome note never offers a project-record next step.
    const campaign = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections,confirmed_facts)
       values ('Plan a social media campaign for our new kitchen offer','Plan a campaign.','Studio','angela','review',$1,$2,$3) returning id`,
      [`chat:${campaignReply}`, JSON.stringify({ summary: 'Campaign plan is ready.', nextAction: 'Review the plan.', draft: '', missing: [] }),
        JSON.stringify([{ label: 'Budget', value: '£0' }])])).rows[0].id;
    const campaignNote = (await db.query<{ id: string | null }>(
      'select studio_stage_chat_task_outcome($1,null) as id', [campaign])).rows[0].id;
    assert.ok(campaignNote);
    assert.equal((await db.query('select reply_id from studio_robin_chat_requests where reply_id=$1', [campaignNote])).rows.length, 0);
  } finally { await db.close(); }
});

test('answered cards saved before the facts column fill the task facts once', async () => {
  const db = await install('20261227090000_task_confirmed_facts.sql');
  try {
    const reply = '60000000-0000-4000-8000-000000000004';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','A question card was answered here.','sent',$2)`, [reply, ids.owner]);
    const task = (await db.query<{ id: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status,source_ref) values ('Set up the project','Create a new project','Studio','meredith','review',$1) returning id",
      [`chat:${reply}`])).rows[0].id;
    const question = (await db.query<{ id: string }>(
      `insert into studio_task_questions(task_id,asked_by,question,status,answer,answered_at)
       values ($1,'meredith','More details are needed.','answered',$2,'2026-12-26T18:30:00Z') returning id`,
      [task, 'Full project address including postcode: 30 Clumber Court\nClient\'s full name and contact details: Test Client — test.client@example.com'])).rows[0].id;
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,agent,title,fields,state,task_id,question_id)
      values ($1,$2,'question','meredith','Set up the project',$3,'submitted',$4,$5)`,
      [reply, ids.owner, JSON.stringify([
        { key: 'fact_1', label: 'Full project address including postcode', required: true, multiline: false },
        { key: 'fact_2', label: "Client's full name and contact details", required: true, multiline: false }
      ]), task, question]);
    await db.exec(await readFile(new URL('../supabase/migrations/20261227090000_task_confirmed_facts.sql', import.meta.url), 'utf8'));
    const saved = (await db.query<{ confirmed_facts: { label: string; value: string; question_id: string; confirmed_at: string }[] }>(
      'select confirmed_facts from studio_tasks where id=$1', [task])).rows[0].confirmed_facts;
    assert.deepEqual(saved.map(({ label, value, question_id }) => ({ label, value, question_id })), [
      { label: 'Full project address including postcode', value: '30 Clumber Court', question_id: question },
      { label: "Client's full name and contact details", value: 'Test Client — test.client@example.com', question_id: question }
    ]);
    assert.ok(saved.every((fact) => fact.confirmed_at.startsWith('2026-12-26')));
    // A member can read the facts with the task, but cannot write them directly.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ confirmed_facts: unknown[] }>('select confirmed_facts from studio_tasks where id=$1', [task])).rows[0].confirmed_facts.length, 2);
    await assert.rejects(db.query("update studio_tasks set confirmed_facts='[]'::jsonb where id=$1", [task]), /permission denied/);
  } finally { await db.close(); }
});
