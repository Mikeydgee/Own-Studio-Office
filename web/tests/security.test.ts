import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { londonTime } from '../lib/studio-time.ts';
import { projectQuestions, verifiedProposal } from '../lib/project.ts';
import { decisionCostPence } from '../lib/project-decisions.ts';
import { enquiryLane, isEnquiryId, studioDate } from '../lib/studio.ts';
import { verifyBriefSignature } from '../lib/signed-event.ts';
import { workerState, type WorkerRun } from '../lib/worker-health.ts';

test('brief signatures authenticate the exact input and expire', () => {
  const secret = 'a'.repeat(42);
  const now = 1796766300000;
  const timestamp = String(now / 1000);
  const body = '{"eventId":"ed_12"}';
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  assert.equal(verifyBriefSignature(secret, timestamp, body, signature, now), true);
  assert.equal(verifyBriefSignature(secret, timestamp, body + ' ', signature, now), false);
  assert.equal(verifyBriefSignature(secret, timestamp, body, signature, now + 300001), false);
  assert.equal(verifyBriefSignature(secret, timestamp, body, 'invalid', now), false);
  assert.equal(verifyBriefSignature('short', timestamp, body, signature, now), false);
});

test('review dates stay on the studio calendar day across BST', () => {
  assert.equal(studioDate('2026-07-07'), '2026-07-07T12:00:00.000Z');
  assert.equal(studioDate('2026-12-08'), '2026-12-08T12:00:00.000Z');
  assert.equal(studioDate('2026-02-31'), null);
});

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002',
  customer: '10000000-0000-4000-8000-000000000003'
};

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}'), ('${ids.customer}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  assert.ok(migrations.length, 'at least one migration');
  const versions = migrations.map((file) => file.match(/^(\d{14})_[a-z0-9_]+\.sql$/)?.[1]);
  assert.ok(versions.every(Boolean), 'migrations use Supabase CLI filenames');
  assert.equal(new Set(versions).size, versions.length, 'migration versions are unique');
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  return db;
}

test('migrations apply in order to a clean Postgres database', async () => {
  const db = await install();
  try {
    const { rows } = await db.query<{ tablename: string; rowsecurity: boolean }>(
      "select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'studio_%'"
    );
    for (const name of ['studio_members', 'studio_tasks', 'studio_outbox', 'studio_projects', 'studio_project_activity',
      'studio_drawing_issues', 'studio_project_decisions', 'studio_notifications', 'studio_runs', 'studio_site_scan', 'studio_site_suggestions']) {
      assert.ok(rows.some((row) => row.tablename === name && row.rowsecurity), `${name} has RLS`);
    }
  } finally {
    await db.close();
  }
});

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal })]);
}

test('office shows the highest-priority visible work, with estimates from successful drafts only', async () => {
  const db = await install();
  const office = async () => (await db.query<{
    agent: string; open_tasks: number; task: { title: string }; typical_draft_seconds: number | null;
  }>('select * from studio_office_work() order by agent')).rows;
  try {
    await db.exec(`
      insert into studio_tasks (title, detail, lane, agent, status, claimed_at) values
        ('Finance work','Private brief','Studio','oscar','review',null),
        ('Queued design','Private brief','Home','meredith','queued',null),
        ('Decide design','Private brief','Home','meredith','review',null),
        ('Delayed draft','Private brief','Home','meredith','running',now() - interval '5 minutes'),
        ('Current design','Private brief','Home','meredith','running',now() - interval '10 seconds'),
        ('Client response','Private brief','Home','pam','running',now() - interval '10 seconds');

      with history as (
        insert into studio_tasks (title, detail, lane, agent, status, claimed_at, result)
        select 'Draft history','Private brief','Home', agent, 'done', now() - interval '1 day', 'Draft'
        from (values ('meredith', 3), ('pam', 2)) as roles(agent, samples), generate_series(1,samples)
        returning id, agent, claimed_at
      ), numbered as (
        select *, row_number() over (partition by agent order by id) as sample from history
      )
      insert into studio_events (task_id, action, at, actor)
      select id, 'Review ready', claimed_at + sample * interval '10 seconds', null from numbered
      union all select id, 'Review ready', claimed_at + interval '1 second', '${ids.staff}'::uuid from numbered
      union all select id, 'Review ready', claimed_at + interval '5 minutes', null from numbered;
    `);
    await assume(db, 'anon');
    await assert.rejects(office(), /permission denied/);
    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual(await office(), []);
    await assume(db, 'authenticated', ids.owner, 'aal1');
    assert.deepEqual(await office(), []);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const staffWork = await office();
    assert.deepEqual(staffWork.map(({ agent, open_tasks, task, typical_draft_seconds }) =>
      [agent, open_tasks, task.title, typical_draft_seconds]),
    [['meredith', 4, 'Current design', 20], ['pam', 1, 'Client response', null]]);
    assert.deepEqual(Object.keys(staffWork[0].task).sort(), ['claimed_at', 'due_at', 'id', 'lane', 'status', 'title']);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.ok((await office()).some((desk) => desk.agent === 'oscar' && desk.task.title === 'Finance work'));
  } finally {
    await db.close();
  }
});

