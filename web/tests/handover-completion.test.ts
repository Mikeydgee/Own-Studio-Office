import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000011';
const staff = '10000000-0000-4000-8000-000000000012';
const client = '10000000-0000-4000-8000-000000000013';
const other = '10000000-0000-4000-8000-000000000014';

const bridge = '20261218060200_named_handover_completion.sql';
const migrations = new URL('../supabase/migrations/', import.meta.url);

async function database(beforeBridge = false) {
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
    if (beforeBridge && file >= bridge) break;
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

async function publishViewer(db: PGlite, project: string) {
  await actor(db, owner);
  assert.equal(await decision(db, "studio_client_viewer_publish($1,'Room update','Design is in progress','Review current option','client',true)", [project]), true);
  assert.equal(await decision(db, "studio_client_viewer_grant($1,'customer@example.com','Named client',now()+interval '7 days')", [project]), true);
}


async function project(db: PGlite, title: string, snags: number | null, prior?: string) {
  await actor(db, null);
  return (await db.query<{ id: string }>(`
    insert into studio_projects(title,project_type,open_snags,completed_on,status,signoff_status)
    values($1,'Residential',$2,$3,case when $3::date is null then 'active' else 'completed' end,
      case when $3::date is null then 'pending' else 'signed' end) returning id
  `, [title, snags, prior ?? null])).rows[0].id;
}

const publish = (db: PGlite, id: string, prior: number | null = null) => decision<number | null>(db,
  "studio_client_publish_handover($1,$2,'Drawing H1','Clean with cloth','Warranty in pack',$3,true)", [id, prior, client]);
const accept = (db: PGlite, id: string, revision: number) => decision(db, 'studio_client_accept_handover($1,$2)', [id, revision]);
const legacyFollowup = (db: PGlite, id: string, purpose = 'check_in') => db.query<{ id: string }>(`
  insert into studio_followups(customer_name,reason,detail,due_on,source,source_id)
  values('Fixture client',$2,'Historical desk follow-up','2026-08-01','project',$1) returning id
`, [id, purpose]);

async function approveLegacyMail(db: PGlite, followup: string, subject: string, body: string) {
  await actor(db, owner);
  assert.equal(await decision(db, 'studio_queue_followup_message($1,$2,$3,$4)',
    [followup, 'customer@example.com', subject, body]), true);
  await actor(db, null);
  const row = (await db.query<{ id: string; approval_snapshot: { body: string } }>(
    'select id,approval_snapshot from studio_outbox where followup_id=$1', [followup])).rows[0];
  assert.equal(row.approval_snapshot.body, body);
  return row.id;
}

test('handover completion unifies one signed receipt with one aftercare route', async (t) => {
  const db = await database();
  try {
    await t.test('exact named receipt completes the project on the London date, once', async () => {
      const id = await project(db, 'Verified rooms', null);
      const another = await project(db, 'Different project', 0);
      await publishViewer(db, id);
      assert.equal(await publish(db, id), null, 'unknown is not the same as zero snags');
      await db.query('update studio_projects set open_snags=0 where id=$1', [id]);
      assert.equal(await publish(db, id), 1);
      assert.equal(await publish(db, id, 1), 2);
      await assert.rejects(db.query('select studio_project_signoff($1,$2,$3)', [id, 'record', 'Old approval route']), /named handover/i);
      await actor(db, other, 'aal1');
      assert.equal(await accept(db, id, 2), false);
      await actor(db, client, 'aal1');
      assert.equal(await accept(db, another, 2), false);
      assert.equal(await accept(db, id, 1), false);
      assert.equal(await accept(db, id, 2), true);
      assert.equal(await accept(db, id, 2), false);
      await actor(db, null);
      // Inspect private SQL audit rows as fixture administrator only.
      await db.exec('reset role');
      const row = (await db.query<{
        status: string; signoff_status: string; progress: number; current_stage: number;
        completion_handover_revision: number; project_day: string; receipt_day: string; london_day: string;
        revision: number; client_user: string;
      }>(`
        select p.status,p.signoff_status,p.progress,p.current_stage,p.completion_handover_revision,
          p.completed_on::text as project_day,r.completed_on::text as receipt_day,
          ((r.signed_at at time zone 'Europe/London')::date)::text as london_day,
          r.revision,r.client_user
        from studio_projects p join studio_client_handover_receipts r on r.project_id=p.id where p.id=$1
      `, [id])).rows[0];
      assert.equal(row.status, 'completed');
      assert.equal(row.signoff_status, 'signed');
      assert.equal(row.progress, 100);
      assert.equal(row.current_stage, 6);
      assert.equal(row.completion_handover_revision, 2);
      assert.equal(row.revision, 2);
      assert.equal(row.client_user, client);
      assert.equal(row.project_day, row.london_day);
      assert.equal(row.receipt_day, row.london_day);
      assert.deepEqual((await db.query(`
        select a.purpose,a.due_on-r.completed_on as days from studio_client_aftercare_drafts a
        join studio_client_handover_receipts r using(project_id) where a.project_id=$1 order by a.due_on
      `, [id])).rows, [{ purpose: 'check_in', days: 42 }, { purpose: 'review_request', days: 56 }]);
      await assert.rejects(legacyFollowup(db, id), /named handover/i);
      await assert.rejects(legacyFollowup(db, id, 'referral'), /named handover/i);
      await assert.rejects(db.query("update studio_projects set completed_on=completed_on+1 where id=$1", [id]), /named handover/i);
      assert.deepEqual((await db.query('select id from studio_outbox')).rows, []);
    });

    await t.test('legacy completion and provider evidence remain untouched and block conversion', async () => {
      const legacy = await project(db, 'Legacy already finished', 0, '2026-06-07');
      const evidence = (await legacyFollowup(db, legacy)).rows[0].id;
      const approved = await approveLegacyMail(db, evidence, 'Old check-in', 'Already handled');
      await db.query("update studio_outbox set status='sent',provider_id='fixture-provider-id',sent_at=now() where id=$1", [approved]);
      await publishViewer(db, legacy);
      assert.equal(await publish(db, legacy), null);
      await actor(db, null);
      assert.deepEqual((await db.query('select completed_on::text as day,completion_handover_revision from studio_projects where id=$1', [legacy])).rows,
        [{ day: '2026-06-07', completion_handover_revision: null }]);
      assert.deepEqual((await db.query('select provider_id,status from studio_outbox where followup_id=$1', [evidence])).rows,
        [{ provider_id: 'fixture-provider-id', status: 'sent' }]);

      const pending = await project(db, 'Legacy contact while named pack pending', 0);
      await publishViewer(db, pending);
      assert.equal(await publish(db, pending), 1);
      await actor(db, null);
      await legacyFollowup(db, pending, 'referral');
      await actor(db, client, 'aal1');
      assert.equal(await accept(db, pending, 1), false, 'an existing legacy row needs owner reconciliation, not another automatic aftercare route');
      await db.exec('reset role');
      assert.deepEqual((await db.query('select project_id from studio_client_aftercare_drafts where project_id in ($1,$2)', [legacy, pending])).rows, []);
      assert.deepEqual((await db.query('select project_id from studio_client_handover_receipts where project_id in ($1,$2)', [legacy, pending])).rows, []);

      const ordinary = await project(db, 'Legacy-only completion', 0);
      await actor(db, owner);
      assert.equal(await decision(db, "studio_project_signoff($1,'record','Agreed before the named route')", [ordinary]), true);
      await actor(db, null);
      assert.ok((await legacyFollowup(db, ordinary)).rows[0]?.id, 'legacy-only projects keep the established follow-up route');
    });
  } finally { await db.close(); }
});


test('migration holds a historical pending duplicate while retaining sent evidence', async () => {
  const db = await database(true);
  try {
    const id = await project(db, 'Imported historical record', 0);
    await publishViewer(db, id);
    assert.equal(await publish(db, id), 1);
    await actor(db, client, 'aal1');
    assert.equal(await accept(db, id, 1), true);
    await actor(db, null);
    const queued = (await legacyFollowup(db, id)).rows[0].id;
    const sent = (await legacyFollowup(db, id, 'referral')).rows[0].id;
    await approveLegacyMail(db, queued, 'Old check-in', 'Waiting');
    const approved = await approveLegacyMail(db, sent, 'Earlier request', 'Already sent');
    await db.query("update studio_outbox set status='sent',provider_id='prior-provider-id',sent_at=now() where id=$1", [approved]);

    await db.exec('reset role');
    await db.exec(await readFile(new URL(bridge, migrations), 'utf8'));
    assert.deepEqual((await db.query(`
      select followup_id,status,provider_id from studio_outbox where followup_id in ($1,$2) order by status
    `, [queued, sent])).rows, [
      { followup_id: queued, status: 'attention', provider_id: null },
      { followup_id: sent, status: 'sent', provider_id: 'prior-provider-id' }
    ]);
    assert.deepEqual((await db.query('select status,completed_on,completion_handover_revision from studio_projects where id=$1', [id])).rows,
      [{ status: 'active', completed_on: null, completion_handover_revision: null }], 'do not infer a project completion from a historical overlap');
    await assert.rejects(db.query("update studio_outbox set status='queued' where followup_id=$1", [queued]), /named handover/i);
  } finally { await db.close(); }
});

test('named aftercare refuses both legacy retries and an expired lease without blocking other mail', async () => {
  const db = await database(true);
  try {
    const id = await project(db, 'Historical named project with old mail', 0);
    await publishViewer(db, id);
    assert.equal(await publish(db, id), 1);
    await actor(db, client, 'aal1');
    assert.equal(await accept(db, id, 1), true);
    await actor(db, null);
    const checkin = (await legacyFollowup(db, id)).rows[0].id;
    const referral = (await legacyFollowup(db, id, 'referral')).rows[0].id;
    const parked = await approveLegacyMail(db, checkin, 'Legacy check-in', 'Approved old reminder');
    const leased = await approveLegacyMail(db, referral, 'Legacy referral', 'Approved old referral');
    const previousLease = '30000000-0000-4000-8000-000000000019';
    await db.query(`
      update studio_outbox set status='sending',claimed_at=now(),claim_token=$2,
        attempts=1,approved_at=now()-interval '10 minutes' where id=$1
    `, [leased, previousLease]);

    await db.exec('reset role');
    for (const file of (await readdir(migrations)).filter((file) => file.endsWith('.sql') && file >= bridge).sort()) {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    }
    await actor(db, null);
    assert.deepEqual((await db.query('select status,claim_token from studio_outbox where id=$1', [leased])).rows,
      [{ status: 'sending', claim_token: previousLease }], 'active original send lease remains untouched');

    const state = async (mail: string) => (await db.query<{
      status: string; attempts: number; claim_token: string | null; provider_id: string | null;
      approval_snapshot: { recipient: string; body: string }; failure_reason: string | null;
    }>('select status,attempts,claim_token,provider_id,approval_snapshot,failure_reason from studio_outbox where id=$1', [mail])).rows[0];
    const held = await state(parked);
    assert.equal(held.status, 'attention');
    await actor(db, owner);
    assert.deepEqual((await db.query('select id from studio_retry_mail($1)', [parked])).rows, [], 'owner retry must not claim a superseded route');
    assert.deepEqual((await db.query('select id from studio_retryable_mail() where id=$1', [parked])).rows, []);
    await actor(db, null);
    assert.deepEqual((await db.query('select id from studio_api_claim_mail($1)', [parked])).rows, [], 'API retry must not claim a superseded route');
    assert.deepEqual(await state(parked), held, 'no attempt, token, failure reason, provider evidence or approved payload changed');

    // Simulate time passing without altering the active lease in a migration.
    await db.query("update studio_outbox set claimed_at=now()-interval '8 minutes' where id=$1", [leased]);
    await actor(db, owner);
    assert.deepEqual((await db.query('select id from studio_retry_mail($1)', [leased])).rows, []);
    await actor(db, null);
    assert.deepEqual((await db.query('select id from studio_api_claim_mail($1)', [leased])).rows, []);
    const normalProject = await project(db, 'Independent legacy route', 0);
    const normalFollowup = (await legacyFollowup(db, normalProject)).rows[0].id;
    const normal = await approveLegacyMail(db, normalFollowup, 'Normal check-in', 'Other project');
    assert.deepEqual((await db.query('select id from studio_claim_mail()')).rows, [{ id: normal }], 'held oldest item cannot starve the queue');
    const expired = await state(leased);
    assert.equal(expired.status, 'attention');
    assert.equal(expired.attempts, 1);
    assert.deepEqual(expired.approval_snapshot.body, 'Approved old referral');
    assert.match(expired.failure_reason ?? '', /named handover/i);

    await db.query("update studio_outbox set status='attention',claim_token=null where id=$1", [normal]);
    await actor(db, owner);
    assert.deepEqual((await db.query('select id from studio_retryable_mail() where id=$1', [normal])).rows, [{ id: normal }]);
    assert.deepEqual((await db.query('select id from studio_retry_mail($1)', [normal])).rows, [{ id: normal }]);
    await actor(db, null);
    await db.query("update studio_outbox set status='attention',claim_token=null where id=$1", [normal]);
    assert.deepEqual((await db.query('select id from studio_api_claim_mail($1)', [normal])).rows, [{ id: normal }]);
  } finally { await db.close(); }
});
