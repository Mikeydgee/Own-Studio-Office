import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000011';
const staff = '10000000-0000-4000-8000-000000000012';
const client = '10000000-0000-4000-8000-000000000013';
const other = '10000000-0000-4000-8000-000000000014';
const designEnquiry = '20000000-0000-4000-8000-000000000011';
const installEnquiry = '20000000-0000-4000-8000-000000000012';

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
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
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

async function intake(db: PGlite, enquiry: string, ref: string, title: string) {
  await actor(db, null);
  const input = [staff, enquiry, ref, 'a'.repeat(64), title, 'Residential', 'PRIVATE initial budget and contact notes', 'Fixture client', null];
  const convert = () => db.query<{ project_id: string; created: boolean }>(
    'select * from studio_create_verified_project($1,$2,$3,$4,$5,$6,$7,$8,$9)', input);
  const row = (await convert()).rows[0];
  assert.ok(row.created);
  assert.deepEqual((await convert()).rows, [{ project_id: row.project_id, created: false }], 'repeat opens the same project');
  return row.project_id;
}

async function publishViewer(db: PGlite, project: string) {
  await actor(db, owner);
  assert.equal(await decision(db, "studio_client_viewer_publish($1,'Room update','Design is in progress','Review current option','client',true)", [project]), true);
  assert.equal(await decision(db, "studio_client_viewer_grant($1,'customer@example.com','Named client',now()+interval '7 days')", [project]), true);
}

type Handover = { revision: number; completed_on: string; signed_at: string; final_schedule: string; snag_snapshot: { area: string; closure: string }[] };
type Aftercare = { purpose: string; due_on: string; hold_for_feedback: boolean; hold_for_snag: boolean; contact_available: boolean };
type HandoverBundle = { handover: Handover; aftercare: Aftercare[] };