test('task actions enforce MFA and Finance, require a reopen reason, and leave approved mail untouched', async () => {
  const db = await install();
  try {
    const { rows: [{ id }] } = await db.query<{ id: string }>(`insert into studio_tasks(title,detail,lane,agent,status)
      values ('Original','Brief','Home','pam','review') returning id`);
    const modify = async (operation: string, changes: object) => {
      const { rows: [{ saved }] } = await db.query<{ saved: boolean }>('select studio_modify_task($1,$2,$3) as saved', [id, operation, changes]);
      return saved;
    };
    await assume(db, 'authenticated', ids.staff, 'aal1');
    assert.equal(await modify('edit', { title: 'Updated', detail: 'Brief' }), false);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await modify('assign', { agent: 'oscar' }), false);
    assert.equal(await modify('edit', { title: 'Updated', detail: 'Brief' }), true);
    assert.equal(await modify('reschedule', { due: 'invalid' }), false);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await modify('assign', { agent: 'oscar' }), true);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await modify('assign', { agent: 'pam' }), false);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await db.query("select studio_review_task($1,'close')", [id]);
    assert.equal(await modify('reopen', { reason: '  ' }), false);
    assert.equal(await modify('reopen', { reason: 'New figures' }), true);
    await db.query("insert into studio_outbox(task_id, recipient, subject, body) values ($1,'client@example.com','Subject','Approved')", [id]);
    assert.equal(await modify('edit', { title: 'Updated again', detail: 'Another brief' }), false);
    assert.deepEqual((await db.query('select status,reopen_reason,title from studio_tasks')).rows,
      [{ status: 'review', reopen_reason: 'New figures', title: 'Updated' }]);
  } finally {
    await db.close();
  }
});

test('intake attaches private files atomically, awaits review and remains deduplicated after deletion', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const path = `own/${'a'.repeat(64)}/${'b'.repeat(64)}`;
    const entry = { title: 'Plan', detail: 'Kitchen', lane: 'Home', source_event: 'brief:test-files' };
    const save = () => db.query('select studio_finish_intake($1,$2) as saved', [entry, [path]]);
    await assert.rejects(save(), /Intake files are unavailable/);
    await db.query("insert into studio_files(intake_key,path,name,media_type,bytes) values ($1,$2,'plan.pdf','application/pdf',400)",
      [entry.source_event, path]);
    assert.deepEqual((await save()).rows, [{ saved: true }]);
    assert.deepEqual((await save()).rows, [{ saved: false }]);
    assert.deepEqual((await db.query('select * from studio_claim_task()')).rows, []);
    const { rows: [{ id }] } = await db.query<{ id: string }>('select id from studio_tasks');
    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select id from studio_files')).rows, []);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select name from studio_files')).rows, [{ name: 'plan.pdf' }]);
    await assert.rejects(db.query('select path from studio_files'), /permission denied/);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await db.query("select studio_review_task($1,'close')", [id]);
    assert.deepEqual((await db.query('select studio_delete_finished_task($1) as deleted', [id])).rows, [{ deleted: true }]);
    assert.deepEqual((await db.query('select id from studio_files')).rows, []);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select task_id, expires_at<=now() as expired from studio_files')).rows, [{ task_id: null, expired: true }]);
    assert.deepEqual((await save()).rows, [{ saved: false }]);
  } finally {
    await db.close();
  }
});

