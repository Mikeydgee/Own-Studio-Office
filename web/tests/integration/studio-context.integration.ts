import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { parseDraft } from '../../lib/draft.ts';
import { usedMeasurementDependencies } from '../../lib/studio-measurement-claims.ts';

const owner = '20d94460-c032-4ab3-99a3-3a5b2df37c4e';
const ownerSession = '20d94460-c032-4ab3-99a3-3a5b2df37c4f';

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id),
      created_at timestamptz default now(), updated_at timestamptz default now(),
      factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet);
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant select on auth.sessions to service_role;
  `);
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  for (const filename of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(filename, migrations), 'utf8'));
  }
  await db.query('insert into auth.users values ($1)', [owner]);
  await db.query('insert into auth.sessions(id,user_id,aal) values ($1,$2,$3)', [ownerSession, owner, 'aal2']);
  await db.query("insert into public.studio_members(user_id,role) values ($1, 'owner')", [owner]);
  return db;
}

const fixture = await install();
try {
  await test('database enforces same-project room and inherits scope on a real handoff', async () => {
    const row = await fixture.query<{ id: string }>(
      "insert into public.studio_projects (title,project_type,rooms) values ('Example A','Residential','{Kitchen}'),('Example B','Residential','{Kitchen}') returning id"
    );
    const a = row.rows[0].id, b = row.rows[1].id;
    const { rows: rooms } = await fixture.query<{ id: string; project_id: string }>("select id,project_id from public.studio_project_rooms where name='Kitchen'");
    const kitchen = rooms.find((room) => room.project_id === a)!.id;
    assert.equal(rooms.length, 2);
    await assert.rejects(fixture.query(
      "insert into public.studio_chat_messages(author,body,studio_project_id,context_room_id,owner_user_id) values ('owner','Example',$1,$2,$3)",
      [b, kitchen, owner]), /studio_chat_room_project_match/);
    await assert.rejects(fixture.query(
      "insert into public.studio_tasks(title,detail,lane,agent,context_project_id,context_room_id) values ('Measure','Fixture','Home','meredith',$1,$2)",
      [b, kitchen]), /studio_task_room_project_match/);
    const { rows: [source] } = await fixture.query<{ id: string }>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by,context_project_id,context_room_id) values ('Return','Fixture','Home','meredith','review',$1,$2,$3) returning id",
      [owner, a, kitchen]);
    await fixture.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, aal: 'aal2', session_id: ownerSession })]);
    await fixture.exec('set role authenticated');
    const { rows: [handoff] } = await fixture.query<{ task: string }>(
      "select public.studio_send_handoff($1,'michael','Check survey','Check the whole record','{}'::jsonb,null) as task", [source.id]);
    assert.ok(handoff.task);
    const { rows: [child] } = await fixture.query("select context_project_id,context_room_id,project_id from public.studio_tasks where id=$1", [handoff.task]);
    assert.deepEqual(child, { context_project_id: a, context_room_id: kitchen, project_id: null });
    await fixture.exec('reset role');
  });
  await test('a corrected draft dependency blocks queued mail without invalidating unrelated work', async () => {
    const { rows: [project] } = await fixture.query<{id: string}>(
      "insert into public.studio_projects(title,project_type,rooms) values ('Survey fixture','Residential','{Kitchen}') returning id");
    const { rows: [room] } = await fixture.query<{id: string}>('select id from public.studio_project_rooms where project_id=$1',[project.id]);
    const { rows: [drawing] } = await fixture.query<{id: string}>(
      "insert into public.studio_drawing_issues(project_id,drawing_ref,revision,issued_on) values ($1,'Survey sheet','A','2026-12-15') returning id",[project.id]);
    await fixture.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, aal: 'aal2', session_id: ownerSession })]);
    await fixture.exec('set role authenticated');
    const result = await fixture.query<{id: string}>(
      "select public.studio_record_project_measurement($1,$2,null,0,'ceiling-height',2430,$3,'Site survey first measurement') as id",[project.id,room.id,drawing.id]);
    const fact = result.rows[0].id;
    assert.ok(fact);
    await fixture.exec('reset role');
    const { rows: [linked] } = await fixture.query<{id: string}>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by,context_project_id,context_room_id,context_draft_dependencies) values ('Dependent detail','Fixture','Home','meredith','review',$1,$2,$3,$4::jsonb) returning id",
      [owner,project.id,room.id,JSON.stringify([{ id: fact, revision: 1 }])]);
    const { rows: [approved] } = await fixture.query<{id: string}>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by,context_project_id,context_room_id,context_draft_dependencies) values ('Approved detail','Fixture','Home','meredith','review',$1,$2,$3,$4::jsonb) returning id",
      [owner,project.id,room.id,JSON.stringify([{ id: fact, revision: 1 }])]);
    const { rows: [clean] } = await fixture.query<{id: string}>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by) values ('Unrelated','Fixture','Home','meredith','review',$1) returning id",[owner]);
    const stale = (id: string) => fixture.query<{stale: boolean}>('select public.studio_task_evidence_stale($1) as stale',[id]).then((r) => r.rows[0].stale);
    await fixture.exec('set role authenticated');
    assert.equal(await stale(linked.id), false);
    const mail = async (task: string, subject: string) => (await fixture.query<{id: string}>(
      "insert into studio_outbox(task_id,recipient,subject,body) values($1,'test@example.invalid',$2,'Original approval') returning id", [task,subject])).rows[0].id;
    const approvedMail = await mail(approved.id, 'Previously approved');
    const cleanMail = await mail(clean.id, 'Other fixture');
    const corrected = await fixture.query<{id: string}>(
      "select public.studio_record_project_measurement($1,$2,$3,1,'ceiling-height',2410,$4,'Repeat site survey') as id",[project.id,room.id,fact,drawing.id]);
    assert.equal(corrected.rows[0].id, fact);
    assert.equal(await stale(linked.id), true);
    assert.equal(await stale(clean.id), false);
    await assert.rejects(fixture.query("insert into studio_outbox(task_id,recipient,subject,body) values($1,'test@example.invalid','Fixture','Test')",[linked.id]), /Recheck changed measurements/);
    const status = async (id: string) => (await fixture.query(
      "select status,context_evidence_blocked,body from studio_outbox where id=$1", [id])).rows[0];
    assert.deepEqual(await status(approvedMail), { status: 'attention', context_evidence_blocked: true, body: 'Original approval' });
    assert.deepEqual(await status(cleanMail), { status: 'queued', context_evidence_blocked: false, body: 'Original approval' });
    assert.equal((await fixture.query('select * from public.studio_retry_mail($1)', [approvedMail])).rows.length, 0);
    await fixture.exec('set role service_role');
    assert.equal((await fixture.query('select * from public.studio_api_claim_mail($1)', [approvedMail])).rows.length, 0);
    assert.equal((await fixture.query<{id: string}>('select id from public.studio_claim_mail()')).rows[0].id, cleanMail);
    await fixture.exec('reset role');
    await fixture.query("update public.studio_outbox set status='sent' where id=$1", [cleanMail]);
  });
  await test('a voided source never dispatches an approved dependent draft and next mail can proceed', async () => {
    await fixture.exec('reset role');
    await fixture.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, aal: 'aal2', session_id: ownerSession })]);
    const { rows: [project] } = await fixture.query<{id: string}>(
      "insert into public.studio_projects(title,project_type,rooms) values ('Voided survey fixture','Residential','{Kitchen}') returning id");
    const { rows: [room] } = await fixture.query<{id: string}>('select id from public.studio_project_rooms where project_id=$1', [project.id]);
    const { rows: [drawing] } = await fixture.query<{id: string}>(
      "insert into public.studio_drawing_issues(project_id,drawing_ref,revision,issued_on) values ($1,'Voidable survey','A','2026-12-15') returning id", [project.id]);
    await fixture.exec('set role authenticated');
    const { rows: [fact] } = await fixture.query<{id: string}>(
      "select public.studio_record_project_measurement($1,$2,null,0,'ceiling-height',2390,$3,'Verified original survey') as id", [project.id,room.id,drawing.id]);
    assert.ok(fact.id);
    await fixture.exec('reset role');
    const { rows: [dependent] } = await fixture.query<{id: string}>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by,context_project_id,context_room_id,context_draft_dependencies) values ('Void dependency','Fixture','Home','meredith','review',$1,$2,$3,$4::jsonb) returning id",
      [owner,project.id,room.id,JSON.stringify([{ id: fact.id, revision: 1 }])]);
    const { rows: [clear] } = await fixture.query<{id: string}>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by) values ('Still good','Fixture','Home','meredith','review',$1) returning id", [owner]);
    await fixture.exec('set role authenticated');
    const { rows: [staleMail] } = await fixture.query<{id: string}>(
      "insert into studio_outbox(task_id,recipient,subject,body) values($1,'test@example.invalid','Dependent','Hold this one') returning id", [dependent.id]);
    const { rows: [clearMail] } = await fixture.query<{id: string}>(
      "insert into studio_outbox(task_id,recipient,subject,body) values($1,'test@example.invalid','Independent','Keep this one') returning id", [clear.id]);
    assert.equal((await fixture.query<{voided: boolean}>(
      'select public.studio_void_drawing_issue($1,$2) as voided', [project.id,drawing.id])).rows[0].voided, true);
    await fixture.exec('set role service_role');
    assert.equal((await fixture.query<{id: string}>('select id from public.studio_claim_mail()')).rows[0].id, clearMail.id);
    const { rows: [held] } = await fixture.query('select status,context_evidence_blocked,body from studio_outbox where id=$1', [staleMail.id]);
    assert.deepEqual(held, { status: 'attention', context_evidence_blocked: true, body: 'Hold this one' });
    await fixture.exec('reset role');
  });
  const { rows: [gate] } = await fixture.query<{installed: boolean}>(
    "select to_regprocedure('public.studio_approve_review_email(uuid,uuid,text,text,text,text,text)') is not null as installed");
  assert.equal(gate.installed, true, 'The context release gate requires the integrated review approval lane.');
  await test('review revision and measurement gates compose without changing an approved payload', async () => {
    await fixture.exec('reset role');
    await fixture.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, aal: 'aal2', session_id: ownerSession })]);
    const { rows: [project] } = await fixture.query<{id: string}>(
      "insert into public.studio_projects(title,project_type,rooms) values ('Cross-lane approval','Residential','{Kitchen}') returning id");
    const { rows: [room] } = await fixture.query<{id: string}>('select id from public.studio_project_rooms where project_id=$1', [project.id]);
    const { rows: [drawing] } = await fixture.query<{id: string}>(
      "insert into public.studio_drawing_issues(project_id,drawing_ref,revision,issued_on) values ($1,'Review survey','A','2026-12-15') returning id", [project.id]);
    const { rows: [fact] } = await fixture.query<{id: string}>(
      "select public.studio_record_project_measurement($1,$2,null,0,'ceiling-height',2480,$3,'Cited verified survey') as id", [project.id,room.id,drawing.id]);
    assert.ok(fact.id);
    type Draft = { id: string; approval_revision: string };
    const makeDraft = async (title: string) => (await fixture.query<Draft>(
      "insert into public.studio_tasks(title,detail,lane,agent,status,created_by,context_project_id,context_room_id,context_draft_dependencies) values ($1,'Fixture','Home','meredith','review',$2,$3,$4,$5::jsonb) returning id,approval_revision",
      [title,owner,project.id,room.id,JSON.stringify([{ id: fact.id, revision: 1 }])])).rows[0];
    const approvedDraft = await makeDraft('Approve current evidence');
    const notApprovedDraft = await makeDraft('Confirm stale measurement fails approval');
    const oldReview = await makeDraft('Confirm stale review fails approval');
    await fixture.exec('set role authenticated');
    const requestApproval = async (draft: Draft) => (await fixture.query<{result: string}>(
      "select public.studio_approve_review_email($1,$2,'client@example.invalid','Exact reviewed subject','Exact reviewed content',null,'Desk <desk@example.invalid>') as result",
      [draft.id,draft.approval_revision])).rows[0].result;
    const outbox = async () => (await fixture.query<{ id: string; status: string; context_evidence_blocked: boolean; approval_snapshot: unknown; subject: string; body: string; recipient: string; approved_by: string }>(
      "select id,status,context_evidence_blocked,approval_snapshot,subject,body,recipient,approved_by from studio_outbox where task_id=$1", [approvedDraft.id])).rows[0];
    assert.equal(await requestApproval(approvedDraft), 'queued');
    const original = await outbox();
    assert.ok(original.approval_snapshot);
    assert.equal((await fixture.query<{saved: boolean}>(
      "select public.studio_set_task_acceptance($1,'Revised scope for the review','Keep the source in the review') as saved", [oldReview.id])).rows[0].saved, true);
    assert.equal(await requestApproval(oldReview), 'stale');
    assert.equal((await fixture.query<{id: string}>(
      "select public.studio_record_project_measurement($1,$2,$3,1,'ceiling-height',2460,$4,'Cited revised survey') as id",
      [project.id,room.id,fact.id,drawing.id])).rows[0].id, fact.id);
    await assert.rejects(requestApproval(notApprovedDraft), /Recheck changed measurements/);
    assert.deepEqual(await outbox(), { ...original, status: 'attention', context_evidence_blocked: true });
    assert.equal((await fixture.query('select * from public.studio_retry_mail($1)', [original.id])).rows.length, 0);
    await fixture.exec('reset role');
  });
  await test('criteria revision holds both approval routes until a claimed internal re-draft finishes', async () => {
    await fixture.exec('reset role');
    await fixture.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, aal: 'aal2', session_id: ownerSession })]);
    const sections = JSON.stringify({ summary: 'Previously reviewed', nextAction: 'Review', draft: 'Original words', missing: [] });
    type Draft = { id: string; approval_revision: string; status: string };
    const makeDraft = async (title: string, draft: string | null) => (await fixture.query<Draft>(
      "insert into studio_tasks(title,detail,lane,agent,status,created_by,work_goal,draft_sections) values ($1,'Fixture','Home','meredith','review',$2,'Initial goal',$3::jsonb) returning id,approval_revision,status",
      [title,owner,draft])).rows[0];
    const edited = await makeDraft('Material criteria', sections);
    const unworked = await makeDraft('Not yet drafted', null);
    const approved = await makeDraft('Retain prior approval', sections);
    const paused = await makeDraft('Keep the question pause', sections);
    const { rows: [template] } = await fixture.query<{id: string}>(
      "insert into studio_email_templates(name,use_case,status,version) values('Fixture','general','approved',1) returning id");
    await fixture.query("insert into studio_email_template_revisions(template_id,revision,subject,body,change_note,status) values($1,1,'Template fixture','Template copy','Fixture creation','approved')", [template.id]);
    await fixture.exec('set role authenticated');
    const status = async (task: string) => (await fixture.query<Draft>(
      'select id,approval_revision,status from studio_tasks where id=$1', [task])).rows[0];
    const criteria = async (task: string, goal: string, outcome: string) => (await fixture.query<{saved: boolean}>(
      'select public.studio_set_task_acceptance($1,$2,$3) as saved', [task,goal,outcome])).rows[0].saved;
    const approve = async (task: Draft) => (await fixture.query<{result: string}>(
      "select public.studio_approve_review_email($1,$2,'criteria@example.invalid','Reviewed fixture','Original words',null,'Desk <desk@example.invalid>') as result",
      [task.id,task.approval_revision])).rows[0].result;
    const templateMail = async (task: string) => (await fixture.query<{id: string | null}>(
      "select public.studio_queue_template_mail($1,$2,'criteria@example.invalid','{}'::jsonb) as id", [task,template.id])).rows[0].id;
    assert.equal(await criteria(edited.id, ' Initial goal ', ''), true);
    assert.equal((await status(edited.id)).approval_revision, edited.approval_revision);
    assert.equal(await criteria(unworked.id, 'First work goal', 'Content matches the brief'), true);
    assert.ok(await templateMail(unworked.id));
    assert.equal(await approve(approved), 'queued');
    assert.equal(await criteria(approved.id, 'Do not alter active approval', ''), false);
    assert.equal(await criteria(edited.id, 'Revised goal', 'Check the new terms'), true);
    assert.equal((await status(edited.id)).status, 'review');
    assert.equal(await approve(edited), 'stale');
    const refreshedWhileHeld = await status(edited.id);
    await assert.rejects(approve(refreshedWhileHeld), /Re-draft after changing the task criteria/);
    await assert.rejects(templateMail(edited.id), /Re-draft after changing the task criteria/);
    await assert.rejects(fixture.query(
      "insert into studio_outbox(task_id,recipient,subject,body) values($1,'criteria@example.invalid','Direct task mail','Old copy')",
      [edited.id]), /Re-draft after changing the task criteria/);

    await fixture.exec('reset role');
    await fixture.query("update studio_outbox set status='sent' where task_id=$1", [approved.id]);
    const outbox = async () => (await fixture.query('select * from studio_outbox where task_id=$1', [approved.id])).rows[0];
    const frozen = await outbox();
    await fixture.exec('set role authenticated');
    assert.equal(await criteria(approved.id, 'New criteria after issue', ''), true);
    assert.deepEqual(await outbox(), frozen);
    const reDraft = async (task: string) => (await fixture.query<{queued: boolean}>(
      'select public.studio_redraft_for_criteria($1) as queued', [task])).rows[0].queued;
    assert.equal(await reDraft(approved.id), false);
    assert.ok((await fixture.query<{id: string}>("select public.studio_raise_task_question($1,'Which material was agreed?') as id", [paused.id])).rows[0].id);
    assert.equal(await criteria(paused.id, 'Compare agreed materials', ''), true);
    assert.equal(await reDraft(paused.id), false);
    assert.equal((await status(paused.id)).status, 'review');
    assert.equal(await reDraft(edited.id), true);

    await fixture.exec('set role service_role');
    const { rows: [claimed] } = await fixture.query<{claim_token: string}>(
      'select claim_token from public.studio_claim_task($1)', [edited.id]);
    assert.ok(claimed.claim_token);
    await fixture.exec('set role authenticated');
    assert.equal(await criteria(edited.id, 'Do not edit an active claim', ''), false);
    await fixture.exec('set role service_role');
    await assert.rejects(fixture.query(
      'update studio_tasks set context_criteria_needs_redraft=false where id=$1', [edited.id]), /Save a new reviewed draft/);
    await fixture.query(
      "update studio_tasks set status='review',result='Review against revised criteria',draft_sections=$3::jsonb,context_criteria_needs_redraft=false,claim_token=null where id=$1 and claim_token=$2",
      [edited.id,claimed.claim_token,JSON.stringify({ summary: 'Revised evidence', nextAction: 'Review', draft: 'New words', missing: [] })]);
    await fixture.exec('set role authenticated');
    assert.equal(await approve(edited), 'stale');
    assert.equal(await approve(refreshedWhileHeld), 'stale');
    assert.ok(await templateMail(edited.id));
    await fixture.exec('reset role');
  });
  await test('correcting an unused supplied measurement does not stale a cited review', async () => {
    await fixture.exec('reset role');
    await fixture.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, aal: 'aal2', session_id: ownerSession })]);
    const { rows: [project] } = await fixture.query<{id: string}>(
      "insert into studio_projects(title,project_type,rooms) values ('Cited dependencies','Residential','{Kitchen}') returning id");
    const { rows: [room] } = await fixture.query<{id: string}>('select id from studio_project_rooms where project_id=$1', [project.id]);
    const { rows: [drawing] } = await fixture.query<{id: string}>(
      "insert into studio_drawing_issues(project_id,drawing_ref,revision,issued_on) values ($1,'Citations survey','A','2026-12-15') returning id", [project.id]);
    const record = async (id: string | null, revision: number, metric: string, mm: number) =>
      (await fixture.query<{id: string}>(
        "select studio_record_project_measurement($1,$2,$3,$4,$5,$6,$7,'Verified fixture survey') as id",
        [project.id,room.id,id,revision,metric,mm,drawing.id])).rows[0].id;
    const height = await record(null, 0, 'ceiling-height', 2400);
    const width = await record(null, 0, 'clear-width', 2880);
    const measurements = [
      { id: height, roomId: room.id, revision: 1, metric: 'ceiling-height', valueMm: 2400 },
      { id: width, roomId: room.id, revision: 1, metric: 'clear-width', valueMm: 2880 }
    ];
    const draft = 'The measured ceiling height is 2400 mm.';
    const result = parseDraft(JSON.stringify({ summary: 'Fixture review', nextAction: 'Review the reply', missing: [], draft,
      measurementReferences: [{ ...measurements[0], section: 'draft', quote: draft }] }), { measurementEvidence: measurements });
    assert.equal(result?.draft, draft);
    const dependencies = usedMeasurementDependencies(result?.measurementReferences);
    assert.deepEqual(dependencies, [{ id: height, revision: 1 }]);
    const { rows: [task] } = await fixture.query<{id: string}>(
      "insert into studio_tasks(title,detail,lane,agent,status,created_by,context_project_id,context_room_id,context_draft_dependencies) values ('Cited dependency','Fixture','Home','meredith','review',$1,$2,$3,$4::jsonb) returning id",
      [owner, project.id, room.id, JSON.stringify(dependencies)]);
    const isStale = async () => (await fixture.query<{stale: boolean}>(
      'select studio_task_evidence_stale($1) as stale', [task.id])).rows[0].stale;
    assert.equal(await record(width, 1, 'clear-width', 2890), width);
    assert.equal(await isStale(), false);
    assert.equal(await record(height, 1, 'ceiling-height', 2410), height);
    assert.equal(await isStale(), true);
  });
} finally {
  await fixture.close();
}
