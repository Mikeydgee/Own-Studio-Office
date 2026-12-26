import assert from 'node:assert/strict';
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

async function assume(db: PGlite, role: 'authenticated' | 'service_role', sub?: string, aal?: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role, sub, aal })]);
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

    // A chat task that was not continued gets no outcome note.
    await open({});
    const reply2 = '50000000-0000-4000-8000-000000000002';
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'michael','Tell me what you need.','sent',$2)`, [reply2, ids.owner]);
    const fresh = (await db.query<{ id: string }>(
      `insert into studio_tasks(title,detail,lane,agent,status,source_ref,draft_sections)
       values ('Another chat task','More work','Studio','meredith','review',$1,$2) returning id`,
      [`chat:${reply2}`, JSON.stringify({ summary: 'Done.', nextAction: 'Close.', draft: '', missing: [] })])).rows[0].id;
    assert.equal(await post(fresh, 'Done.'), null);

    // A waiting question on the task blocks the outcome note.
    const third = await answered('When is the survey?', '8 January');
    await db.query('update studio_tasks set resume_question_id=$2 where id=$1', [task, third]);
    await db.query("insert into studio_task_questions(task_id,asked_by,question) values ($1,'meredith','What is the finish?')", [task]);
    assert.equal(await post(task, null), null);
  } finally { await db.close(); }
});
