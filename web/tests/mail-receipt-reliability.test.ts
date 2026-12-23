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


const eventId = 'b9aa7de8-8097-4f7c-8220-8b35aa5a0099';
const firstAt = '2026-12-16T10:00:00.000Z';
const laterAt = '2026-12-16T10:02:00.000Z';

async function approve(db: PGlite, title: string, address: string) {
  await assume(db, 'service_role');
  const row = (await db.query<{ id: string; approval_revision: string }>(
    "insert into studio_tasks(title,detail,lane,agent,status) values($1,'Fixture','Home','pam','review') returning id,approval_revision",[title])).rows[0];
  await assume(db, 'authenticated', ids.owner, 'aal2');
  assert.equal((await db.query<{ state: string }>(
    "select studio_approve_review_email($1,$2,$3,'Subject','Approved revision',null,'Studio <desk@example.test>') as state",
    [row.id,row.approval_revision,address])).rows[0].state,'queued');
  await assume(db, 'service_role');
  return (await db.query<{ id: string }>('select id from studio_outbox where task_id=$1',[row.id])).rows[0].id;
}

async function record(db: PGlite, status: string, at: string) {
  return (await db.query<{ ok: boolean }>('select studio_record_provider_delivery($1,$2,$3) as ok',[eventId,status,at])).rows[0].ok;
}

async function claim(db: PGlite) {
  return (await db.query<{ id: string; claim_token: string }>('select id,claim_token from studio_claim_mail()')).rows[0];
}

async function started(db: PGlite, id: string, lease: string) {
  return (await db.query<{ ok: boolean }>('select studio_start_mail_dispatch($1,$2) as ok',[id,lease])).rows[0].ok;
}

test('early delivery receipt survives acknowledgement and stale delayed notices do not regress it', async () => {
  const db = await install();
  try {
    const id = await approve(db, 'Early receipt', 'receipt@example.test');
    const claimed = await claim(db);
    assert.equal(claimed.id,id);
    assert.equal(await started(db,id,claimed.claim_token),true);
    assert.equal(await record(db,'delivered',firstAt),true);
    assert.equal(await record(db,'delivered',firstAt),true);
    assert.equal((await db.query<{ provider_id: string | null }>('select provider_id from studio_outbox where id=$1',[id])).rows[0].provider_id,null);
    assert.equal((await db.query<{ ok: boolean }>('select studio_ack_mail_dispatch($1,$2,$3) as ok',[id,claimed.claim_token,eventId])).rows[0].ok,true);
    assert.equal(await record(db,'delayed',laterAt),true);
    assert.deepEqual((await db.query(
      'select status,provider_id,delivery_status,delivery_event_at = $2::timestamptz as exact_time from studio_outbox where id=$1',[id,firstAt])).rows,
      [{status:'sent',provider_id:eventId,delivery_status:'delivered',exact_time:true}]);
    assert.equal(await record(db,'complained',laterAt),true);
    assert.deepEqual((await db.query('select address,reason from studio_email_suppressions')).rows,
      [{address:'receipt@example.test',reason:'complained'}]);
    await db.query("delete from studio_email_suppressions where address='receipt@example.test'");
    assert.equal(await record(db,'complained',laterAt),true);
    assert.equal((await db.query('select address from studio_email_suppressions')).rows.length,0,'duplicate must not undo owner suppression removal');
  } finally { await db.close(); }
});

test('an unknown provider outcome is never automatically or manually claimed again; eligible neighbours proceed', async () => {
  const db = await install();
  try {
    const id = await approve(db,'Ambiguous receipt','unknown@example.test');
    const first = await claim(db);
    assert.equal(first.id,id);
    assert.equal(await started(db,id,first.claim_token),true);
    assert.equal(await started(db,id,first.claim_token),false);
    const other = await approve(db,'Eligible mail','other@example.test');
    assert.equal((await db.query<{ ok: boolean }>('select studio_ack_mail_dispatch($1,$2,$3) as ok',[id,'10000000-0000-4000-8000-000000000008',eventId])).rows[0].ok,false);
    await db.query("update studio_outbox set claimed_at=now()-interval '8 minutes' where id=$1",[id]);
    assert.equal((await db.query('select id from studio_api_claim_mail($1)',[id])).rows.length,0);
    assert.equal((await claim(db)).id,other);
    assert.deepEqual((await db.query('select status,provider_id from studio_outbox where id=$1',[id])).rows,[{status:'attention',provider_id:null}]);
    await assume(db,'authenticated',ids.owner,'aal2');
    assert.equal((await db.query('select id from studio_retry_mail($1)',[id])).rows.length,0);
    await assert.rejects(record(db,'delivered',firstAt),/permission denied/);
    await assert.rejects(db.query('select * from studio_mail_delivery_receipts'),/permission denied/);
    assert.equal((await db.query('select id from studio_retryable_mail() where id=$1',[id])).rows.length,0);
  } finally { await db.close(); }
});
