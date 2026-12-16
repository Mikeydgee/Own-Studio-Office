import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const client = '10000000-0000-4000-8000-000000000002';
const clientSession = '50000000-0000-4000-8000-000000000001';
const anotherSession = '50000000-0000-4000-8000-000000000002';
const ambiguous = '10000000-0000-4000-8000-000000000004';
const other = '10000000-0000-4000-8000-000000000003';
const project = '20000000-0000-4000-8000-000000000001';
const commercialQuote = '30000000-0000-4000-8000-000000000001';
const wrongQuote = '30000000-0000-4000-8000-000000000002';
const enquiry = '40000000-0000-4000-8000-000000000001';
const otherProject = '20000000-0000-4000-8000-000000000002';

test('named access, exact reviews and handover enforce the scoped, auditable workflow', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema studio_private;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id));
      create function auth.jwt() returns jsonb language sql stable as $$
        select jsonb_build_object('session_id', current_setting('studio.test_session',true))
      $$;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('studio.test_user', true), '')::uuid
      $$;
      create table public.studio_projects(id uuid primary key, internal text, source_enquiry_id uuid);
      create table public.studio_quote_documents(
        id uuid primary key,enquiry_id uuid,version integer,sha256 text,total_pence integer,status text,
        scope text,sent_at timestamptz,sent_on date,valid_until date
      );
      create table public.studio_outbox(quote_document_id uuid,status text,sent_at timestamptz,recipient text,delivery_status text);
      create table public.studio_income(id uuid primary key,project_id uuid,voided_at timestamptz,accepted_quote_id uuid);
      create table public.studio_members(user_id uuid primary key, enabled boolean);
      create function studio_private.project_staff(owners_only boolean) returns boolean language sql stable as $$
        select auth.uid() = '${owner}'::uuid
      $$;
      insert into auth.users values ('${owner}', 'owner@example.com', now()),
        ('${client}', 'client@example.com', now()), ('${other}', 'other@example.com', null);
      insert into studio_projects values ('${project}','PRIVATE PROJECT FIELD','${enquiry}'),
        ('${otherProject}','PRIVATE OTHER PROJECT FIELD',null);
      insert into studio_quote_documents values
        ('${commercialQuote}','${enquiry}',1,repeat('a',64),4000,'sent',
          E'Move chair only\nDrawing: Drawing Q revision 1\nTiming: One working day\nVAT included',
          now()-interval '1 minute',current_date-1,current_date+10),
        ('${wrongQuote}','${enquiry}',2,repeat('b',64),4000,'sent',
          E'Move chair only\nDrawing: Drawing Q revision 1\nTiming: One working day\nVAT included',
          now()-interval '1 minute',current_date-1,current_date+10);
      insert into studio_outbox values
        ('${commercialQuote}','sent',now()-interval '1 minute','client@example.com','delivered'),
        ('${wrongQuote}','sent',now()-interval '1 minute','other@example.com','delivered');
      insert into studio_members values ('${owner}',true);
      insert into auth.sessions values ('${clientSession}','${client}'), ('${anotherSession}','${other}');
      create table fixture_feedback(id uuid primary key,project uuid,note text,actor uuid);
      create function studio_private.record_client_feedback(p_project uuid,p_body text,p_source text)
      returns uuid language sql security definer set search_path='' as $$
        insert into public.fixture_feedback values (gen_random_uuid(),p_project,p_body,auth.uid()) returning id
      $$;
    `);
    const authSource = await readFile(new URL('../supabase/migrations/20261215220000_auth_sessions.sql', import.meta.url), 'utf8');
    const activeSession = authSource.match(/create function public\.studio_auth_session_active\(\)[\s\S]*?\$\$;/)?.[0];
    assert.ok(activeSession, 'use the actual Auth session check in the fixture');
    await db.exec(activeSession);
    await db.exec(await readFile(new URL('../supabase/migrations/20261218030100_client_viewer.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261218030200_client_review_receipts.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261218030300_client_handover_aftercare.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261218030400_client_variation_quote_trace.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261218071000_client_identity_session_lock.sql', import.meta.url), 'utf8'));
    await db.exec(`set studio.test_session = '${clientSession}'`);
    const result = async (expression: string) => (await db.query<{ result: unknown }>(`select ${expression} as result`)).rows[0].result;
    await db.exec(`set role authenticated; set studio.test_user = '${owner}'`);
    assert.equal(await result(`studio_client_viewer_publish('${project}','Shared title','Shared summary','Meet us','client',true)`), true);
    assert.equal(await result(`studio_client_viewer_publish('${otherProject}','Other job','','','studio',true)`), true);
    assert.equal(await result(`studio_client_viewer_grant('${project}','owner@example.com','Not a client',now()+interval '7 days')`), false);
    assert.equal(await result(`studio_client_viewer_grant('${project}','other@example.com','Unverified',now()+interval '7 days')`), false);
    await db.exec(`reset role; insert into auth.users values ('${ambiguous}', ' CLIENT@example.COM ', now());
      set role authenticated; set studio.test_user='${owner}'`);
    assert.equal(await result(`studio_client_viewer_grant('${project}','client@example.com','Ambiguous',now()+interval '7 days')`), false);
    await db.exec(`reset role; delete from auth.users where id='${ambiguous}'; set role authenticated`);
    assert.equal(await result(`studio_client_viewer_grant('${project}','client@example.com','Named client',now()+interval '7 days')`), true);
    assert.equal(await result(`studio_client_viewer_milestone('${project}',null,'Survey',date '2028-01-15',
      date '2028-01-17','estimated','studio','Weather dependent')`), true);
    await db.exec(`set studio.test_user = '${client}'`);
    const view = await result(`studio_client_viewer('${project}')`);
    assert.equal(JSON.stringify(view).includes('PRIVATE'), false);
    assert.equal(JSON.stringify(view).includes('"certainty":"estimated"'), true);
    assert.equal(await result(`studio_client_viewer('${otherProject}')`), null);
    assert.equal(await result(`studio_client_viewer_admin('${project}')`), null);
    assert.equal(await result(`studio_client_viewer_grant('${otherProject}','client@example.com','Myself',now()+interval '7 days')`), false);
    assert.deepEqual((await db.query('select project_id, title from studio_client_viewer_list()')).rows,
      [{ project_id: project, title: 'Shared title' }]);
    await assert.rejects(db.query('select * from studio_client_memberships'), /permission denied/);
    await db.exec(`set studio.test_user = '${owner}'`);
    const choice = (title: string, prior = 'null', review = 'null') =>
      `studio_client_issue_review('${project}',${review},${prior},null,'${title}','Seating only','Drawing A Rev B','No delay',null,null,null,'PRIVATE survey ref')`;
    const design = String(await result(choice('Initial design')));
    assert.match(design, /^[a-f0-9-]{36}$/);
    assert.equal(await result(choice('Updated design', '1', `'${design}'`)), design);
    const today = String(await result(`studio_client_issue_review('${project}',null,null,null,'Due today','Curtains only','Drawing C','No delay',
      null,null,(now() at time zone 'Europe/London')::date,'Fixture survey')`));
    assert.match(today, /^[a-f0-9-]{36}$/);
    // Load a real previously issued revision whose deadline is now in the past.
    const expired = '50000000-0000-4000-8000-000000000010';
    await db.exec(`reset role;
      insert into studio_client_reviews(id,project_id) values ('${expired}','${project}');
      insert into studio_client_review_revisions(review_id,revision,title,scope,drawing_ref,schedule_effect,response_by,verification_ref,issued_by)
        values ('${expired}',1,'Expired fixture','Old finish','Drawing B','No delay',
          (now() at time zone 'Europe/London')::date-1,'Fixture survey','${owner}');
      set role authenticated; set studio.test_user = '${client}'`);
    assert.equal(await result(`studio_client_respond_review('${project}','${expired}',1,'accepted')`), false, 'expired revision has no new receipt');
    assert.equal(await result(`studio_client_respond_review('${project}','${today}',1,'accepted')`), true, 'the whole London deadline day remains open');
    assert.equal(await result(`exists (select 1 from jsonb_array_elements(studio_client_review_bundle('${project}',false)->'receipts') r
      where r->>'id'='${expired}')`), false);
    // Remove this fixture-only unresolved review before the separate handover scenario.
    await db.exec(`reset role; delete from studio_client_reviews where id='${expired}'; set role authenticated`);
    assert.equal(await result(`studio_client_respond_review('${project}','${design}',1,'accepted')`), false);
    assert.equal(await result(`studio_client_respond_review('${otherProject}','${design}',2,'accepted')`), false);
    assert.equal(await result(`studio_client_respond_review('${project}','${design}',2,'accepted')`), true);
    assert.match(String(await result(`studio_client_submit_feedback('${project}','Verified note')`)), /^[a-f0-9-]{36}$/);
    await db.exec(`set studio.test_session='${anotherSession}'`);
    assert.equal(await result(`studio_client_viewer('${project}')`), null, 'a different Auth user owns this session');
    await db.exec("set studio.test_session='invalid-test-value'");
    assert.equal(await result(`studio_client_viewer('${project}')`), null, 'malformed session id denies without error');
    await db.exec(`reset role; delete from auth.sessions where id='${clientSession}';
      set role service_role; set studio.test_session=''; set studio.test_user=''`);
    assert.equal(await result("studio_client_access_request_allowed('client@example.com')"), true,
      'verified OTP eligibility does not need an existing Auth session');
    await db.exec(`set role authenticated; set studio.test_session='${clientSession}'; set studio.test_user='${client}'`);
    assert.equal(await result(`studio_client_viewer('${project}')`), null, 'ended Auth session denies even with a live grant');
    assert.deepEqual((await db.query('select project_id from studio_client_viewer_list()')).rows,[]);
    assert.equal(await result(`studio_client_handover_bundle('${project}',false)`), null);
    assert.equal(await result(`studio_client_request_variation('${project}','${design}',2,'Denied without a session')`), null);
    assert.equal(await result(`studio_client_submit_feedback('${project}','Denied without a session')`), null);
    assert.equal(await result(`studio_client_respond_review('${project}','${design}',2,'declined')`), false);
    assert.equal(await result(`studio_client_accept_handover('${project}',1)`), false);
    await db.exec(`reset role; insert into auth.sessions values ('${clientSession}','${client}');
      set role authenticated`);

    assert.equal(await result(`studio_client_respond_review('${project}','${design}',2,'declined')`), false);
    const request = String(await result(`studio_client_request_variation('${project}','${design}',2,'Move the chair')`));
    assert.match(request, /^[a-f0-9-]{36}$/);
    assert.equal(await result(`studio_client_request_variation('${project}','${design}',2,'Move the chair')`), request);
    assert.equal(await result(`studio_client_issue_review('${project}',null,null,'${request}','Invalid','Scope','Drawing','No change',1500,'included',current_date+10,'Evidence')`), null);
    await db.exec(`set studio.test_user = '${owner}'`);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), false);
    assert.equal(await result(`studio_client_record_estimate('${project}','${request}',3000,'')`), false);
    assert.equal(await result(`studio_client_record_estimate('${project}','${request}',3000,'PRIVATE supplier evidence')`), true);
    const quote = String(await result(`studio_client_issue_review('${project}',null,null,'${request}','Firm change',
      E'Move chair only\nDrawing: Drawing Q revision 1\nTiming: One working day\nVAT included','Drawing Q revision 1','One working day',4000,'included',current_date+10,'PRIVATE verified quote')`));
    assert.match(quote, /^[a-f0-9-]{36}$/);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), false);
    await db.exec(`set studio.test_user = '${client}'`);
    const bundle = await result(`studio_client_review_bundle('${project}',false)`);
    assert.match(JSON.stringify(bundle), /"amount_pence":4000/);
    assert.doesNotMatch(JSON.stringify(bundle), /PRIVATE/);
    assert.equal(await result(`studio_client_respond_review('${project}','${quote}',2,'accepted')`), false);
    assert.equal(await result(`studio_client_respond_review('${project}','${quote}',1,'accepted')`), true);
    await db.exec(`set studio.test_user = '${owner}'`);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',2)`), false);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), false);
    assert.equal(await result(`studio_client_link_variation_quote('${otherProject}','${request}',1,'${commercialQuote}')`), false);
    assert.equal(await result(`studio_client_link_variation_quote('${project}','${request}',1,'${wrongQuote}')`), false);
    assert.equal(await result(`studio_client_link_variation_quote('${project}','${request}',1,'${commercialQuote}')`), true);
    assert.equal(await result(`studio_client_link_variation_quote('${project}','${request}',1,'${commercialQuote}')`), true);
    assert.deepEqual((await db.query('select quote_id,linked,invoice_count::int from studio_client_variation_commercial_trace($1)',[project])).rows,
      [{quote_id:commercialQuote,linked:true,invoice_count:0}]);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), true);

    const publish = (prior: string, checked: boolean) =>
      `studio_client_publish_handover('${project}',${prior},'Drawing Q/1','Use the care sheet','One-year care support','${client}',${checked})`;
    assert.equal(await result(publish('null',false)), null);
    const snag = String(await result(`studio_client_record_snag('${project}','Hall','Adjust door','studio',null)`));
    assert.equal(await result(publish('null',true)), null);
    assert.equal(await result(`studio_client_close_snag('${project}','${snag}','Checked in person')`), true);
    assert.equal(await result(publish('null',true)), 1);
    const later = String(await result(`studio_client_record_snag('${project}','Hall','Tighten handle','studio',null)`));
    assert.equal(await result(`studio_client_close_snag('${project}','${later}','Checked handle')`), true);
    await db.exec(`set studio.test_user = '${client}'`);
    assert.equal(await result(`studio_client_accept_handover('${project}',1)`), false);
    await db.exec(`set studio.test_user = '${owner}'`);
    assert.equal(await result(publish('1',true)), 2);
    await db.exec(`set studio.test_user = '${client}'`);
    assert.equal(await result(`studio_client_accept_handover('${project}',1)`), false);
    assert.equal(await result(`studio_client_accept_handover('${project}',2)`), true);
    assert.equal(await result(`studio_client_accept_handover('${project}',2)`), false);
    assert.match(JSON.stringify(await result(`studio_client_handover_bundle('${project}',false)`)), /"aftercare":\[\]/);
    await db.exec(`set studio.test_user = '${owner}'`);
    const admin = await result(`studio_client_handover_bundle('${project}',true)`) as {
      aftercare: { purpose: string; hold_for_feedback: boolean }[]
    };
    assert.deepEqual(admin.aftercare.map((x)=>x.purpose), ['check_in','review_request']);
    assert.equal(admin.aftercare[1].hold_for_feedback,true);
    assert.equal(await result(publish('2',true)), null);

    await db.exec(`set studio.test_user = '${owner}'`);
    assert.equal(await result(`studio_client_viewer_revoke('${project}','${client}')`), true);
    await db.exec(`set studio.test_user = '${client}'`);
    assert.equal(await result(`studio_client_viewer('${project}')`), null);
    assert.equal(await result(`studio_client_request_variation('${project}','${design}',2,'Revoked account')`), null);
    assert.equal(await result(`studio_client_submit_feedback('${project}','Revoked account')`), null);
    await db.exec('reset role');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from fixture_feedback')).rows[0].n,1);
    await db.exec('set role authenticated');

    await db.exec(`reset role; update studio_client_memberships set revoked_at=null, expires_at=now()-interval '1 day';
      set role authenticated; set studio.test_user='${client}'`);
    assert.equal(await result(`studio_client_viewer('${project}')`), null);
    await db.exec(`reset role; update studio_client_memberships set expires_at=now()+interval '1 day';
      update auth.users set email='changed@example.com' where id='${client}';
      set role authenticated; set studio.test_user='${client}'`);
    assert.equal(await result(`studio_client_viewer('${project}')`), null);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query(`select studio_client_viewer('${project}')`), /permission denied/);
  } finally {
    await db.close();
  }
});
