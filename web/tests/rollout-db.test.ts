import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '12000000-0000-4000-8000-000000000001';
const staff = '12000000-0000-4000-8000-000000000002';
const sid = (user: string) => user.replace(/^1/, '5');

test('rollout tables enforce owner-only boundaries and runtime guards', async () => {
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
    const migrations = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    }
    for (const user of [owner, staff]) {
      await db.query('insert into auth.users(id) values ($1)', [user]);
      await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [sid(user), user]);
    }
    await db.query("insert into studio_members(user_id,role,enabled) values ($1,'owner',true),($2,'staff',true)", [owner, staff]);
    const project = (await db.query<{ id: string }>("insert into studio_projects(title,project_type) values ('Rollout test','Residential') returning id")).rows[0].id;
    const item = (await db.query<{ id: string }>("insert into studio_sourcing_items(project_id,room,title,url,status) values ($1,'Living','Paint','https://example.test/paint','proposed') returning id", [project])).rows[0].id;

    const as = async (role: 'authenticated' | 'service_role', user?: string, aal = 'aal2') => {
      await db.exec('reset role');
      await db.exec(`set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(user ? { sub: user, aal, session_id: sid(user) } : {})]);
    };
    const count = async (table: string, where = 'true') =>
      (await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where ${where}`)).rows[0].n;
    const denied = async (sql: string, params: unknown[] = []) => {
      await assert.rejects(db.query(sql, params), (error: unknown) => {
        const code = (error as { code?: string }).code;
        return code === '42501' || /row-level security|owner approval required|owner confirmation required|permission denied/i.test(String((error as Error).message));
      });
    };

    // F02: policy owner-only writes, run log owner-only reads.
    await as('authenticated', staff);
    await denied("insert into studio_ai_policy(purpose,provider,allowed_fields,mode,retention_days,processing_region,terms_known,version) values ('brief','fixture',array['title'],'live',30,'UK',true,1)");
    await as('authenticated', owner);
    await db.query("insert into studio_ai_policy(purpose,provider,allowed_fields,mode,retention_days,processing_region,terms_known,version) values ('brief','fixture',array['title'],'live',30,'UK',true,1)");
    await as('service_role');
    await db.query("insert into studio_ai_run(purpose,subject_ref,input_revision,policy_version,provider) values ('brief','project:1','v1',1,'fixture')");
    await as('authenticated', staff);
    assert.equal(await count('studio_ai_policy'), 0, 'staff cannot read owner AI policy');
    assert.equal(await count('studio_ai_run'), 0, 'staff cannot read AI run log');
    await as('authenticated', owner);
    assert.equal(await count('studio_ai_run'), 1, 'owner can read AI run log');

    // F03/F04: staff can work response obligations and sync checkpoints.
    await as('authenticated', staff);
    await db.query("insert into studio_response_obligation(enquiry_id,received_at,due_at) values ('13000000-0000-4000-8000-000000000001','2026-12-16T10:00:00Z','2026-12-16T17:00:00Z')");
    await db.query("insert into studio_sync_checkpoint(source,cursor,scan_epoch,completeness) values ('enquiries','a','e1','partial')");
    assert.equal(await count('studio_response_obligation'), 1);
    assert.equal(await count('studio_sync_checkpoint'), 1);

    // F06: staff cannot approve, owner can; staff can request changes.
    await as('authenticated', staff);
    await denied("insert into studio_approval_confirmation(actor_id,subject_ref,subject_version,decision,payload_hash,expires_at) values ($1,'task:1',1,'approve','h',now()+interval '10 minutes')", [staff]);
    await db.query("insert into studio_approval_confirmation(actor_id,subject_ref,subject_version,decision,payload_hash,expires_at) values ($1,'task:1',1,'request_changes','h',now()+interval '10 minutes')", [staff]);
    await denied("insert into studio_approval_record(confirmation_id,actor_id,subject_ref,subject_version,decision,payload_hash,receipt_id) select id,$1,'task:1',1,'approve','h','r1' from studio_approval_confirmation limit 1", [staff]);
    await as('authenticated', owner);
    await db.query("insert into studio_approval_confirmation(actor_id,subject_ref,subject_version,decision,payload_hash,expires_at) values ($1,'task:1',1,'approve','h',now()+interval '10 minutes')", [owner]);
    await db.query("insert into studio_approval_record(confirmation_id,actor_id,subject_ref,subject_version,decision,payload_hash,receipt_id) select id,$1,'task:1',1,'approve','h','r2' from studio_approval_confirmation where decision='approve' limit 1", [owner]);

    // F06 source transitions: the index shows the live pending revision, owner approval advances it once, stale and staff calls are refused.
    await as('service_role');
    const approvalDoc = (await db.query<{ id: string }>("insert into studio_documents(title,kind,submitted_by) values ('Approval test','policy',$1) returning id", [owner])).rows[0].id;
    await db.query("insert into studio_document_revisions(document_id,revision,body,change_note,status,submitted_by) values ($1,1,'Body','For review','needs_review',$2)", [approvalDoc, owner]);
    await as('authenticated', owner);
    const pendingDoc = await db.query<{ version: number; state: string }>("select version,state from studio_approval_index where source_key=$1", [`document:${approvalDoc}`]);
    assert.deepEqual(pendingDoc.rows, [{ version: 1, state: 'needs_review' }]);
    assert.equal((await db.query<{ result: string }>("select studio_approval_apply_source($1,1,'approve') as result", [`document:${approvalDoc}`])).rows[0].result, 'applied');
    assert.equal((await db.query<{ status: string }>('select status from studio_documents where id=$1', [approvalDoc])).rows[0].status, 'approved');
    assert.equal((await db.query<{ result: string }>("select studio_approval_apply_source($1,1,'approve') as result", [`document:${approvalDoc}`])).rows[0].result, 'stale');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_approval_index where source_key=$1', [`document:${approvalDoc}`])).rows[0].n, 0);
    assert.equal((await db.query<{ result: string }>("select studio_approval_apply_source($1,1,'approve') as result", [`sourcing:${item}`])).rows[0].result, 'applied');
    assert.equal((await db.query<{ status: string }>('select status from studio_sourcing_items where id=$1', [item])).rows[0].status, 'approved');
    await as('authenticated', staff);
    await denied("select studio_approval_apply_source($1,1,'approve')", [`sourcing:${item}`]);
    await as('authenticated', owner);

    // F07/F08: brief owner-only; timeline owner visibility filtered.
    await as('authenticated', staff);
    await denied("insert into studio_brief_snapshot(local_day,audience_id,as_of) values ('2026-12-16',$1,now())", [staff]);
    await db.query("insert into studio_timeline_event(project_id,kind,source_ref,source_id,occurred_at,title,visibility) values ($1,'note','note:1','14000000-0000-4000-8000-000000000001',now(),'Staff note','staff')", [project]);
    await denied("insert into studio_timeline_event(project_id,kind,source_ref,source_id,occurred_at,title,visibility) values ($1,'note','note:2','14000000-0000-4000-8000-000000000002',now(),'Owner note','owner')", [project]);
    await as('authenticated', owner);
    await db.query("insert into studio_brief_snapshot(local_day,audience_id,as_of) values ('2026-12-16',$1,now())", [owner]);
    await db.query("insert into studio_timeline_event(project_id,kind,source_ref,source_id,occurred_at,title,visibility) values ($1,'note','note:2','14000000-0000-4000-8000-000000000002',now(),'Owner note','owner')", [project]);
    await as('authenticated', staff);
    assert.equal(await count('studio_timeline_event'), 1, 'staff sees only non-owner timeline events');
    await as('authenticated', owner);
    assert.equal(await count('studio_timeline_event'), 2, 'owner sees all timeline events');

    // F07: the owner brief reads open snags through narrow columns only.
    await db.exec('reset role');
    await db.query("insert into studio_client_views(project_id,title) values ($1,'Rollout test')", [project]);
    await as('authenticated', owner);
    const snagId = (await db.query<{ id: string }>(
      "select studio_client_record_snag($1,'Kitchen','Door alignment','studio',null) as id", [project]
    )).rows[0].id;
    assert.ok(snagId, 'owner can record a snag');
    const briefSnags = await db.query<{ id: string; project_id: string; area: string; description: string }>(
      'select id,project_id,area,description,due_on,closed_at from studio_client_snags where closed_at is null limit 20'
    );
    assert.deepEqual(briefSnags.rows, [{
      id: snagId, project_id: project, area: 'Kitchen', description: 'Door alignment', due_on: null, closed_at: null
    }]);
    await denied('select closure from studio_client_snags limit 1');
    await denied("update studio_client_snags set closure='Done' where id=$1", [snagId]);
    const closedSnagId = (await db.query<{ id: string }>(
      "select studio_client_record_snag($1,'Hall','Tighten handle','studio',null) as id", [project]
    )).rows[0].id;
    assert.ok(closedSnagId, 'owner can record a second snag');
    assert.equal((await db.query<{ closed: boolean }>(
      "select studio_client_close_snag($1,$2,'Checked handle') as closed", [project, closedSnagId]
    )).rows[0].closed, true, 'owner can close a snag');

    // F26 aftercare staff read only open snags, with the same six columns.
    await as('authenticated', staff);
    const staffSnags = await db.query<{ id: string; project_id: string; area: string; description: string }>(
      'select id,project_id,area,description,due_on,closed_at from studio_client_snags where closed_at is null limit 20'
    );
    assert.deepEqual(staffSnags.rows, [{
      id: snagId, project_id: project, area: 'Kitchen', description: 'Door alignment', due_on: null, closed_at: null
    }], 'staff can read open snags for F26 aftercare');
    assert.equal(await count('studio_client_snags'), 1, 'staff cannot read closed client snags');
    await denied('select closure from studio_client_snags limit 1');
    await denied("update studio_client_snags set closure='Done' where id=$1", [snagId]);
    await denied("insert into studio_client_snags(project_id,area,description,next_owner) values ($1,'Hall','Staff write','studio')", [project]);
    await as('authenticated', staff, 'aal1');
    assert.equal(await count('studio_client_snags'), 0, 'staff without AAL2 cannot read client snags');
    await as('authenticated', owner, 'aal1');
    assert.equal(await count('studio_client_snags'), 0, 'owner without AAL2 cannot read client snags');
    await as('authenticated', owner);
    assert.equal(await count('studio_client_snags'), 2, 'owner regains snag access at AAL2');

    // F09/F10/F11: staff prepare qualification/consultation; owner publishes pricing.
    await as('authenticated', staff);
    await db.query("insert into studio_qualification(enquiry_id,source_version,policy_id,fit) values ('13000000-0000-4000-8000-000000000002','v1','policy-1','clarification')");
    await denied("insert into studio_service_policy(service,revision,effective_from,vat_bps) values ('painting',1,'2026-01-01',2000)");
    await as('authenticated', owner);
    const policyId = (await db.query<{ id: string }>("insert into studio_service_policy(service,revision,effective_from,vat_bps) values ('painting',1,'2026-01-01',2000) returning id")).rows[0].id;
    await db.query("insert into studio_rate_line(policy_id,code,label,method,price_pence) values ($1,'unit','Room','quantity',12500)", [policyId]);
    await as('authenticated', staff);
    assert.equal(await count('studio_service_policy'), 1, 'staff can read approved pricing');
    await denied("insert into studio_rate_line(policy_id,code,label,method,price_pence) values ($1,'x','X','fixed',100)", [policyId]);
    const consultationId = (await db.query<{ id: string }>("insert into studio_consultation(source_hash,consent_ref,state) values ('hash-1','consent-1','review') returning id")).rows[0].id;
    await db.query("insert into studio_brief_revision(consultation_id,version,rooms) values ($1,1,'[]'::jsonb)", [consultationId]);

    // F12: staff draft, owner accepts; insert trigger must not reference OLD.
    await db.query("insert into studio_proposal_basis(quote_version,state) values (1,'draft')");
    const proposalId = (await db.query<{ id: string }>("select id from studio_proposal_basis limit 1")).rows[0].id;
    await denied("update studio_proposal_basis set state='accepted' where id=$1", [proposalId]);
    await as('authenticated', owner);
    await db.query("update studio_proposal_basis set state='accepted' where id=$1", [proposalId]);

    // F13: staff own time only; owner costs hidden from staff.
    await as('authenticated', staff);
    await db.query("insert into studio_time_entry(member_id,project_id,started_at,ended_at,minutes,state) values ($1,$2,'2026-12-16T09:00:00Z','2026-12-16T09:15:00Z',15,'submitted')", [staff, project]);
    await denied("insert into studio_time_entry(member_id,project_id,started_at,ended_at,minutes,state) values ($1,$2,'2026-12-16T09:00:00Z','2026-12-16T09:15:00Z',15,'submitted')", [owner, project]);
    await as('authenticated', owner);
    await db.query("insert into studio_time_entry(member_id,project_id,started_at,ended_at,minutes,state) values ($1,$2,'2026-12-16T10:00:00Z','2026-12-16T10:30:00Z',30,'submitted')", [owner, project]);
    const staffEntry = (await db.query<{ id: string }>("select id from studio_time_entry where member_id=$1 limit 1", [staff])).rows[0].id;
    await db.query("insert into studio_private_cost(entry_id,rate_version,rate_pence,cost_pence) values ($1,'v1',4000,1000)", [staffEntry]);
    await as('authenticated', staff);
    assert.equal(await count('studio_time_entry'), 1, 'staff sees only own time entry');
    assert.equal(await count('studio_private_cost'), 0, 'staff cannot read private cost');
    await denied("insert into studio_private_cost(entry_id,rate_version,rate_pence,cost_pence) values ($1,'v1',4000,1000)", [staffEntry]);
    await as('authenticated', owner);
    assert.equal(await count('studio_time_entry'), 2, 'owner sees all time entries');
    assert.equal(await count('studio_private_cost'), 1, 'owner sees private cost');

    // F14: staff classify but cannot hold work; owner can.
    await as('authenticated', staff);
    await db.query("insert into studio_scope_signal(project_id,source_ref,baseline_version,disposition) values ($1,'email:1',1,'possible_extra')", [project]);
    const signalId = (await db.query<{ id: string }>("select id from studio_scope_signal limit 1")).rows[0].id;
    await denied("update studio_scope_signal set hold_work=true where id=$1", [signalId]);
    await as('authenticated', owner);
    await db.query("update studio_scope_signal set hold_work=true, confirmed_by=$1, confirmed_at=now() where id=$2", [owner, signalId]);

    // F15/F16/F18: owner-only snapshots/effort; staff read capacity rules.
    await as('authenticated', staff);
    await denied("insert into studio_margin_snapshot(project_id,as_of,source_hash,state) values ($1,now(),'h','ok')", [project]);
    await denied("insert into studio_effort_plan(project_id,stage,role) values ($1,'paint','decorator')", [project]);
    await denied("insert into studio_capacity_rule(member_id,weekday,effective_from,start_minute,end_minute) values ($1,1,'2026-01-01',540,1020)", [staff]);
    await as('authenticated', owner);
    await db.query("insert into studio_margin_snapshot(project_id,as_of,source_hash,state) values ($1,now(),'h','ok')", [project]);
    await db.query("insert into studio_effort_plan(project_id,stage,role) values ($1,'paint','decorator')", [project]);
    await db.query("insert into studio_capacity_rule(member_id,weekday,effective_from,start_minute,end_minute) values ($1,1,'2026-01-01',540,1020)", [staff]);
    await as('authenticated', staff);
    assert.equal(await count('studio_capacity_rule'), 1, 'staff can read capacity rules');
    assert.equal(await count('studio_margin_snapshot'), 0, 'staff cannot read margin snapshots');

    // F17/F19/F20: staff prepare offers/risks/updates; owner approves update.
    await as('authenticated', staff);
    await db.query("insert into studio_supplier_offer(project_id,supplier_ref,document_hash) values ($1,'SUP-1','doc-1')", [project]);
    await db.query("insert into studio_procurement_watch(item_id,terms_revision,risk_kind) values ($1,1,'order_cutoff')", [item]);
    await db.query("insert into studio_update_pack(project_id,period_end,evidence_hash) values ($1,'2026-12-18','ev-1')", [project]);
    const packId = (await db.query<{ id: string }>("select id from studio_update_pack limit 1")).rows[0].id;
    await denied("update studio_update_pack set state='approved' where id=$1", [packId]);
    await as('authenticated', owner);
    await db.query("update studio_update_pack set state='approved', approved_by=$1, approved_at=now() where id=$2", [owner, packId]);

    // F21/F22/F23/F24: owner-only finance tables.
    await as('authenticated', staff);
    await denied("insert into studio_cash_anchor(as_of,balance_pence,reserve_pence) values ('2026-12-16',1000000,200000)");
    await denied("insert into studio_weekly_metric(week_start,key,completeness) values ('2026-12-14','leads','complete')");
    await denied("insert into studio_reconciliation_run(period,as_of,source_hash,state) values ('2026-12-01','2026-12-16','h','complete')");
    await as('authenticated', owner);
    await db.query("insert into studio_cash_anchor(as_of,balance_pence,reserve_pence) values ('2026-12-16',1000000,200000)");
    await db.query("insert into studio_weekly_metric(week_start,key,completeness) values ('2026-12-14','leads','complete')");
    await db.query("insert into studio_reconciliation_run(period,as_of,source_hash,state) values ('2026-12-01','2026-12-16','h','complete')");

    // F25: owner records rights; staff can prepare derivative review but not approve.
    await as('authenticated', staff);
    await denied("insert into studio_asset_right(asset_hash,project_id,purpose,channel,evidence_ref,state) values ('abc',$1,'marketing','website','ev','available')", [project]);
    await as('authenticated', owner);
    await db.query("insert into studio_asset_right(asset_hash,project_id,purpose,channel,evidence_ref,state) values ('abc',$1,'marketing','website','ev','available')", [project]);
    await as('authenticated', staff);
    await db.query("insert into studio_derivative(asset_hash,project_id,metadata_stripped,review_state) values ('abc',$1,true,'review')", [project]);
    const derivativeId = (await db.query<{ id: string }>("select id from studio_derivative limit 1")).rows[0].id;
    await denied("update studio_derivative set review_state='approved' where id=$1", [derivativeId]);
    await as('authenticated', owner);
    await db.query("update studio_derivative set review_state='approved' where id=$1", [derivativeId]);

    // F26/F27/F28: staff prepare aftercare/content/touch; owner approves content.
    await as('authenticated', staff);
    await db.query("insert into studio_aftercare_cycle(project_id,anchor_on,reason) values ($1,'2026-12-16','handover')", [project]);
    const contentPack = (await db.query<{ id: string }>("insert into studio_content_pack(project_id,source_hash) values ($1,'src-1') returning id", [project])).rows[0].id;
    await db.query("insert into studio_content_variant(pack_id,channel,body,publish_key) values ($1,'website','Draft','key-1')", [contentPack]);
    const variantId = (await db.query<{ id: string }>("select id from studio_content_variant limit 1")).rows[0].id;
    await denied("update studio_content_variant set state='approved' where id=$1", [variantId]);
    await as('authenticated', owner);
    await db.query("update studio_content_variant set state='approved', approved_by=$1, approved_at=now() where id=$2", [owner, variantId]);
    await as('authenticated', staff);
    await db.query("insert into studio_campaign_touch(channel,enquiry_id,basis,kind) values ('referral','13000000-0000-4000-8000-000000000003','first_touch','referral')");
    await assert.rejects(db.query("insert into studio_campaign_touch(channel,enquiry_id,basis,kind) values ('social','13000000-0000-4000-8000-000000000003','first_touch','social')"), /duplicate key|unique/i);
    await denied("insert into studio_campaign_cost(period,campaign_id,pence) values ('2026-12-01','15000000-0000-4000-8000-000000000001',1000)");

    // BQ-17: threshold timestamps persist and response alerts stay in the owner alert bar.
    await as('authenticated', staff);
    await db.query("update studio_response_obligation set notified_due_soon_at=now(), notified_breached_at=now() where enquiry_id='13000000-0000-4000-8000-000000000001'");
    const flagged = await db.query<{ notified_due_soon_at: string | null; notified_breached_at: string | null }>(
      "select notified_due_soon_at, notified_breached_at from studio_response_obligation where enquiry_id='13000000-0000-4000-8000-000000000001'"
    );
    assert.ok(flagged.rows[0]?.notified_due_soon_at && flagged.rows[0]?.notified_breached_at, 'response threshold timestamps persist');
    await as('service_role');
    const responseAlertId = (await db.query<{ id: string }>(
      "insert into studio_notifications(event_key,kind,payload) values ('response:11111111-1111-4111-8111-111111111111:60m','response_alert','{\"threshold\":\"60m\",\"enquiry_id\":\"11111111-1111-4111-8111-111111111111\"}'::jsonb) returning id"
    )).rows[0].id;
    assert.equal((await db.query<{ n: number }>(
      "select count(*)::int as n from studio_claim_notification('owner@example.test') where kind='response_alert'"
    )).rows[0].n, 0, 'response alerts are never emailed or pushed');
    await as('authenticated', staff);
    assert.equal((await db.query<{ n: number }>(
      "select count(*)::int as n from studio_owner_alerts() where kind='response_alert'"
    )).rows[0].n, 0, 'staff cannot read owner response alerts');
    await as('authenticated', owner);
    assert.equal((await db.query<{ n: number }>(
      "select count(*)::int as n from studio_owner_alerts() where kind='response_alert'"
    )).rows[0].n, 1, 'owner sees response alerts in the alert bar');
    assert.equal((await db.query<{ cleared: boolean }>(
      'select studio_clear_owner_alert($1) as cleared', [responseAlertId]
    )).rows[0].cleared, true, 'owner can clear a response alert');

    // Seed one row in every rollout table for the shared session-gate check.
    await db.exec('reset role');
    await db.query("insert into studio_approval_preference(user_id,source_key,wake_at) values ($1,'task:fixture',now()+interval '1 day')", [owner]);
    await db.query("insert into studio_allocation(scenario_id,effort_ref,member_id,day,minutes,project_id,stage) values (gen_random_uuid(),gen_random_uuid(),$1,'2026-12-17',60,$2,'fixture')", [staff, project]);
    await db.query("insert into studio_capacity_block(origin,member_id,starts_at,ends_at) values ('manual',$1,'2026-12-17T09:00:00Z','2026-12-17T10:00:00Z')", [staff]);
    await db.query("insert into studio_cash_schedule(source_key,due_on,direction,remaining_pence,scenario,kind,project_id) values ('fixture:invoice','2026-12-31','in',10000,'base','invoice',$1)", [project]);
    const incomeId = (await db.query<{ id: string }>("insert into studio_income(project_id,customer,amount_pence,issued_on,status) values ($1,'Fixture customer',10000,'2026-12-01','due') returning id", [project])).rows[0].id;
    const collectionCaseId = (await db.query<{ id: string }>("insert into studio_collection_case(invoice_id,next_review) values ($1,'2026-12-20') returning id", [incomeId])).rows[0].id;
    await db.query("insert into studio_collection_step(case_id,checkpoint,balance_version) values ($1,7,1)", [collectionCaseId]);
    const runId = (await db.query<{ id: string }>("select id from studio_reconciliation_run limit 1")).rows[0].id;
    await db.query("insert into studio_finance_exception(run_id,rule,material_hash) values ($1,'fixture_rule','fixture-hash')", [runId]);
    const anchorId = (await db.query<{ id: string }>("select id from studio_cash_anchor limit 1")).rows[0].id;
    await db.query("insert into studio_forecast_run(anchor_id,as_of,inputs_hash,state) values ($1,'2026-12-16','fixture-inputs','complete')", [anchorId]);
    const offerId = (await db.query<{ id: string }>("select id from studio_supplier_offer limit 1")).rows[0].id;
    await db.query("insert into studio_offer_line(offer_id,quantity,unit_price_pence) values ($1,1,1000)", [offerId]);
    const metricId = (await db.query<{ id: string }>("select id from studio_weekly_metric limit 1")).rows[0].id;
    await db.query("insert into studio_recommendation(metric_ref,reason_code) values ($1,'fixture_reason')", [metricId]);
    await db.query("insert into studio_referral_link(origin_project,permission_ref) values ($1,'Fixture permission')", [project]);
    await db.query("insert into studio_reminder_cycle(source_kind,source_id,reason,evidence_version,cycle_key) values ('followup',gen_random_uuid(),'fixture','v1','fixture-cycle-1')");
    await db.query("insert into studio_scope_baseline(project_id,version) values ($1,1)", [project]);
    await db.query("insert into studio_update_delivery(pack_id,channel) values ($1,'email')", [packId]);
    const reviewId = (await db.query<{ id: string }>("insert into studio_client_reviews(project_id,current_revision) values ($1,1) returning id", [project])).rows[0].id;
    await db.query("insert into studio_client_review_revisions(review_id,revision,title,scope,drawing_ref,schedule_effect,verification_ref,issued_by) values ($1,1,'Fixture variation','Scope','Drawing A','No delay','Fixture check',$2)", [reviewId, owner]);
    const variationId = (await db.query<{ id: string }>("insert into studio_client_variations(project_id,source_review_id,source_revision,requested_by,request_text) values ($1,$2,1,$3,'Fixture variation') returning id", [project, reviewId, owner])).rows[0].id;
    await db.query("insert into studio_variation_impact(variation_id,review_revision,project_id) values ($1,1,$2)", [variationId, project]);
    const campaignId = (await db.query<{ id: string }>("insert into studio_campaigns(name,goal,channel) values ('Fixture campaign','Fixture goal','referral') returning id")).rows[0].id;
    await db.query("insert into studio_campaign_cost(period,campaign_id,pence) values ('2026-12-01',$1,1000)", [campaignId]);

    const rolloutTables = [
      'studio_aftercare_cycle', 'studio_ai_policy', 'studio_ai_run', 'studio_allocation',
      'studio_approval_confirmation', 'studio_approval_preference', 'studio_approval_record',
      'studio_asset_right', 'studio_brief_revision', 'studio_brief_snapshot', 'studio_campaign_cost',
      'studio_campaign_touch', 'studio_capacity_block', 'studio_capacity_rule', 'studio_cash_anchor',
      'studio_cash_schedule', 'studio_collection_case', 'studio_collection_step', 'studio_consultation',
      'studio_content_pack', 'studio_content_variant', 'studio_derivative', 'studio_effort_plan',
      'studio_finance_exception', 'studio_forecast_run', 'studio_margin_snapshot', 'studio_offer_line',
      'studio_private_cost', 'studio_procurement_watch', 'studio_proposal_basis', 'studio_qualification',
      'studio_rate_line', 'studio_recommendation', 'studio_reconciliation_run', 'studio_referral_link',
      'studio_reminder_cycle', 'studio_response_obligation', 'studio_scope_baseline', 'studio_scope_signal',
      'studio_service_policy', 'studio_supplier_offer', 'studio_sync_checkpoint', 'studio_time_entry',
      'studio_timeline_event', 'studio_update_delivery', 'studio_update_pack', 'studio_variation_impact',
      'studio_weekly_metric'
    ];
    const staffSession = sid(staff);
    const ownerSession = sid(owner);

    await as('authenticated', staff);
    assert.equal(await count('studio_time_entry'), 1, 'active staff reads own time entry');
    assert.equal(await count('studio_approval_confirmation'), 1, 'active staff reads own confirmation');
    await as('authenticated', owner);
    for (const table of rolloutTables) {
      assert.ok(await count(table) > 0, `owner sees a row in ${table} before session deletion`);
    }

    await db.exec('reset role');
    await db.query('delete from auth.sessions where id=$1', [staffSession]);
    await as('authenticated', staff);
    for (const table of rolloutTables) {
      assert.equal(await count(table), 0, `deleted staff session is refused on ${table}`);
    }
    await as('authenticated', owner);
    assert.ok(await count('studio_time_entry') > 0, 'owner with a live session still reads time entries');
    assert.ok(await count('studio_approval_record') > 0, 'owner with a live session still reads approvals');

    await db.exec('reset role');
    await db.query('delete from auth.sessions where id=$1', [ownerSession]);
    await as('authenticated', owner);
    for (const table of rolloutTables) {
      assert.equal(await count(table), 0, `deleted owner session is refused on ${table}`);
    }
    await denied("insert into studio_ai_policy(purpose,provider,mode,version) values ('after-delete','fixture','live',2)");
  } finally {
    await db.close();
  }
});
