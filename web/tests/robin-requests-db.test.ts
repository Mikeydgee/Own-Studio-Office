import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const another = '10000000-0000-4000-8000-000000000002';
const staff = '10000000-0000-4000-8000-000000000003';
const session = (user: string) => user.replace(/^1/, '5');
const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');

const fields = [
  { key: 'goal', label: 'What should the campaign do?', required: true, multiline: true, placeholder: null },
  { key: 'start', label: 'Start date', required: false, multiline: false, placeholder: 'For example, 2 March' }
];

test('chat request cards are owner-read only, validated, and never writable from the browser', async () => {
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
    const question = id(2);
    const taskReply = id(10);
    const questionReply = id(11);
    const intakeReply = id(12);
    const spareReply = id(13);
    await auth('service_role');
    await db.query(`insert into studio_chat_messages(id,author,body,state,owner_user_id)
      values ($1,'owner','Plan my social posts','sent',$2),($3,'michael','Tell me a little more.','sent',$2),
        ($4,'michael','What colour is the oak sample?','sent',$2),($5,'owner','Create a new client','sent',$2),
        ($6,'michael','Fill in the details below.','sent',$2),($7,'michael','Spare reply','sent',$2)`,
      [id(20), owner, taskReply, questionReply, id(21), intakeReply, spareReply]);
    await db.query(`insert into studio_tasks(id,title,detail,lane,agent,status)
      values ($1,'Reply to Sam','Fixture detail','Studio','pam','review')`, [task]);
    await db.query(`insert into studio_task_questions(id,task_id,asked_by,question)
      values ($1,$2,'pam','What colour is the oak sample?')`, [question, task]);

    // Valid cards: one routed task with fields, one waiting task question, one intake form.
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,agent,title,detail,lane,fields) values ($1,$2,'task','angela',
        'Plan March social posts','Plan social posts for March.','Studio',$3)`, [taskReply, owner, JSON.stringify(fields)]);
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,agent,title,fields,task_id,question_id) values ($1,$2,'question','pam','Reply to Sam',$3,$4,$5)`,
      [questionReply, owner, JSON.stringify([{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }]), task, question]);
    await db.query(`insert into studio_robin_chat_requests
      (reply_id,owner_id,kind,title,fields) values ($1,$2,'intake','New client or project',$3)`,
      [intakeReply, owner, JSON.stringify([{ key: 'clientName', label: 'Client name', required: true, multiline: false, placeholder: null }])]);

    // Wrong shapes, wrong agents and unsafe fields cannot be stored.
    const rejects = async (sql: string, params: unknown[] = []) => {
      await auth('service_role');
      await assert.rejects(() => db.query(sql, params), (error: { code?: string }) => error.code === '23514');
    };
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,title,fields) values ($1,$2,'task','No agent','[]')`, [spareReply, owner]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'question','pam','No question','[]')`, [spareReply, owner]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields,task_id) values ($1,$2,'question','pam','No question id','[]',$3)`, [spareReply, owner, task]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'intake','angela','Intake with agent','[]')`, [spareReply, owner]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,title,detail,fields) values ($1,$2,'intake','Intake detail','Not allowed','[]')`, [spareReply, owner]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','john','Bad agent','[]')`, [spareReply, owner]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Bad fields','{}')`, [spareReply, owner]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Too many',$3)`,
      [spareReply, owner, JSON.stringify(Array.from({ length: 9 }, (_, n) => ({ key: `f${n}`, label: `Field ${n}`, required: false, multiline: false, placeholder: null })))]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Bad key',$3)`,
      [spareReply, owner, JSON.stringify([{ key: 'Bad Key', label: 'X', required: true, multiline: false, placeholder: null }])]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Duplicate keys',$3)`,
      [spareReply, owner, JSON.stringify([{ key: 'a', label: 'A', required: true, multiline: false, placeholder: null }, { key: 'a', label: 'B', required: true, multiline: false, placeholder: null }])]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Missing required',$3)`,
      [spareReply, owner, JSON.stringify([{ key: 'a', label: 'A', multiline: false, placeholder: null }])]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Untrimmed label',$3)`,
      [spareReply, owner, JSON.stringify([{ key: 'a', label: ' A ', required: true, multiline: false, placeholder: null }])]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Empty placeholder',$3)`,
      [spareReply, owner, JSON.stringify([{ key: 'a', label: 'A', required: true, multiline: false, placeholder: '' }])]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields) values ($1,$2,'task','angela','Extra key',$3)`,
      [spareReply, owner, JSON.stringify([{ key: 'a', label: 'A', required: true, multiline: false, placeholder: null, extra: 1 }])]);
    await rejects(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields,state) values ($1,$2,'task','angela','Bad state','[]','sent')`, [spareReply, owner]);

    // The browser role reads its own card columns only; anon reads nothing.
    await auth('authenticated', owner);
    assert.equal((await db.query('select reply_id, kind, agent, title, detail, lane, fields, state, resolution, task_id, question_id, client_id, project_id from studio_robin_chat_requests')).rows.length, 3);
    await assert.rejects(() => db.query('select owner_id from studio_robin_chat_requests'));
    await assert.rejects(() => db.query('select * from studio_robin_chat_requests'));
    await auth('anon');
    await assert.rejects(() => db.query('select reply_id from studio_robin_chat_requests'));

    // Another owner, staff and a session without MFA see nothing.
    await auth('authenticated', another);
    assert.equal((await db.query('select reply_id from studio_robin_chat_requests')).rows.length, 0);
    await auth('authenticated', staff);
    assert.equal((await db.query('select reply_id from studio_robin_chat_requests')).rows.length, 0);
    await auth('authenticated', owner, 'aal1');
    assert.equal((await db.query('select reply_id from studio_robin_chat_requests')).rows.length, 0);

    // No browser role can insert, change or delete a card.
    await auth('authenticated', owner);
    await assert.rejects(() => db.query("update studio_robin_chat_requests set state='done' where reply_id=$1", [taskReply]));
    await assert.rejects(() => db.query(`insert into studio_robin_chat_requests(reply_id,owner_id,kind,agent,title,fields)
      values ($1,$2,'task','angela','Forged','[]')`, [spareReply, owner]));
    await assert.rejects(() => db.query('delete from studio_robin_chat_requests where reply_id=$1', [taskReply]));
    assert.equal((await one<{ state: string }>('select state from studio_robin_chat_requests where reply_id=$1', [taskReply])).state, 'open');

    // Service role records the outcome; deleting the reply removes its card.
    await auth('service_role');
    await db.query("update studio_robin_chat_requests set state='submitted', resolution='Sent to Thai Poe.' where reply_id=$1", [taskReply]);
    assert.equal((await one<{ state: string; resolution: string }>(
      'select state, resolution from studio_robin_chat_requests where reply_id=$1', [taskReply])).resolution, 'Sent to Thai Poe.');
    await db.query('delete from studio_chat_messages where id=$1', [taskReply]);
    assert.equal((await one<{ count: number }>(
      'select count(*)::int as count from studio_robin_chat_requests where owner_id=$1', [owner])).count, 2);
  } finally {
    await db.close();
  }
});