test('Studio Desk cross-lane workflow fixtures', async (t) => {
  const db = await database();
  try {
    await t.test('enquiry → room evidence → construction record → named client decision', async () => {
      const project = await intake(db, designEnquiry, 'ED-FIXTURE-01', 'Kitchen refurbishment');
      await actor(db, staff);
      const traced = (await db.query('select source_ref, source_enquiry_id from studio_projects where id=$1', [project])).rows[0];
      assert.deepEqual(traced, { source_ref: 'ED-FIXTURE-01', source_enquiry_id: designEnquiry });
      await db.query("update studio_projects set rooms=array['Kitchen'] where id=$1", [project]);
      const room = (await db.query<{id: string}>("select id from studio_project_rooms where project_id=$1 and name='Kitchen'", [project])).rows[0].id;

      const concept = (await db.query<{id: string}>(`
        insert into studio_drawing_issues(project_id,drawing_ref,revision,issued_on,issue_purpose)
        values($1,'K-01','C1',(now() at time zone 'Europe/London')::date,'concept') returning id
      `, [project])).rows[0].id;
      const construction = (roomName: string) => db.query(`
        insert into studio_drawing_issues(project_id,drawing_ref,revision,issued_on,issue_purpose,survey_room)
        values($1,'K-01','A1',(now() at time zone 'Europe/London')::date,'construction',$2)
      `, [project, roomName]);
      await assert.rejects(construction('Kitchen'), /requires verified survey evidence/);

      const observed = await decision<string>(db, `studio_capture_survey_measurement(
        $1,'Kitchen','Door clear width',890,'site_survey','PRIVATE tape record A/02','2026-01-10',true)`, [project]);
      assert.match(observed, /^[a-f0-9-]{36}$/);
      const verifySurvey = () => decision(db, "studio_verify_survey_measurement($1,$2,'Compared with the signed site survey')", [project, observed]);
      const keyDimension = () => decision<string | null>(db, `studio_record_project_measurement(
        $1,$2,null,0,'clear-width',890,$3,'Private measured drawing provenance')`, [project, room, concept]);
      assert.equal(await verifySurvey(), false, 'staff can record an observation but not verify it for issue');
      assert.equal(await keyDimension(), null, 'staff cannot create verified design evidence');
      await actor(db, owner, 'aal1');
      assert.equal(await verifySurvey(), false, 'owning the studio is not a substitute for MFA');
      await actor(db, owner);
      assert.equal(await verifySurvey(), true);
      const fact = await keyDimension();
      assert.ok(fact);
      assert.deepEqual((await db.query(
        'select value_mm,source_drawing_id,source_drawing_revision from studio_project_measurements where id=$1', [fact]
      )).rows, [{ value_mm: 890, source_drawing_id: concept, source_drawing_revision: 'C1' }]);
      await assert.rejects(construction('Hall'), /requires verified survey evidence/, 'Kitchen cannot clear a Hall issue');
      await construction('Kitchen');
      assert.deepEqual((await db.query(`
        select survey_evidence->0->>'label' as label, survey_evidence->0->>'id' as evidence_id
        from studio_drawing_issues where project_id=$1 and revision='A1'
      `, [project])).rows, [{ label: 'Door clear width', evidence_id: observed }]);

      await publishViewer(db, project);
      const issue = (title: string, prior: number | null, review: string | null) => decision<string>(db, `studio_client_issue_review(
        $1,$2,$3,null,$4,'Kitchen layout','K-01 A1','No programme change',null,null,null,'PRIVATE internal evidence')`, [project, review, prior, title]);
      const review = await issue('Original layout', null, null);
      assert.equal(await issue('Current layout', 1, review), review);
      await actor(db, other);
      assert.equal(await decision(db, 'studio_client_viewer($1)', [project]), null);
      assert.equal(await decision(db, "studio_client_respond_review($1,$2,2,'accepted')", [project, review]), false);
      await actor(db, client, 'aal1');
      const bundle = await decision(db, 'studio_client_review_bundle($1,false)', [project]);
      assert.match(JSON.stringify(bundle), /Current layout/);
      assert.doesNotMatch(JSON.stringify(bundle), /PRIVATE|verified_by|survey_evidence/);
      assert.equal(await decision(db, "studio_client_respond_review($1,$2,1,'accepted')", [project, review]), false);
      assert.equal(await decision(db, "studio_client_respond_review($1,$2,2,'accepted')", [project, review]), true);
      assert.equal(await decision(db, "studio_client_respond_review($1,$2,2,'accepted')", [project, review]), false);
    });

    await t.test('authorised handover → private feedback → internal aftercare hold and release', async () => {
      const project = await intake(db, installEnquiry, 'ED-FIXTURE-02', 'Hall fittings');
      await publishViewer(db, project);
      await db.query('update studio_projects set open_snags=0 where id=$1', [project]);
      const publish = (prior: number | null, checked: boolean) => decision<number | null>(db,
        "studio_client_publish_handover($1,$2,'H-02 A1 installed as noted','Wipe clean','Warranty receipt in pack',$3,$4)",
        [project, prior, client, checked]);
      const snag = await decision<string>(db, "studio_client_record_snag($1,'Hall','Secure trim','studio',null)", [project]);
      assert.ok(snag);
      assert.equal(await publish(null, true), null, 'open snag blocks handover');
      assert.equal(await decision(db, "studio_client_close_snag($1,$2,'Fixing checked on site')", [project, snag]), true);
      assert.equal(await publish(null, false), null, 'explicit final check is required even after closing the snag');
      assert.equal(await publish(null, true), 1);
      assert.equal(await publish(1, true), 2);

      await actor(db, client, 'aal1');
      assert.equal(await decision(db, 'studio_client_accept_handover($1,1)', [project]), false);
      const feedback = await decision<string>(db, "studio_client_submit_feedback($1,'PRIVATE unresolved aftercare feedback')", [project]);
      assert.match(feedback, /^[a-f0-9-]{36}$/);
      assert.equal(await decision(db, 'studio_client_accept_handover($1,2)', [project]), true, 'feedback does not prevent client acknowledging the handover');
      assert.equal(await decision(db, 'studio_client_accept_handover($1,2)', [project]), false, 'repeat acceptance does not create duplicate drafts');
      const visible = await decision<HandoverBundle>(db, 'studio_client_handover_bundle($1,false)', [project]);
      assert.equal(visible.handover.revision, 2);
      assert.deepEqual(visible.aftercare, []);
      assert.doesNotMatch(JSON.stringify(visible), /PRIVATE|assigned_owner/);
      assert.deepEqual((await db.query('select id from studio_client_feedback where id=$1', [feedback])).rows, []);

      await actor(db, staff);
      assert.deepEqual((await db.query('select id from studio_client_feedback where id=$1', [feedback])).rows, []);
      assert.equal(await decision(db, "studio_work_client_feedback($1,$2,'resolve','Checked in')", [project, feedback]), false);
      await actor(db, owner);
      assert.deepEqual((await db.query('select assigned_owner from studio_client_feedback where id=$1', [feedback])).rows, [{ assigned_owner: owner }]);
      const admin = () => decision<HandoverBundle>(db, 'studio_client_handover_bundle($1,true)', [project]);
      const held = await admin();
      assert.deepEqual((await db.query("select status,completed_on::text as completed_on,completion_handover_revision from studio_projects where id=$1", [project])).rows,
        [{ status: 'completed', completed_on: held.handover.completed_on, completion_handover_revision: 2 }]);
      assert.deepEqual(held.handover.snag_snapshot.map(({ area, closure }) => ({ area, closure })), [{ area: 'Hall', closure: 'Fixing checked on site' }]);
      assert.deepEqual(held.aftercare.map(({ purpose, hold_for_feedback, hold_for_snag }) => (
        { purpose, hold_for_feedback, hold_for_snag }
      )), [
        { purpose: 'check_in', hold_for_feedback: false, hold_for_snag: false },
        { purpose: 'review_request', hold_for_feedback: true, hold_for_snag: false }
      ]);
      const london = (await db.query<{day: string}>(
        "select (($1::timestamptz at time zone 'Europe/London')::date)::text as day", [held.handover.signed_at])).rows[0].day;
      assert.equal(held.handover.completed_on, london);
      const days = held.aftercare.map((x) => (Date.parse(x.due_on) - Date.parse(london)) / 86_400_000);
      assert.deepEqual(days, [42, 56]);
      assert.equal(await decision(db, "studio_work_client_feedback($1,$2,'resolve','Client concern resolved')", [project, feedback]), true);
      assert.equal((await admin()).aftercare[1].hold_for_feedback, false);
      assert.equal(await decision(db, 'studio_client_viewer_revoke($1,$2)', [project, client]), true);
      assert.equal((await admin()).aftercare[1].contact_available, false);
      await actor(db, client, 'aal1');
      assert.equal(await decision(db, 'studio_client_handover_bundle($1,false)', [project]), null);
      assert.equal(await decision(db, "studio_client_submit_feedback($1,'Revoked viewer cannot submit')", [project]), null);
      await actor(db, null);
      assert.deepEqual((await db.query('select id from studio_outbox')).rows, [], 'these workflows never dispatch mail');
    });
  } finally { await db.close(); }
});