test('studio data requires current membership and MFA, and finance and sending require the owner', async () => {
  const db = await install();
  try {
    const { rows: [task] } = await db.query<{ id: string }>(`insert into studio_tasks(title, detail, lane, agent, status)
      values ('Brief','Missing height','eDesign','pam','review') returning id`);
    await db.exec("insert into studio_tasks(title, detail, lane, agent) values ('Receipts','Private finance','Studio','oscar')");
    await assume(db, 'anon');
    await assert.rejects(db.exec('select * from studio_tasks'), /permission denied/);

    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select * from studio_tasks')).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal1');
    assert.equal((await db.query('select role from studio_members')).rows.length, 1);
    assert.deepEqual((await db.query('select * from studio_tasks')).rows, []);
    await assert.rejects(db.exec("insert into studio_tasks(title, detail, lane, agent) values ('x','x','Home','pam')"), /row-level security/);
    assert.deepEqual((await db.query('select studio_review_task($1, $2)', [task.id, 'close'])).rows, [{ studio_review_task: false }]);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select title from studio_tasks')).rows, [{ title: 'Brief' }]);
    await assert.rejects(db.exec("insert into studio_tasks(title, detail, lane, agent) values ('x','x','Studio','oscar')"), /row-level security/);
    const mail = "insert into studio_outbox(task_id,recipient,subject,body) values ($1,'a@example.com','Check','Approved words')";
    await assert.rejects(db.query(mail, [task.id]), /row-level security/);
    await assert.rejects(db.exec('select studio_claim_task()'), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select * from studio_tasks')).rows.length, 2);
    await db.query(mail, [task.id]);
    assert.deepEqual((await db.query('select studio_review_task($1, $2)', [task.id, 'close'])).rows, [{ studio_review_task: false }]);
    await assert.rejects(db.query(mail, [task.id]), /duplicate key/);
    await assert.rejects(db.exec("update studio_outbox set body='Changed'"), /permission denied/);
    await assume(db, 'service_role');
    const { rows: [claimed] } = await db.query<{ recipient: string; subject: string; body: string }>(
      'select recipient, subject, body from studio_claim_mail()'
    );
    assert.deepEqual(claimed, { recipient: 'a@example.com', subject: 'Check', body: 'Approved words' });
    assert.deepEqual((await db.query('select * from studio_claim_mail()')).rows, []);
    await db.exec("update studio_outbox set claimed_at = now() - interval '5 minutes'");

    await db.exec('reset role');
    await db.query('update studio_members set enabled = false where user_id=$1', [ids.owner]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query('select * from studio_outbox')).rows, []);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select * from studio_claim_mail()')).rows, []);
    assert.deepEqual((await db.query('select status from studio_outbox')).rows, [{ status: 'attention' }]);
  } finally {
    await db.close();
  }
});

test('the task worker leases work and replaces expired claims', async () => {
  const db = await install();
  try {
    await db.exec("insert into studio_tasks(title, detail, lane, agent) values ('Brief','Check scope','eDesign','pam')");
    await assume(db, 'service_role');
    const first = (await db.query<{ id: string; claim_token: string; attempts: number }>('select * from studio_claim_task()')).rows[0];
    assert.equal(first.attempts, 1);
    assert.deepEqual((await db.query('select * from studio_claim_task()')).rows, []);
    await db.exec("update studio_tasks set claimed_at = now() - interval '5 minutes'");
    const second = (await db.query<{ id: string; claim_token: string; attempts: number }>('select * from studio_claim_task()')).rows[0];
    assert.equal(second.id, first.id);
    assert.equal(second.attempts, 2);
    assert.notEqual(second.claim_token, first.claim_token);
    assert.deepEqual((await db.query("update studio_tasks set result = 'stale' where id=$1 and claim_token=$2 returning id",
      [first.id, first.claim_token])).rows, []);
  } finally {
    await db.close();
  }
});

test('enquiry types route to the right work lane', () => {
  assert.equal(enquiryLane('e-design'), 'eDesign');
  assert.equal(enquiryLane('Hospitality fit-out'), 'Commercial');
  assert.equal(enquiryLane('Residential'), 'Home');
  assert.equal(enquiryLane('General enquiry'), 'Studio');
  assert.equal(isEnquiryId(['10000000-0000-4000-8000-000000000001']), false);
});

