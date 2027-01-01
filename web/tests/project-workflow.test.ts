import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';
import {
  assessClientTaskScope, billingGroupsFor, billingState, completionCodes, isItemComplete, plainBriefDraft, projectCheckSuggestions,
  workflowFacts, workflowForProjectType, workflowKeys, workflowProgress, workflowTemplate, workflowTemplates,
  type WorkflowKey, type WorkflowTrackView
} from '../lib/project-workflow.ts';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002',
  client: '10000000-0000-4000-8000-000000000003'
};
const project = '20000000-0000-4000-8000-000000000001';
const otherProject = '20000000-0000-4000-8000-000000000002';
const clientSession = '50000000-0000-4000-8000-000000000001';

test('workflow templates cover every stage and billing group with unique keys', () => {
  for (const key of workflowKeys) {
    const template = workflowTemplate(key);
    assert.equal(template.key, key);
    assert.equal(template.label, workflowTemplates[key].label);
    const stageKeys = template.stages.map((stage) => stage.key);
    assert.equal(new Set(stageKeys).size, stageKeys.length, `${key} stage keys are unique`);
    assert.ok(template.stages.length >= 6, `${key} has a full stage plan`);
    for (const stage of template.stages) {
      assert.ok(stage.title.length > 2 && stage.summary.length > 5);
      assert.ok(stage.items.length >= 1);
      for (const entry of stage.items) {
        assert.ok((completionCodes as readonly string[]).includes(entry.completion));
        assert.ok(entry.title.length > 2 && entry.clientLabel.length > 2);
      }
    }
    const grouped = new Set<string>();
    for (const group of template.billingGroups) {
      assert.ok(group.stages.length >= 1);
      for (const stageKey of group.stages) {
        assert.ok(stageKeys.includes(stageKey), `${key}:${group.key} refers to a real stage`);
        assert.equal(grouped.has(stageKey), false, `${stageKey} is billed once`);
        grouped.add(stageKey);
      }
    }
  }
  assert.equal(workflowTemplate('architecture').stages.length, 8, 'RIBA stages 0 to 7');
  assert.match(workflowTemplate('architecture').stages[0].title, /^0 · /);
  assert.match(workflowTemplate('architecture').stages[7].title, /^7 · /);
  assert.equal(workflowTemplate('edesign').stages.length, 6);
  assert.equal(workflowTemplate('project_management').stages.length, 6);
  assert.equal(billingGroupsFor(['interior_design', 'project_management']).length, 8);
  assert.equal(workflowForProjectType('eDesign', null), 'edesign');
  assert.equal(workflowForProjectType('Residential', null), 'interior_design');
  assert.equal(workflowForProjectType('eDesign', 'architecture'), 'architecture');
  assert.equal(workflowTemplate('unknown').key, 'interior_design');
});

test('workflow progress shows the current stage, remaining milestones and next stage', () => {
  const template = workflowTemplate('interior_design');
  const track: WorkflowTrackView = {
    template_key: 'interior_design', label: 'Interior design', kind: 'primary', status: 'active',
    stages: template.stages.map((stage, index) => ({
      key: stage.key, title: stage.title, summary: stage.summary, sequence: index,
      status: index === 0 ? 'complete' : index === 1 ? 'active' : 'pending', billing_group: null,
      items: stage.items.map((entry) => ({
        key: entry.key, title: entry.title, client_label: entry.clientLabel, completion: entry.completion,
        done: index === 0 || entry.key === 'scope_defined'
      }))
    }))
  };
  const progress = workflowProgress(track);
  assert.equal(progress.stage?.title, template.stages[1].title);
  assert.equal(progress.position, 2);
  assert.equal(progress.total, 8);
  assert.deepEqual(progress.remaining.map((entry) => entry.key), ['survey_complete']);
  assert.equal(progress.nextStage?.title, template.stages[2].title);
  assert.equal(progress.allComplete, false);
  const complete = workflowProgress({
    ...track, status: 'complete',
    stages: track.stages.map((stage) => ({ ...stage, status: 'complete', items: stage.items.map((entry) => ({ ...entry, done: true })) }))
  });
  assert.equal(complete.allComplete, true);
  assert.equal(complete.nextStage, null);
  assert.equal(complete.remaining.length, 0);
  assert.equal(workflowProgress(null).total, 0);
  assert.equal(isItemComplete('brief_ready', workflowFacts({ brief_ready: true })), true);
  assert.equal(isItemComplete('manual', workflowFacts({ brief_ready: true })), false);
});

