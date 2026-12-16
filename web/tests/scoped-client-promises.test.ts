import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000011';
const staff = '10000000-0000-4000-8000-000000000012';
const client = '10000000-0000-4000-8000-000000000013';
const other = '10000000-0000-4000-8000-000000000014';

const migrations = new URL('../supabase/migrations/', import.meta.url);

async function database() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets(id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create table auth.sessions(
      id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
    );
    create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant select on auth.sessions to service_role;
  `);
  for (const file of (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await db.query(`
    insert into auth.users(id,email,email_confirmed_at) values
      ($1,'owner@example.com',now()),($2,'staff@example.com',now()),
      ($3,'customer@example.com',now()),($4,'other@example.com',now())
  `, [owner, staff, client, other]);
  await db.query("insert into studio_members (user_id,role) values ($1,'owner'),($2,'staff')", [owner, staff]);
  await db.exec(`insert into auth.sessions(id,user_id)
    select regexp_replace(id::text,'^10000000','50000000')::uuid,id from auth.users`);
  return db;
}

async function actor(db: PGlite, sub: string | null, aal = 'aal2') {
  await db.exec(sub ? 'set role authenticated' : 'set role service_role');
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub, aal, session_id: sub?.replace(/^10000000/, '50000000') })]);
}

async function decision<T>(db: PGlite, expression: string, args: unknown[]) {
  return (await db.query<{ value: T }>(`select ${expression} as value`, args)).rows[0].value;
}


const save = (db: PGlite, project: string, record: string, event: string, prior: number, task: string) =>
  decision(db, `studio_save_client_promise($1,$2,$3,$4,
    'Private scope with supplier reference','Private next step','2026-01-12',
    'meredith',null,$5,'customer@example.com',null,'Send updated kitchen layout','Read the revised layout')`, [project, record, event, prior, task]);
const transition = (db: PGlite, project: string, record: string, event: string, prior: number, next: string,
  note: string | null = null, mail: string | null = null) =>
  decision(db, 'studio_update_client_promise_state($1,$2,$3,$4,$5,$6,$7)', [project, record, event, prior, next, note, mail]);

test('project promises require exact delivered evidence, deny wrong scope and redact the viewer', async () => {
  const db = await database();
  try {
    await actor(db, null);
    const [p1, p2] = (await db.query<{id: string}>(
      "insert into studio_projects(title,project_type) values ('Kitchen','Residential'),('Hall','Residential') returning id")).rows.map(row => row.id);
    const makeTask = async (project: string, title: string) => (await db.query<{id: string; approval_revision: string}>(`
      insert into studio_tasks(title,detail,lane,agent,status,context_project_id)
      values($1,'Synthetic work','Home','meredith','review',$2) returning id,approval_revision
    `, [title, project])).rows[0];
    const intended = await makeTask(p1, 'Exact current commitment');
    const historical = await makeTask(p1, 'Unrelated earlier email');
    const wrong = await makeTask(p2, 'Different project');
    const mailFor = async (task: typeof intended) => {
      await actor(db, owner);
      assert.equal(await decision(db, `studio_approve_review_email($1,$2,'customer@example.com',
        'Fictional message','Fictional full payload',null,'Own. Studio Desk')`, [task.id, task.approval_revision]), 'queued');
      await actor(db, null);
      return (await db.query<{id: string}>('select id from studio_outbox where task_id=$1', [task.id])).rows[0].id;
    };
    const evidence = async (mail: string, confirmed: boolean) => {
      await actor(db, null);
      await db.query(`update studio_outbox set status='sent',provider_id=$2,sent_at=now(),
        delivery_status=case when $3::boolean then 'delivered' else null end,
        delivery_event_at=case when $3::boolean then now() else null end where id=$1`, [mail, 'synthetic-'+mail, confirmed]);
    };
    const old = await mailFor(historical);
    await evidence(old, true);
    await actor(db, null);
    await db.query("update studio_tasks set status='done' where id=$1", [historical.id]);

    const promise = '60000000-0000-4000-8000-000000000001';
    const created = '60000000-0000-4000-8000-000000000002';
    const blocked = '60000000-0000-4000-8000-000000000003';
    const delivered = '60000000-0000-4000-8000-000000000004';
    await actor(db, owner);
    assert.equal(await save(db, p1, promise, created, 0, wrong.id), false, 'wrong project is not a valid evidence target');
    assert.equal(await save(db, p1, promise, created, 0, intended.id), true);
    assert.equal(await save(db, p1, promise, created, 0, intended.id), true, 'create replay is idempotent');
    assert.equal(await transition(db, p1, promise, blocked, 1, 'blocked', 'Private supplier delay'), true);
    assert.equal(await transition(db, p1, promise, blocked, 1, 'blocked', 'Private supplier delay'), true);
    assert.deepEqual((await db.query('select id,state,assignee_agent,total from studio_client_promise_due()')).rows,
      [{ id: promise, state: 'blocked', assignee_agent: 'meredith', total: 1 }]);
    await actor(db, staff);
    assert.deepEqual((await db.query('select id from studio_client_promise_due()')).rows, []);
    await actor(db, owner);
    assert.equal(await transition(db, p1, promise, delivered, 2, 'delivered', null, old), false, 'unrelated closed work is not completion');
    const wrongMail = await mailFor(wrong);
    await evidence(wrongMail, true);
    await actor(db, owner);
    assert.equal(await transition(db, p1, promise, delivered, 2, 'delivered', null, wrongMail), false);
    const rightMail = await mailFor(intended);
    await actor(db, owner);
    assert.equal(await transition(db, p1, promise, delivered, 2, 'delivered', null, rightMail), false, 'queued is not delivery');
    await evidence(rightMail, false);
    await actor(db, owner);
    assert.equal(await transition(db, p1, promise, delivered, 2, 'delivered', null, rightMail), false, 'provider acceptance is not delivery');
    await evidence(rightMail, true);
    await actor(db, owner);
    assert.equal(await transition(db, p1, promise, delivered, 2, 'delivered', null, rightMail), true);
    assert.equal(await transition(db, p1, promise, delivered, 2, 'delivered', null, rightMail), true);
    assert.equal(await transition(db, p2, promise, delivered, 2, 'delivered', null, rightMail), false);
    const row = (await db.query<{revision: number; state: string; evidence: { id: string; actor: string; occurred_at: string } }>(
      'select revision,state,evidence from studio_client_promises where id=$1', [promise])).rows[0];
    assert.deepEqual({ revision: row.revision, state: row.state, proof: row.evidence.id, actor: row.evidence.actor },
      { revision: 3, state: 'delivered', proof: rightMail, actor: owner });
    assert.ok(Date.parse(row.evidence.occurred_at));
    assert.equal((await db.query('select id from studio_client_promise_events where promise_id=$1', [promise])).rows.length, 3);

    assert.equal(await decision(db, "studio_client_viewer_publish($1,'Kitchen summary','','','studio',true)", [p1]), true);
    assert.equal(await decision(db, "studio_client_viewer_grant($1,'customer@example.com','Named client',now()+interval '7 days')", [p1]), true);
    await actor(db, client, 'aal1');
    const exposed = await decision(db, 'studio_client_viewer_promises($1)', [p1]);
    assert.match(JSON.stringify(exposed), /Send updated kitchen layout/);
    assert.doesNotMatch(JSON.stringify(exposed), /Private|synthetic-|@example|Fictional full payload|meredith/);
    assert.equal(await decision(db, 'studio_client_viewer_promises($1)', [p2]), null);
    assert.deepEqual((await db.query('select id from studio_client_promises')).rows, []);

    await actor(db, owner);
    assert.deepEqual((await db.query('select id from studio_client_promise_due()')).rows, []);
    const second = '60000000-0000-4000-8000-000000000005';
    await actor(db, null);
    await db.query("update studio_outbox set approved_at=now()-interval '2 minutes' where id=$1", [rightMail]);
    await actor(db, owner);
    assert.equal(await save(db, p1, second, '60000000-0000-4000-8000-000000000006', 0, intended.id), true);
    assert.equal(await transition(db, p1, second, '60000000-0000-4000-8000-000000000007', 1, 'delivered', null, rightMail), false,
      'an approval already on file cannot be linked retroactively as proof');
    const hide = '60000000-0000-4000-8000-000000000008';
    assert.equal(await decision(db, 'studio_unshare_client_promise($1,$2,$3,$4)', [p1, promise, hide, 3]), true);
    assert.equal(await decision(db, 'studio_unshare_client_promise($1,$2,$3,$4)', [p1, promise, hide, 3]), true);
    assert.deepEqual((await db.query("select state,evidence->>'id' as proof from studio_client_promises where id=$1", [promise])).rows,
      [{ state: 'delivered', proof: rightMail }]);
    await actor(db, client, 'aal1');
    const afterUnshare = await decision(db, 'studio_client_viewer_promises($1)', [p1]);
    assert.equal((afterUnshare as unknown[]).length, 1);
    assert.match(JSON.stringify(afterUnshare), /"state":"open"/);
  } finally { await db.close(); }
});