test('the enquiry reader sees the live projection with one matching profile and no source-table privileges', async () => {
  const db = await install();
  try {
    await db.exec(`
      create table public.enquiries (
        id uuid primary key, name text, email text, phone text, project_type text,
        message text, reference text, status text, created_at timestamptz
      );
      create table public.profiles (
        email text, company text, account_status text, capability_overrides jsonb
      );
      alter table public.enquiries enable row level security;
      alter table public.enquiries force row level security;
      alter table public.profiles enable row level security;
      alter table public.profiles force row level security;
      insert into public.enquiries values
        (gen_random_uuid(), 'Example person', 'ONE@example.com ', '01632 960000', 'Residential',
          'A living room brief', 'EN-001', 'new', now()),
        (gen_random_uuid(), 'Example shop', 'two@example.com', null, 'Commercial',
          'A retail brief', 'EN-002', 'new', now()),
        (gen_random_uuid(), 'Example enquirer', 'three@example.com', null, 'General',
          'An initial question', 'EN-003', 'new', now());
      insert into public.profiles values
        ('one@example.com', 'Example Business', 'active', '{"private":true}'),
        ('two@example.com', 'First Profile', 'active', null),
        ('two@example.com', 'Second Profile', 'pending', null),
        ('unrelated@example.com', 'Unrelated Business', 'active', null);
    `);
    await db.exec(`
      create role source_operator createrole;
      alter table public.enquiries owner to source_operator;
      alter table public.profiles owner to source_operator;
      grant usage, create on schema public to source_operator;
      do $$ begin execute format('grant create on database %I to source_operator', current_database()); end $$;
      set session authorization source_operator;
    `);
    const bridge = await readFile(new URL('../integrations/source-bridge.sql', import.meta.url), 'utf8');
    await db.exec(bridge);
    await db.exec(bridge);
    await db.exec('reset session authorization; set session authorization own_studio_enquiry_reader');
    assert.deepEqual((await db.query(`select reference, contact_name, phone, brief, company, account_match, account_status
      from own_studio_bridge.enquiry_feed order by reference`)).rows, [
      { reference: 'EN-001', contact_name: 'Example person', phone: '01632 960000', brief: 'A living room brief',
        company: 'Example Business', account_match: 'matched', account_status: 'active' },
      { reference: 'EN-002', contact_name: 'Example shop', phone: null, brief: 'A retail brief',
        company: null, account_match: 'ambiguous', account_status: null },
      { reference: 'EN-003', contact_name: 'Example enquirer', phone: null, brief: 'An initial question',
        company: null, account_match: 'unmatched', account_status: null }
    ]);
    assert.deepEqual((await db.query("select has_table_privilege('own_studio_bridge.enquiry_feed', 'UPDATE') as can_update")).rows,
      [{ can_update: false }]);
    await assert.rejects(db.exec("update own_studio_bridge.enquiry_feed set status = 'changed'"), /permission denied|cannot update view/);
    await assert.rejects(db.exec('select * from public.enquiries'), /permission denied/);
    await assert.rejects(db.exec('select * from public.profiles'), /permission denied/);
    await assert.rejects(db.exec('set role own_studio_enquiry_view_owner'), /permission denied/);
    await db.exec('set session authorization authenticated');
    await assert.rejects(db.exec('select * from own_studio_bridge.enquiry_feed'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('Meredith extracts only evidenced missing facts and prompts for the rest', () => {
  const project = {source_brief: 'Kitchen and Study. Completion is 7 July 2027. Budget £32,000.', location: 'Nottingham',
    rooms: [], team: [], description: null, budget: null, budget_label: null, start_date: null, target_date: null,
    client_name: null, client_company: null};
  const proposal = verifiedProposal({
    rooms: { value: ['Kitchen', 'Study'], evidence: 'Kitchen and Study.' },
    target_date: { value: '2027-07-07', evidence: 'Completion is 7 July 2027.' },
    budget: { value: '£32,000', evidence: 'Budget £32,000.' },
    location: { value: 'Nottingham', evidence: 'Nottingham' },
    start_date: { value: '2027-01-01', evidence: 'Completion is 7 July 2027.' },
    client_name: { value: 'Jordan', evidence: 'Jordan approved' },
    signoff_status: { value: 'signed', evidence: 'Kitchen and Study.' }
  }, project);
  assert.deepEqual(Object.keys(proposal), ['rooms', 'target_date', 'budget']);
  assert.ok(projectQuestions(project, proposal).includes('start_date'));
  assert.ok(!projectQuestions(project, proposal).includes('budget'));
});

test('project review is fenced, preserves confirmed facts, and final sign-off requires the owner and cleared snags', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select * from studio_projects')).rows, []);
    await assert.rejects(db.exec("insert into studio_projects(title,project_type) values ('X','Residential')"), /row-level security/);
    await assume(db, 'authenticated', ids.staff, 'aal1');
    assert.deepEqual((await db.query('select * from studio_projects')).rows, []);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const {rows: [project]} = await db.query<{id:string}>("insert into studio_projects(title,project_type) values ('Test house','Residential') returning id");
    await db.query("update studio_projects set location='Nottingham', progress=60, open_snags=1 where id=$1", [project.id]);
    const request = "select studio_project_signoff($1, 'request', '') as ok";
    assert.equal((await db.query<{ok:boolean}>(request, [project.id])).rows[0].ok, false);
    const {rows:[task]} = await db.query<{id:string}>(`insert into studio_tasks(title,detail,lane,agent,project_id)
      values ('Review','Read the brief','Home','meredith',$1) returning id`, [project.id]);
    await assert.rejects(db.query(`insert into studio_tasks(title,detail,lane,agent,project_id)
      values ('Review','Read the brief','Home','michael',$1)`, [project.id]), /row-level security/);
    await assume(db,'service_role');
    const proof = JSON.stringify({ description:{value:'Room design',evidence:'Room design'}, location:{value:'Other',evidence:'Other'} });
    await db.query("update studio_tasks set status='review', project_proposal=$1, project_version=1 where id=$2", [proof,task.id]);
    await assume(db,'authenticated',ids.staff,'aal2');
    const apply = 'select studio_apply_project_review($1) as ok';
    assert.equal((await db.query<{ok:boolean}>(apply,[task.id])).rows[0].ok, false);
    await assume(db,'service_role');
    await db.query('update studio_tasks set project_version=2 where id=$1',[task.id]);
    await assume(db,'authenticated',ids.staff,'aal2');
    assert.equal((await db.query<{ok:boolean}>(apply,[task.id])).rows[0].ok, true);
    assert.deepEqual((await db.query('select description,location from studio_projects where id=$1',[project.id])).rows,
      [{description:'Room design',location:'Nottingham'}]);
    await db.query('update studio_projects set open_snags=0 where id=$1',[project.id]);
    assert.equal((await db.query<{ok:boolean}>(request,[project.id])).rows[0].ok, true);
    const record = "select studio_project_signoff($1, 'record', 'Client approved by email') as ok";
    assert.equal((await db.query<{ok:boolean}>(record,[project.id])).rows[0].ok, false);
    await assume(db,'authenticated',ids.owner,'aal2');
    assert.equal((await db.query<{ok:boolean}>(record,[project.id])).rows[0].ok, true);
    assert.deepEqual((await db.query('select status,signoff_status,progress from studio_projects where id=$1',[project.id])).rows,
      [{status:'completed',signoff_status:'signed',progress:100}]);
    assert.ok((await db.query<{text:string}>('select text from studio_project_activity where project_id=$1',[project.id])).rows
      .some((row)=>row.text === 'Recorded final sign-off.'));
  } finally {
    await db.close();
  }
});

test('drawing issues record client deliveries for verified staff and preserve owner corrections', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const { rows: [project, other] } = await db.query<{ id: string }>(`insert into studio_projects(title,project_type)
      values ('Studio test','Residential'), ('Other project','Commercial') returning id`);
    const insert = `insert into studio_drawing_issues(project_id,drawing_ref,revision,issued_on,email_subject)
      values ($1,$2,$3,$4,'Client issue') returning id, recorded_by`;
    const args = [project.id, 'OWN-101.dwg', 'P01', '2025-12-08'];
    const { rows: [issue] } = await db.query<{ id: string; recorded_by: string }>(insert, args);
    assert.equal(issue.recorded_by, ids.staff);
    await assert.rejects(db.query(insert, [project.id, 'own-101.DWG', 'p01', '2025-12-08']), /duplicate key/);
    await assert.rejects(db.query(insert, [project.id, 'OWN-101.dwg', 'P02', 'infinity']), /check constraint/);
    await db.query(insert, [other.id, 'OWN-101.dwg', 'P01', '2025-12-08']);
    const correct = async (projectId = project.id) => (await db.query<{ corrected: boolean }>(
      'select studio_void_drawing_issue($1,$2) as corrected', [projectId, issue.id]
    )).rows[0].corrected;
    assert.equal(await correct(), false);
    await assert.rejects(db.query("update studio_drawing_issues set revision='P03' where id=$1", [issue.id]), /permission denied/);

    await assume(db, 'authenticated', ids.staff, 'aal1');
    assert.deepEqual((await db.query('select id from studio_drawing_issues')).rows, []);
    await assert.rejects(db.query(insert, args), /row-level security/);
    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select id from studio_drawing_issues')).rows, []);
    await assume(db, 'anon');
    await assert.rejects(db.query('select id from studio_drawing_issues'), /permission denied/);
    await assert.rejects(correct(), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await correct(other.id), false);
    assert.equal(await correct(), true);
    assert.equal(await correct(), false);
    assert.deepEqual((await db.query('select voided_by from studio_drawing_issues where id=$1', [issue.id])).rows, [{ voided_by: ids.owner }]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const { rows: [replacement] } = await db.query<{ id: string }>(insert, args);
    assert.notEqual(replacement.id, issue.id);
  } finally {
    await db.close();
  }
});

test('project decision costs distinguish unknown, no change and signed amounts in GBP', () => {
  assert.equal(decisionCostPence(''), null);
  assert.equal(decisionCostPence('0'), 0);
  assert.equal(decisionCostPence('1234.59'), 123459);
  assert.equal(decisionCostPence('-1234.59'), -123459);
  for (const value of ['£12', '1e3', '0.001', '10000000', '2.']) assert.equal(decisionCostPence(value), undefined);
});

test('project decisions link same-project issues, require owner evidence and reject stale outcomes', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const { rows: [project, other] } = await db.query<{ id: string }>(`insert into studio_projects(title,project_type)
      values ('Studio test','Residential'), ('Other project','Commercial') returning id`);
    const { rows: [drawing] } = await db.query<{ id: string }>(`insert into studio_drawing_issues(project_id,drawing_ref,revision,issued_on)
      values ($1,'OWN-101','P03','2025-12-08') returning id`, [project.id]);
    const insert = `insert into studio_project_decisions(project_id,drawing_issue_id,title,detail,kind,cost_impact_pence)
      values ($1,$2,'Move pendant','Move the pendant over the island.','scope_change',45000) returning id,version`;
    await assert.rejects(db.query(insert, [other.id, drawing.id]), /current drawing issue/);
    const { rows: [decision] } = await db.query<{ id: string; version: number }>(insert, [project.id, drawing.id]);
    assert.equal(decision.version, 1);
    const outcome = async (version: number, note = 'Client approved issue P03 by email.', type = 'approved', entry = decision.id) =>
      (await db.query<{ saved: boolean }>('select studio_resolve_project_decision($1,$2,$3,$4,$5,$6) saved',
        [project.id, entry, version, type, '2025-12-08', note])).rows[0].saved;
    assert.equal(await outcome(1), false);
    await assert.rejects(db.query("update studio_project_decisions set status='approved' where id=$1", [decision.id]), /permission denied/);
    await db.query('update studio_project_decisions set programme_days=3 where id=$1', [decision.id]);

    await assume(db, 'authenticated', ids.owner, 'aal1');
    assert.equal(await outcome(2), false);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await outcome(1), false);
    assert.equal(await outcome(2, ''), false);
    assert.equal(await outcome(2), true);
    assert.equal(await outcome(2), false);
    await db.query('select studio_void_drawing_issue($1,$2)', [project.id, drawing.id]);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const edited = await db.query('update studio_project_decisions set programme_days=4 where id=$1 returning id', [decision.id]);
    assert.deepEqual(edited.rows, []);
    await assert.rejects(db.query(insert, [project.id, drawing.id]), /current drawing issue/);
    const { rows: [replacement] } = await db.query<{ id: string }>(insert, [project.id, null]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await outcome(1, 'Client declined the change.', 'declined', replacement.id), true);
    assert.deepEqual((await db.query(`select status,version,programme_days,cost_impact_pence,resolved_by
      from studio_project_decisions where id=$1`, [decision.id])).rows,
      [{ status: 'approved', version: 3, programme_days: 3, cost_impact_pence: 45000, resolved_by: ids.owner }]);
    assert.deepEqual((await db.query('select budget,target_date,version from studio_projects where id=$1', [project.id])).rows,
      [{ budget: null, target_date: null, version: 1 }]);
    assert.ok((await db.query<{ text: string }>('select text from studio_project_activity where project_id=$1', [project.id])).rows
      .some(({ text }) => text === 'Recorded approval for a project decision.'));

    for (const [account, aal] of [[ids.staff, 'aal1'], [ids.customer, 'aal2']]) {
      await assume(db, 'authenticated', account, aal);
      assert.deepEqual((await db.query('select id from studio_project_decisions')).rows, []);
      await assert.rejects(db.query(insert, [project.id, null]), /row-level security/);
    }
    await assume(db, 'anon');
    await assert.rejects(db.query('select id from studio_project_decisions'), /permission denied/);
    await assert.rejects(outcome(2), /permission denied/);
  } finally {
    await db.close();
  }
});