test('brief draft, site check prompts and scope detection work in plain English', () => {
  const draft = plainBriefDraft({
    title: 'Kitchen and utility redesign', workflow: 'interior_design', clientName: 'Sam', location: 'Leeds',
    rooms: ['Kitchen', 'Utility'], floorAreaSqm: 24.5, budget: '45,000', budgetLabel: 'Guide',
    targetDate: '2027-03-01', sourceBrief: 'Open up the kitchen.\u0000 Add storage and better light.',
    specialConsiderations: ['Listed building']
  });
  assert.match(draft, /^Kitchen and utility redesign is an interior design project for Sam in Leeds\./);
  assert.match(draft, /Kitchen, Utility/);
  assert.match(draft, /m²/);
  assert.match(draft, /Listed building/);
  assert.match(draft, /1 March 2027/);
  assert.equal(draft.includes('\u0000'), false);
  assert.ok(draft.length <= 2000);
  assert.match(plainBriefDraft({ title: 'Snug refresh', workflow: 'edesign' }), /^Snug refresh is an E-design project\./);
  assert.ok(plainBriefDraft({ title: 'Big brief', workflow: 'architecture', sourceBrief: 'word '.repeat(1000) }).length <= 2000);

  const checks = projectCheckSuggestions({
    workflow: 'architecture', buildingType: 'existing', jurisdiction: 'England', floorAreaSqm: 80,
    specialConsiderations: ['Listed building', 'Party wall with neighbour', 'Structural steel beam']
  });
  const keys = checks.map((entry) => entry.key);
  for (const key of ['area_schedule', 'planning', 'listeding', 'building_regs', 'party_wall', 'structural_engineer', 'document_register']) {
    assert.ok(keys.includes(key), `expected check ${key}`);
  }
  const edesign = projectCheckSuggestions({ workflow: 'edesign', buildingType: 'existing' }).map((entry) => entry.key);
  assert.ok(edesign.includes('client_measurements'));
  assert.equal(edesign.includes('planning'), false);
  const commercial = projectCheckSuggestions({ workflow: 'project_management', buildingType: 'commercial' }).map((entry) => entry.key);
  assert.ok(commercial.includes('fire_access'));
  assert.ok(commercial.includes('asbestos'));

  const scope = {
    rooms: ['Kitchen', 'Utility'], deliverables: ['Layout drawings', 'Lighting plan'],
    exclusions: ['Structural work'], revisionAllowance: 2
  };
  assert.equal(assessClientTaskScope({ requestText: 'Can we add a breakfast bar to the kitchen layout?' }, scope).disposition, 'in_scope');
  const room = assessClientTaskScope({ requestText: 'Redesign the dining room and add a new kitchen extension.' }, scope);
  assert.equal(room.disposition, 'out_of_scope');
  assert.deepEqual(room.extraRooms, ['Dining Room']);
  assert.match(room.reason, /Dining Room is not included in the agreed rooms/);
  assert.match(room.reason, /building work such as an extension/);
  const excluded = assessClientTaskScope({ requestText: 'We also need structural work for wall removal' }, scope);
  assert.equal(excluded.disposition, 'out_of_scope');
  assert.match(excluded.reason, /Structural work .*excluded/);
  const revision = assessClientTaskScope({ requestText: 'Please make another option for the kitchen', revisionsUsed: 2 }, scope);
  assert.equal(revision.disposition, 'out_of_scope');
  assert.match(revision.reason, /2 revision rounds/);
  assert.equal(assessClientTaskScope({ requestText: 'Add a desk' }, null).disposition, 'unclear');

  assert.deepEqual(billingState(null, '2026-12-29'), { label: 'No invoice', tone: 'review' });
  assert.equal(billingState({ status: 'due', amount_pence: 120000, paid_pence: 0, due_on: '2026-12-30' }, '2026-12-29').label, 'Unpaid');
  assert.equal(billingState({ status: 'due', amount_pence: 120000, paid_pence: 0, due_on: '2026-12-20' }, '2026-12-29').label, 'Overdue');
  assert.equal(billingState({ status: 'part_paid', amount_pence: 120000, paid_pence: 20000, due_on: '2026-12-20' }, '2026-12-29').label, 'Part paid');
  assert.equal(billingState({ status: 'paid', amount_pence: 120000, paid_pence: 120000 }, '2026-12-29').label, 'Paid');
  assert.equal(billingState({ status: 'due', amount_pence: 120000, paid_pence: 0, voided_at: '2026-12-29T10:00:00Z' }, '2026-12-29').label, 'Void');
});

