import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const staff = '10000000-0000-4000-8000-000000000002';
const client = '10000000-0000-4000-8000-000000000003';
const clientSession = '50000000-0000-4000-8000-000000000003';
const enquiry = '20000000-0000-4000-8000-000000000004';

async function install() {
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
    insert into auth.users(id) values ('${owner}'), ('${staff}'), ('${client}');
    update auth.users set email='fixture@example.com', email_confirmed_at=now() where id='${client}';
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [owner, staff]);
  return db;
}

// Owner and staff fixtures hold a live Auth session. Tests that check a
// missing or revoked session pass their own session id.
const staffSessions: Record<string, string> = {
  [owner]: '5f000000-0000-4000-8000-000000000001',
  [staff]: '5f000000-0000-4000-8000-000000000002'
};

async function role(db: PGlite, name: 'service_role' | 'authenticated', user?: string, sessionId?: string) {
  // Staff and owner calls need a live session for the shared RLS gate. The
  // client identity is left without a session unless one is passed, because
  // this suite checks that an active grant does not replace a live session.
  let sid = sessionId;
  if (name === 'authenticated' && user && user !== client && !sid) {
    sid = (await ensureTestSession(db, user)) ?? undefined;
  }
  await db.exec(`set role ${name}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user, aal: 'aal2', session_id: sid ?? null })]);
}

test('studio operations deterministically cover verified intake, construction, learning and private feedback', async () => {
  const db = await install();
  let project = '';
  try {
    const params = [staff, enquiry, 'ED-42', 'a'.repeat(64), 'Kitchen concept', 'Residential', 'Agree the layout', 'Fictional Client', null];
    const convert = () => db.query<{project_id: string; created: boolean}>('select * from studio_create_verified_project($1,$2,$3,$4,$5,$6,$7,$8,$9)', params);
    await role(db, 'authenticated', staff);
    assert.deepEqual((await db.query("select has_function_privilege(current_user,'public.studio_create_verified_project(uuid,uuid,text,text,text,text,text,text,text)','EXECUTE') as allowed")).rows[0],
      { allowed: false });
    await role(db, 'service_role');
    const first = (await convert()).rows[0];
    assert.ok(first?.created, 'a verified enquiry without a pipeline row can be converted');
    project = first.project_id;
    assert.deepEqual((await convert()).rows, [{ project_id: project, created: false }]);
    await assert.rejects(db.query('update studio_projects set source_enquiry_id=null where id=$1', [project]), /intake source cannot be replaced/);
    await role(db, 'authenticated', staff);
    assert.deepEqual((await db.query('select source_ref,verified_by from studio_project_intakes where project_id=$1', [project])).rows,
      [{ source_ref: 'ED-42', verified_by: staff }]);

    const issue = (purpose: string, revision: string, room = purpose === 'construction' ? 'Kitchen' : null) => db.query(
      "insert into studio_drawing_issues(project_id,drawing_ref,revision,issued_on,issue_purpose,survey_room) values ($1,'K-01',$2,(now() at time zone 'Europe/London')::date,$3,$4)", [project, revision, purpose, room]);
    await issue('concept', 'C1');
    await assert.rejects(issue('construction', 'A1'), /requires verified survey evidence/);

    const capture = async (value: number, source = 'site_survey') => (await db.query<{id: string}>(
      "select studio_capture_survey_measurement($1,'Kitchen','Door width',$2,$3,'Survey sheet A/2','2026-01-01',true) as id", [project, value, source])).rows[0].id;
    const verify = async (id: string) => (await db.query<{ok: boolean}>(
      "select studio_verify_survey_measurement($1,$2,'Compared with survey sheet A/2') as ok", [project, id])).rows[0].ok;
    const measurement = await capture(900);
    assert.ok(measurement);
    assert.equal(await verify(measurement), false, 'owner verifies evidence, not staff');
    const assumption = (await db.query<{id: string}>(
      "select studio_propose_survey_assumption($1,'Appliance depth','Supplier size needs checking',true) as id", [project])).rows[0].id;
    assert.ok(assumption);
    await role(db, 'authenticated', owner);
    assert.equal(await verify(measurement), true);
    await assert.rejects(issue('construction', 'A1'), /requires verified survey evidence/);
    assert.deepEqual((await db.query("select studio_resolve_survey_assumption($1,$2,'Supplier confirmed depth in the current specification') as ok", [project, assumption])).rows,
      [{ ok: true }]);
    await assert.rejects(issue('construction', 'A1', 'Living room'), /requires verified survey evidence/);
    await issue('construction', 'A1');
    assert.deepEqual((await db.query("select survey_evidence->0->>'value_mm' as mm from studio_drawing_issues where project_id=$1 and revision='A1'", [project])).rows,
      [{ mm: '900.00' }]);
    const revision = await capture(875, 'working_note');
    assert.equal(await verify(revision), false, 'working notes are not verification evidence');
    await assert.rejects(issue('construction', 'A2'), /requires verified survey evidence/);
    assert.deepEqual((await db.query("select survey_evidence->0->>'value_mm' as mm from studio_drawing_issues where project_id=$1 and revision='A1'", [project])).rows,
      [{ mm: '900.00' }], 'previous issue keeps the snapshot');

    await role(db, 'authenticated', staff);
    const knowledgeId = (await db.query<{id: string}>(
      "select studio_submit_project_learning($1,'Confirm door clearances','Check the documented width before ordering','Survey sheet A/2') as id", [project])).rows[0].id;
    assert.ok(knowledgeId);
    assert.deepEqual((await db.query("select studio_review_document($1,1,'approve',null) as allowed", [knowledgeId])).rows,
      [{ allowed: false }]);
    await role(db, 'authenticated', owner);
    assert.deepEqual((await db.query(`select status,learning_project_id from studio_documents where id=$1`, [knowledgeId])).rows,
      [{ status: 'needs_review', learning_project_id: project }]);

    await role(db, 'authenticated', client);
    assert.deepEqual((await db.query("select studio_client_submit_feedback($1,'Follow-up please') as id", [project])).rows, [{ id: null }]);
    assert.deepEqual((await db.query('select id from studio_client_feedback')).rows, []);
    await role(db, 'authenticated', owner);
    const feedback = (await db.query<{id: string}>("select studio_record_client_feedback($1,'Follow-up please') as id", [project])).rows[0].id;
    assert.ok(feedback);
    assert.deepEqual((await db.query("select studio_record_client_feedback($1,'Follow-up please') as id", [project])).rows, [{ id: feedback }]);
    assert.deepEqual((await db.query("select assigned_owner from studio_client_feedback where id=$1", [feedback])).rows, [{ assigned_owner: owner }]);
    await role(db, 'authenticated', staff);
    assert.deepEqual((await db.query('select id from studio_client_feedback')).rows, []);
    assert.deepEqual((await db.query("select studio_work_client_feedback($1,$2,'resolve','Spoken to client') as ok", [project, feedback])).rows, [{ ok: false }]);
    await role(db, 'authenticated', owner);
    assert.deepEqual((await db.query("select studio_work_client_feedback($1,$2,'resolve','Spoken to client') as ok", [project, feedback])).rows, [{ ok: true }]);
    await db.exec('reset role');
    const namedViewerInstalled = (await db.query<{present: boolean}>(
      "select to_regprocedure('studio_private.client_project_member(uuid)') is not null as present")).rows[0].present;
    if (namedViewerInstalled) {
      // Integrated contract check with lane C's actual named-client membership gate.
      await db.query("insert into studio_client_views(project_id,title,published_at) values($1,'Fixture viewer',now())", [project]);
      await db.query("insert into studio_client_memberships(project_id,user_id,email,display_name,expires_at) values($1,$2,'fixture@example.com','Fictional Client',now()+interval '1 day')", [project, client]);
      await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [clientSession, client]);
      await role(db, 'authenticated', client);
      assert.deepEqual((await db.query("select studio_client_submit_feedback($1,'Missing session') as id", [project])).rows,
        [{ id: null }], 'an active grant does not replace an authenticated session');
      await role(db, 'authenticated', client, clientSession);
      const submitted = (await db.query<{id: string}>("select studio_client_submit_feedback($1,'Viewer note') as id", [project])).rows[0].id;
      assert.ok(submitted);
      assert.deepEqual((await db.query("select id from studio_client_feedback where id=$1", [submitted])).rows, []);
      await db.exec('reset role');
      await db.query("update studio_client_memberships set revoked_at=now() where project_id=$1 and user_id=$2", [project, client]);
      await role(db, 'authenticated', client, clientSession);
      assert.deepEqual((await db.query("select studio_client_submit_feedback($1,'Later note') as id", [project])).rows,
        [{ id: null }], 'an active session does not replace a revoked grant');
    }
    await role(db, 'service_role');
    assert.deepEqual((await db.query('select id from studio_outbox')).rows, [], 'internal feedback and knowledge do not queue outbound messages');
  } finally { await db.close(); }
});