test('own.site holds and dismissals survive scans, requests are deduplicated, and a preview queues one owner notice', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const claim = async () => (await db.query<{ id: string | null }>('select studio_claim_site_scan() as id')).rows[0].id;
    const scan = async (id: string, findings: object) => (await db.query<{ saved: boolean }>(
      'select studio_finish_site_scan($1,$2) as saved', [id, JSON.stringify(findings)])).rows[0].saved;
    const lease = await claim();
    assert.ok(lease);
    assert.equal(await claim(), null);
    assert.equal(await scan(lease, { security_nosniff: 'Header absent', seo_title: 'Missing title', customer_alt: 'Missing alt' }), true);
    assert.equal(await scan(lease, {}), false);
    await db.exec("update studio_site_suggestions set state='held' where code='seo_title'; update studio_site_suggestions set state='dismissed' where code='customer_alt';");
    await db.exec("update studio_site_scan set last_attempt_at = now() - interval '20 minutes';");
    assert.equal(await scan((await claim())!, { security_nosniff: 'Still absent', customer_alt: 'Found again' }), true);
    assert.deepEqual((await db.query('select code,state,present from studio_site_suggestions order by code')).rows, [
      { code: 'customer_alt', state: 'dismissed', present: true }, { code: 'security_nosniff', state: 'new', present: true },
      { code: 'seo_title', state: 'held', present: false }
    ]);
    const request = async (actor: string) => (await db.query<{ id: string | null }>(
      "select studio_request_site_work('security_nosniff',$1,'Public header','Prepare repair and preview') as id", [actor])).rows[0].id;
    assert.equal(await request(ids.staff), null);
    assert.ok(await request(ids.owner));
    assert.equal(await request(ids.owner), null);
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from studio_tasks where agent='nick' and source_ref='own.site'")).rows[0].n, 1);
    const update = "update studio_site_suggestions set state='ready', preview_sha=$1, preview_url='https://example.vercel.app' where code='security_nosniff'";
    await db.query(update, ['a'.repeat(40)]);
    await db.query(update, ['a'.repeat(40)]);
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from studio_notifications where kind='site_preview'")).rows[0].n, 1);
    await db.exec("insert into studio_notifications(event_key,kind,created_at) values ('other-notice','worker_failed', now() - interval '1 minute')");
    assert.deepEqual((await db.query("select kind from studio_claim_notification('owner@example.com','site_preview')")).rows, [{ kind: 'site_preview' }]);
    assert.deepEqual((await db.query("select kind from studio_claim_notification('owner@example.com')")).rows, [{ kind: 'worker_failed' }]);
    for (const [account, aal] of [[ids.owner, 'aal1'], [ids.staff, 'aal2']]) {
      await assume(db, 'authenticated', account, aal);
      assert.deepEqual((await db.query('select code from studio_site_suggestions')).rows, []);
    }
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select code from studio_site_suggestions')).rows.length, 3);
    await assert.rejects(db.query("update studio_site_suggestions set state='approved'"), /permission denied/);
    await assert.rejects(request(ids.owner), /permission denied/);
  } finally {
    await db.close();
  }
});