function stagesPayload(key: WorkflowKey) {
  const template = workflowTemplate(key);
  return JSON.stringify(template.stages.map((stage) => ({
    key: stage.key, title: stage.title, summary: stage.summary,
    billing_group: template.billingGroups.find((group) => group.stages.includes(stage.key))?.key ?? null,
    items: stage.items.map((entry) => ({
      key: entry.key, title: entry.title, client_label: entry.clientLabel, completion: entry.completion
    }))
  })));
}

const pgArray = (items: string[]) => `{${items.map((item) => `"${item.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

test('workflow RPCs advance stages, bill agreed groups once, queue client email and show client state', async () => {
  const db = new PGlite();
  const sql = async <T,>(expression: string, params: unknown[] = []) =>
    (await db.query<{ result: T }>(`select ${expression} as result`, params)).rows[0].result;
  const asUser = async (sub: string, aal: string, session?: string) => {
    await db.exec('reset role');
    const sessionId = await ensureTestSession(db, sub, session);
    await db.query("select set_config('request.jwt.claims', $1, false)",
      [JSON.stringify({ sub, aal, role: 'authenticated', session_id: sessionId })]);
    await db.exec('set role authenticated');
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table auth.users (id uuid primary key);
      create table auth.sessions (
        id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        factor_id uuid, aal text, refreshed_at timestamptz, user_agent text, ip inet
      );
      create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant select on auth.sessions to service_role;
      insert into auth.users values ('${ids.owner}'), ('${ids.staff}'), ('${ids.client}');
    `);
    const directory = new URL('../supabase/migrations/', import.meta.url);
    const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
    for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
    await db.exec(`
      alter table auth.users add column if not exists email text;
      alter table auth.users add column if not exists email_confirmed_at timestamptz;
      update auth.users set email = case id when '${ids.owner}' then 'owner@example.com'
        when '${ids.staff}' then 'staff@example.com' else 'client@example.com' end,
        email_confirmed_at = now();
      insert into studio_members(user_id, role) values ('${ids.owner}', 'owner'), ('${ids.staff}', 'staff');
      insert into auth.sessions(id, user_id) values ('${clientSession}', '${ids.client}');
      set role service_role;
      insert into studio_projects (id, title, project_type, client_name, source_brief, workflow_key) values
        ('${project}', 'Kitchen and utility redesign', 'Residential', 'Sam Client',
          'Open up the kitchen and replace the utility room storage.', 'interior_design'),
        ('${otherProject}', 'Other job', 'Residential', 'Other Client', 'A separate private project brief.', 'interior_design');
    `);

    // Owner publishes the named viewer and grants the client login.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_client_viewer_publish($1,$2,$3,$4,$5,$6)`,
      [project, 'Kitchen and utility redesign', 'Shared summary', 'Review the concept', 'studio', true]), true);
    assert.equal(await sql(`studio_client_viewer_grant($1,$2,$3,now()+interval '7 days')`,
      [project, 'client@example.com', 'Sam Client']), true);
    assert.equal(await sql(`studio_project_workflow_init($1,'interior_design','Interior design',$2::jsonb,null,null)`,
      [project, stagesPayload('interior_design')]), true);
    assert.equal(await sql(`studio_project_workflow_sync($1)`, [project]), true);

    let stages = (await db.query<{ title: string; status: string; sequence: number }>(
      `select title,status,sequence from studio_project_stages where project_id=$1 order by sequence`, [project])).rows;
    assert.equal(stages.length, 8);
    assert.equal(stages[0].status, 'active');
    assert.equal((await db.query<{ done: boolean }>(
      `select done from studio_project_stage_items where project_id=$1 and item_key='brief_recorded'`, [project])).rows[0].done, true);
    assert.equal((await db.query<{ done: boolean }>(
      `select done from studio_project_stage_items where project_id=$1 and item_key='contract_agreed'`, [project])).rows[0].done, false);

    // Staff cannot mark a contract agreed; the owner can.
    const saveContract = (status: string, title: string, body: string, fees: unknown[]) =>
      sql<number | null>(`studio_project_contract_save($1,$2,$3,$4,$5,$6::text[],$7::text[],$8::text[],$9,$10::jsonb)`, [
        project, title, body, 'client@example.com', status,
        pgArray(['Kitchen', 'Utility']), pgArray(['Layout drawings', 'Lighting plan']), pgArray(['Structural work']),
        1, JSON.stringify(fees)
      ]);
    const agreedFees = [{ group_key: 'interior_brief', label: 'Brief, survey and appointment', amount_pence: 120000, due_days: 14 }];
    await asUser(ids.staff, 'aal2');
    assert.equal(await saveContract('agreed', 'Contract', 'Terms.', agreedFees), null, 'staff cannot agree a contract');
    assert.equal(await saveContract('draft', 'Draft only', 'Draft terms.', []), 1, 'staff can save a draft');
    await asUser(ids.owner, 'aal2');
    assert.equal(await saveContract('agreed', 'Interior design contract', 'Services, fees and payment terms.', agreedFees), 2);
    assert.equal(await saveContract('draft', 'Second draft', 'Updated draft terms for review.', []), 3);
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_income where project_id=$1', [project])).rows[0].n, 0,
      'no bill until the whole billing group is complete');

    // Complete stage 0's manual milestone: stage 1 starts, but the group needs stage 1 too.
    const itemId = async (key: string) => (await db.query<{ id: string }>(
      `select id from studio_project_stage_items where project_id=$1 and item_key=$2 limit 1`, [project, key])).rows[0].id;
    const appointment = await itemId('appointment_confirmed');
    assert.equal(await sql(`studio_project_stage_item_toggle($1,$2,true)`, [project, appointment]), true);
    stages = (await db.query<{ title: string; status: string; sequence: number }>(
      `select title,status,sequence from studio_project_stages where project_id=$1 order by sequence`, [project])).rows;
    assert.equal(stages[0].status, 'complete');
    assert.equal(stages[1].status, 'active');
    assert.equal((await db.query<{ current_stage: number }>('select current_stage from studio_projects where id=$1', [project])).rows[0].current_stage, 1);
    assert.equal((await db.query<{ done: boolean }>(
      `select done from studio_project_stage_items where project_id=$1 and item_key='scope_defined'`, [project])).rows[0].done, true,
      'agreed contract scope completes the scope milestone automatically');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_income where project_id=$1', [project])).rows[0].n, 0);

    // Complete stage 1: the interior_brief group completes and issues one bill and one email.
    const survey = await itemId('survey_complete');
    assert.equal(await sql(`studio_project_stage_item_toggle($1,$2,true)`, [project, survey]), true);
    stages = (await db.query<{ title: string; status: string; sequence: number }>(
      `select title,status,sequence from studio_project_stages where project_id=$1 order by sequence`, [project])).rows;
    assert.equal(stages[1].status, 'complete');
    assert.equal(stages[2].status, 'active');
    assert.equal((await db.query<{ current_stage: number }>('select current_stage from studio_projects where id=$1', [project])).rows[0].current_stage, 2);
    const invoices = (await db.query<{ id: string; reference: string; amount_pence: number; status: string }>(
      `select id,reference,amount_pence,status from studio_income where project_id=$1`, [project])).rows;
    assert.equal(invoices.length, 1);
    assert.equal(invoices[0].reference, 'STG-00001');
    assert.equal(invoices[0].amount_pence, 120000);
    assert.equal(invoices[0].status, 'due');
    const run = (await db.query<{ email_status: string; invoice_id: string; outbox_id: string }>(
      `select email_status,invoice_id,outbox_id from studio_stage_billing_runs where project_id=$1`, [project])).rows[0];
    assert.equal(run.email_status, 'queued');
    const mail = (await db.query<{ recipient: string; subject: string; body: string; approved_by: string; status: string }>(
      `select recipient,subject,body,approved_by,status from studio_outbox where id=$1`, [run.outbox_id])).rows[0];
    assert.equal(mail.recipient, 'client@example.com');
    assert.match(mail.subject, /STG-00001/);
    assert.match(mail.body, /£1,200\.00/);
    assert.match(mail.body, /Payment is due by/);
    assert.equal(mail.approved_by, ids.owner);

    // Sync is idempotent: no duplicate bill, run or email.
    assert.equal(await sql(`studio_project_workflow_sync($1)`, [project]), true);
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_income where project_id=$1', [project])).rows[0].n, 1);
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_outbox')).rows[0].n, 1);

    // Non-owner staff can see the workflow invoice state without reading Finance rows.
    await asUser(ids.staff, 'aal2');
    const staffBefore = (await db.query<{ reference: string; status: string; amount_pence: number; paid_pence: number }>(
      `select reference,status,amount_pence,paid_pence from studio_project_billing_status($1)`, [project])).rows;
    assert.deepEqual(staffBefore, [{ reference: 'STG-00001', status: 'due', amount_pence: 120000, paid_pence: 0 }]);
    assert.deepEqual((await db.query('select * from studio_project_client_requests($1)', [project])).rows, []);

    // Multi-line brief summaries save; other control characters are rejected.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_project_brief_summary_save($1,$2)`, [project, 'Line one.\nLine two.']), true);
    assert.equal(await sql(`studio_project_brief_summary_save($1,$2)`, [project, 'Bad\u0007note']), false);

    // Client sees current stage, remaining items, next stage, latest contract draft, brief and unpaid invoice.
    await asUser(ids.client, 'aal1', clientSession);
    const viewer = await sql<{
      brief_summary: string | null;
      workflow: { primary: { current_stage: { title: string; remaining: string[]; next_stage: { title: string } | null }; stages: { status: string }[] } };
    }>(`studio_client_viewer($1)`, [project]);
    assert.equal(viewer.brief_summary, 'Line one.\nLine two.');
    assert.equal(viewer.workflow.primary.current_stage.title, 'Concept design');
    assert.equal(viewer.workflow.primary.current_stage.next_stage?.title, 'Developed design');
    assert.ok(viewer.workflow.primary.current_stage.remaining.includes('Concept direction approved by you'));
    assert.equal(viewer.workflow.primary.stages[0].status, 'complete');
    assert.equal(await sql(`studio_client_viewer($1)`, [otherProject]), null, 'client cannot read another project');
    const bundle = await sql<{ latest_version: number; revisions: { version: number; status: string; body: string }[] }>(
      `studio_client_contract_bundle($1)`, [project]);
    assert.equal(bundle.latest_version, 3);
    assert.deepEqual(bundle.revisions.map((revision) => revision.version), [3, 2, 1]);
    assert.equal(bundle.revisions[0].status, 'draft');
    assert.equal(bundle.revisions[0].body, 'Updated draft terms for review.');
    assert.equal(JSON.stringify(bundle).includes('client@example.com'), false, 'contract bundle hides the private client email');
    assert.deepEqual(await sql(`studio_client_payment_requests($1)`, [project]), []);
    let clientInvoices: { reference?: string; outstanding_pence: number; status?: string }[] =
      (await db.query<{ reference: string; outstanding_pence: number; status: string }>(
        `select reference,outstanding_pence,status from studio_client_invoice_summary($1)`, [project])).rows;
    assert.equal(clientInvoices.length, 1);
    assert.equal(clientInvoices[0].reference, 'STG-00001');
    assert.equal(clientInvoices[0].outstanding_pence, 120000);
    assert.equal(clientInvoices[0].status, 'due');

    // Finance records payment: client and staff pages see paid. A manual invoice does not appear in workflow billing.
    await db.exec('reset role; set role service_role');
    await db.query(`update studio_income set status='paid', paid_pence=amount_pence, paid_on=issued_on where project_id=$1`, [project]);
    await db.query(`insert into studio_income(project_id,customer,reference,kind,amount_pence,issued_on)
      values ($1,'Sam Client','MAN-00001','invoice',5000,(now() at time zone 'Europe/London')::date)`, [project]);
    await asUser(ids.staff, 'aal2');
    const staffAfter = (await db.query<{ reference: string; status: string; paid_pence: number }>(
      `select reference,status,paid_pence from studio_project_billing_status($1)`, [project])).rows;
    assert.deepEqual(staffAfter, [{ reference: 'STG-00001', status: 'paid', paid_pence: 120000 }]);
    await asUser(ids.client, 'aal1', clientSession);
    assert.deepEqual((await db.query('select * from studio_project_client_requests($1)', [project])).rows, [],
      'client cannot use the staff client request list');
    clientInvoices = (await db.query<{ reference: string; outstanding_pence: number; status: string }>(
      `select reference,outstanding_pence,status from studio_client_invoice_summary($1)`, [project])).rows;
    assert.equal(clientInvoices[0].outstanding_pence, 0);
    assert.equal(clientInvoices[0].status, 'paid');
    assert.equal(await sql(`studio_project_workflow_init($1,'interior_design','Interior design',$2::jsonb,null,null)`,
      [project, stagesPayload('interior_design')]), false, 'client cannot change the workflow setup');
    assert.equal(await sql(`studio_project_stage_item_toggle($1,$2,true)`, [project, survey]), false, 'client cannot toggle milestones');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_contract_revisions where project_id=$1', [project])).rows[0].n, 0,
      'client cannot read staff contract rows directly');

    // Owner records an out-of-scope client task: further-payment invoice and email are automatic.
    await asUser(ids.owner, 'aal2');
    const scopeResult = await sql<{ status: string; invoice_id: string; email_status: string; disposition: string }>(
      `studio_project_scope_request($1,$2,$3,$4,$5)`, [
        project, 'Please also redesign the dining room and add a new kitchen extension.',
        'out_of_scope', 'Dining Room is not included in the agreed rooms (Kitchen, Utility).', 50000
      ]);
    assert.equal(scopeResult.disposition, 'out_of_scope');
    assert.equal(scopeResult.status, 'payment_requested');
    assert.equal(scopeResult.email_status, 'queued');
    const extraInvoice = (await db.query<{ reference: string; amount_pence: number; due_on: string }>(
      `select reference,amount_pence,due_on from studio_income where project_id=$1 and reference='VAR-00001'`, [project])).rows[0];
    assert.equal(extraInvoice.amount_pence, 50000);
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_outbox')).rows[0].n, 2);
    const scopeRow = (await db.query<{ status: string; email_status: string; invoice_id: string }>(
      `select status,email_status,invoice_id from studio_scope_requests where project_id=$1`, [project])).rows[0];
    assert.equal(scopeRow.status, 'payment_requested');
    assert.equal(scopeRow.email_status, 'queued');
    assert.equal(scopeRow.invoice_id, scopeResult.invoice_id);

    await asUser(ids.client, 'aal1', clientSession);
    const requests = await sql<{ amount_pence: number; status: string; reason: string }[]>(`studio_client_payment_requests($1)`, [project]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].amount_pence, 50000);
    assert.equal(requests[0].status, 'payment_requested');
    assert.match(requests[0].reason, /Dining Room/);
    clientInvoices = (await db.query<{ reference: string; outstanding_pence: number; status: string }>(
      `select reference,outstanding_pence,status from studio_client_invoice_summary($1) order by reference`, [project])).rows;
    assert.deepEqual(clientInvoices.map((invoice) => invoice.reference), ['STG-00001', 'VAR-00001']);
    assert.equal(clientInvoices[0].outstanding_pence, 0);
    assert.equal(clientInvoices[1].outstanding_pence, 50000);

    // Adding the project management add-on keeps the primary track and adds a separate stage plan.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_project_workflow_init($1,'interior_design','Interior design',$2::jsonb,'Project management add-on',$3::jsonb)`,
      [project, stagesPayload('interior_design'), stagesPayload('project_management')]), true);
    assert.equal(await sql(`studio_project_workflow_sync($1)`, [project]), true);
    const tracks = (await db.query<{ kind: string; template_key: string }>(
      `select kind,template_key from studio_project_tracks where project_id=$1 order by kind`, [project])).rows;
    assert.deepEqual(tracks, [
      { kind: 'addon', template_key: 'project_management' },
      { kind: 'primary', template_key: 'interior_design' }
    ]);
    assert.equal((await db.query<{ n: number }>(
      `select count(*)::int as n from studio_income where project_id=$1 and reference in ('STG-00001','VAR-00001')`, [project])).rows[0].n, 2,
      'add-on stages do not create extra bills without a fee in the agreed contract');
  } finally {
    await db.close();
  }
});