test('daily owner digest runs at eight in London through BST changes', () => {
  assert.deepEqual(londonTime(new Date('2027-01-04T08:00:00Z')), {date:'2027-01-04',hour:8});
  assert.deepEqual(londonTime(new Date('2027-07-04T07:00:00Z')), {date:'2027-07-04',hour:8});
  assert.equal(londonTime(new Date('2027-07-04T08:00:00Z')).hour, 9);
});

test('owner notifications deduplicate decisions, retry with a lease and preserve one daily summary', async () => {
  const db = await install();
  try {
    await assume(db,'service_role');
    const {rows:[task]} = await db.query<{id:string}>(`insert into studio_tasks(title,detail,lane,agent,status,due_at)
      values ('Private client title','Brief','Home','pam','review','2027-01-04T08:00:00Z') returning id`);
    await db.query("update studio_tasks set status='review' where id=$1",[task.id]);
    await db.query("update studio_tasks set status='failed',attempts=2 where id=$1",[task.id]);
    await db.query("update studio_tasks set status='failed',attempts=3 where id=$1",[task.id]);
    const {rows:[mail]} = await db.query<{id:string}>(`insert into studio_outbox(task_id,recipient,subject,body,status)
      values ($1,'client@example.com','Private','Message','queued') returning id`,[task.id]);
    await db.query("update studio_outbox set status='attention' where id=$1",[mail.id]);
    const digest = "select studio_queue_owner_digest('2027-01-04') as queued";
    assert.deepEqual((await db.query(digest)).rows,[{queued:true}]);
    assert.deepEqual((await db.query(digest)).rows,[{queued:false}]);
    const {rows} = await db.query<{kind:string;payload:object}>('select kind,payload from studio_notifications order by kind');
    assert.deepEqual(rows,[
      {kind:'daily_summary',payload:{decisions:1,due:1}},
      {kind:'mail_attention',payload:{}},
      {kind:'task_failed',payload:{}},
      {kind:'task_review',payload:{}}
    ]);
    const claim = 'select * from studio_claim_notification($1)';
    const {rows:[first]} = await db.query<{id:string;claim_token:string}>(claim,['owner@example.com']);
    await db.query("update studio_notifications set claimed_at=now()-interval '5 minutes',created_at=created_at-interval '1 minute' where id=$1",[first.id]);
    const {rows:[second]} = await db.query<{id:string;claim_token:string}>(claim,['owner@example.com']);
    assert.equal(second.id,first.id);
    assert.notEqual(second.claim_token,first.claim_token);
    await db.query("update studio_notifications set claimed_at=now()-interval '5 minutes' where id=$1",[first.id]);
    await db.query(claim,['new-owner@example.com']);
    assert.deepEqual((await db.query('select status from studio_notifications where id=$1',[first.id])).rows,[{status:'expired'}]);
    await assume(db,'authenticated',ids.owner,'aal2');
    await assert.rejects(db.query(claim,['owner@example.com']),/permission denied/);
    await assert.rejects(db.exec('select * from studio_notifications'),/permission denied/);
  } finally {
    await db.close();
  }
});

test('worker availability requires a fresh success or a fresh run following one', () => {
  const now = Date.parse('2027-01-04T12:00:00Z');
  const run = (minutesAgo: number, status: WorkerRun['status']): WorkerRun => ({
    started_at: new Date(now - minutesAgo * 60_000).toISOString(), status, last_error: []
  });
  assert.equal(workerState(null, null, now), 'never');
  assert.equal(workerState(run(16, 'ok'), null, now), 'stale');
  assert.equal(workerState(run(3, 'running'), run(5, 'ok'), now), 'stale');
  assert.equal(workerState(run(1, 'running'), run(16, 'ok'), now), 'starting');
  assert.equal(workerState(run(1, 'running'), run(5, 'ok'), now), 'healthy');
  assert.equal(workerState(run(1, 'running'), run(5, 'failed'), now), 'failed');
  assert.equal(workerState(run(2, 'failed'), run(5, 'ok'), now), 'failed');
  assert.equal(workerState(run(2, 'ok'), null, now), 'healthy');
});

test('worker health alerts once per failure streak and is visible only to the MFA owner', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const start = async () => {
      const { rows: [{ id }] } = await db.query<{ id: string }>('select studio_start_run() as id');
      return id;
    };
    const finish = (id: string, errors: string[]) =>
      db.query('select studio_finish_run($1, $2::text[], 0, 0, 0) as saved', [id, errors]);
    const alerts = () => db.query<{ kind: string; payload: object }>(
      "select kind,payload from studio_notifications where kind='worker_failed'"
    );
    const timedOut = await start();
    await db.query("update studio_runs set started_at=now()-interval '3 minutes' where id=$1", [timedOut]);
    const next = await start();
    assert.deepEqual((await db.query('select status,last_error from studio_runs where id=$1', [timedOut])).rows,
      [{ status: 'failed', last_error: ['timeout'] }]);
    assert.deepEqual((await finish(timedOut, [])).rows, [{ saved: false }]);
    await finish(next, ['reviews']);
    assert.equal((await alerts()).rows.length, 0);
    await finish(await start(), ['client_mail']);
    assert.deepEqual((await alerts()).rows, [{ kind: 'worker_failed', payload: {} }]);
    await finish(await start(), ['owner_mail']);
    assert.equal((await alerts()).rows.length, 1);

    await finish(await start(), []);
    await finish(await start(), ['reviews']);
    await finish(await start(), ['reviews']);
    assert.equal((await alerts()).rows.length, 1);
    await finish(await start(), ['reviews']);
    assert.equal((await alerts()).rows.length, 2);

    await db.exec(`
      with tasks as (
        insert into studio_tasks(title,detail,lane,agent)
        values ('Today','Test','Home','pam'), ('Yesterday','Test','Home','pam'), ('Waiting','Test','Home','pam')
        returning id,title
      ) insert into studio_outbox(task_id,recipient,subject,body,status,sent_at)
      select id,'client@example.com','Test','Test',case when title='Waiting' then 'queued' else 'sent' end,
        case title when 'Today' then now() when 'Yesterday' then now()-interval '2 days' end from tasks;
    `);
    for (const [user, aal] of [[ids.staff, 'aal2'], [ids.owner, 'aal1'], [ids.customer, 'aal2']]) {
      await assume(db, 'authenticated', user, aal);
      assert.deepEqual((await db.query('select * from studio_runs')).rows, []);
      assert.deepEqual((await db.query('select studio_client_mail_today() as sent')).rows, [{ sent: null }]);
    }
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select * from studio_runs')).rows.length, 8);
    assert.deepEqual((await db.query('select studio_client_mail_today()::integer as sent')).rows, [{ sent: 1 }]);
    await assert.rejects(db.exec('select studio_start_run()'), /permission denied/);
    await assert.rejects(db.exec("update studio_runs set status='ok'"), /permission denied/);
  } finally {
    await db.close();
  }
});
