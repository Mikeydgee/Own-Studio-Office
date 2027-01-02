import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';
import { parseAgentMemory, readMemory, remember, saveMemory, undoMemory } from '../lib/agent-memory.ts';
import { startNamedTask } from '../lib/agent-start.ts';
import { bookingSlots } from '../lib/booking.ts';
import { chatMessageFromTask, chatSearchPattern, chatTaskDraft } from '../lib/chat.ts';
import { parseWaitingCounts } from '../lib/waiting.ts';
import { londonTime } from '../lib/studio-time.ts';
import { projectQuestions, verifiedProposal } from '../lib/project.ts';
import { decisionCostPence } from '../lib/project-decisions.ts';
import { enquiryLane, isEnquiryId, studioDate } from '../lib/studio.ts';
import { verifyBriefSignature } from '../lib/signed-event.ts';
import { webhookSignature, webhookSignatureValid } from '../lib/webhook-signature.ts';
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

test('migrations apply in order to a clean Postgres database', async () => {
  const db = await install();
  try {
    const { rows } = await db.query<{ tablename: string; rowsecurity: boolean }>(
      "select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'studio_%'"
    );
    for (const name of ['studio_members', 'studio_tasks', 'studio_outbox', 'studio_projects', 'studio_project_activity',
      'studio_drawing_issues', 'studio_project_decisions', 'studio_notifications', 'studio_runs', 'studio_site_scan', 'studio_site_suggestions',
      'studio_documents', 'studio_document_revisions', 'studio_email_templates', 'studio_email_template_revisions',
      'studio_opportunities', 'studio_campaigns', 'studio_questions', 'studio_followups',
      'studio_social_posts', 'studio_growth_reviews', 'studio_enquiry_lead_skips',
      'studio_email_suppressions', 'studio_project_updates', 'studio_sourcing_items', 'studio_sourcing_decisions', 'studio_bookings',
      'studio_webhook_endpoints', 'studio_webhook_deliveries', 'studio_webhook_attempts',
      'studio_api_tokens', 'studio_api_activity', 'studio_api_idempotency', 'studio_inbound_events',
      'studio_expenses', 'studio_handoffs', 'studio_social_plans', 'studio_task_questions',
      'studio_chat_followup_reads', 'studio_feed_dismissals', 'studio_team_messages', 'studio_team_reads', 'studio_auth_session_meta', 'studio_security_events',
      'studio_auth_throttle', 'studio_security_notify_log', 'studio_security_failures', 'studio_robin_chat_requests',
      'studio_memory_scope',
      'studio_space_inputs', 'studio_space_reviews', 'studio_regulation_sources', 'studio_drawing_files',
      'studio_drawing_checks', 'studio_drawing_findings', 'studio_drawing_annotations',
      'studio_annotation_carries', 'studio_materials', 'studio_spec_packs']) {
      assert.ok(rows.some((row) => row.tablename === name && row.rowsecurity), `${name} has RLS`);
    }
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_raise_task_question','studio_answer_task_question') order by routine_name"
    )).rows.map((row) => row.routine_name), ['studio_answer_task_question', 'studio_raise_task_question']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_chat_messages' and column_name in ('task_id','needs_input','owner_read_at','follow_up_kind','suggestions') order by column_name"
    )).rows.map((row) => row.column_name), ['follow_up_kind', 'needs_input', 'owner_read_at', 'suggestions', 'task_id']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_chat_followup_reads' and column_name in ('follow_up_id','read_at') order by column_name"
    )).rows.map((row) => row.column_name), ['follow_up_id', 'read_at']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_feed_dismissals' and column_name in ('item_id','dismissed_by','dismissed_at') order by column_name"
    )).rows.map((row) => row.column_name), ['dismissed_at', 'dismissed_by', 'item_id']);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from pg_views where schemaname='public' and viewname='studio_task_questions_latest'"
    )).rows[0].count, 1);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_team_messages' and column_name in ('thread_id','from_actor','to_actor','kind','facts','source','source_id') order by column_name"
    )).rows.map((row) => row.column_name), ['facts', 'from_actor', 'kind', 'source', 'source_id', 'thread_id', 'to_actor']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_bookings' and column_name in ('owner_id','updated_at') order by column_name"
    )).rows.map((row) => row.column_name), ['owner_id', 'updated_at']);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_api_booking_page','studio_api_booking_read','studio_api_reconcile_available','studio_api_webhook_delivery_page','studio_api_webhook_delivery_read') order by routine_name"
    )).rows.map((row) => row.routine_name), [
      'studio_api_booking_page', 'studio_api_booking_read', 'studio_api_reconcile_available',
      'studio_api_webhook_delivery_page', 'studio_api_webhook_delivery_read'
    ]);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_webhook_deliveries' and column_name in ('replay_of','replayed_by','replayed_at','attempt_limit','signed_at') order by column_name"
    )).rows.map((row) => row.column_name), [
      'attempt_limit', 'replay_of', 'replayed_at', 'replayed_by', 'signed_at'
    ]);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_webhook_test_create','studio_webhook_test_record','studio_webhook_delivery_retry') order by routine_name"
    )).rows.map((row) => row.routine_name), [
      'studio_webhook_delivery_retry', 'studio_webhook_test_create', 'studio_webhook_test_record'
    ]);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_inbound_events' and column_name in ('event_type','owner_id','payload','received_at','source_token_id') order by column_name"
    )).rows.map((row) => row.column_name), ['event_type', 'owner_id', 'payload', 'received_at', 'source_token_id']);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_inbound_event_accept','studio_inbound_event_list') order by routine_name"
    )).rows.map((row) => row.routine_name), ['studio_inbound_event_accept', 'studio_inbound_event_list']);
    const scopes = (await db.query<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conname='studio_api_tokens_scopes_check'"
    )).rows[0].def;
    assert.match(scopes, /events:write/);
    assert.match(scopes, /events:read/);
    assert.match(scopes, /deliveries:redeliver/);
    assert.match(scopes, /mail:read/);
    assert.match(scopes, /mail:retry/);
    assert.match(scopes, /cardinality\(scopes\) <= 13/);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_api_event_page','studio_api_event_read') order by routine_name"
    )).rows.map((row) => row.routine_name), ['studio_api_event_page', 'studio_api_event_read']);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_api_delivery_redeliver','studio_inbound_event_delivery_redeliver') order by routine_name"
    )).rows.map((row) => row.routine_name), [
      'studio_api_delivery_redeliver', 'studio_inbound_event_delivery_redeliver'
    ]);
    assert.match((await db.query<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conname='studio_webhook_endpoints_events_check'"
    )).rows[0].def, /integration\.event/);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_api_idempotency' and column_name in ('owner_id','token_id') order by column_name"
    )).rows.map((row) => row.column_name), ['owner_id', 'token_id']);
    assert.match((await db.query<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conname='studio_api_idempotency_owner_id_idem_key_key'"
    )).rows[0].def, /UNIQUE \(owner_id, idem_key\)/);
    assert.equal((await db.query<{ args: string }>(
      "select pg_get_function_arguments(oid) as args from pg_proc where proname='studio_api_idempotency_begin'"
    )).rows[0].args, 'p_owner uuid, p_token uuid, p_key text, p_method text, p_route text, p_hash text');
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_expenses' and column_name in ('amount_pence','decision_id','project_id','sourcing_item_id','vat_pence') order by column_name"
    )).rows.map((row) => row.column_name), ['amount_pence', 'decision_id', 'project_id', 'sourcing_item_id', 'vat_pence']);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_expense_mark_invoiced','studio_expense_mark_paid','studio_expense_void','studio_submit_expense') order by routine_name"
    )).rows.map((row) => row.routine_name), [
      'studio_expense_mark_invoiced', 'studio_expense_mark_paid', 'studio_expense_void', 'studio_submit_expense'
    ]);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name='studio_save_social_plan'"
    )).rows.map((row) => row.routine_name), ['studio_save_social_plan']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_sourcing_items' and column_name in ('committed_on','decision_id','delivery_confirmed_on','expected_on','finish','needed_on','quantity','void_reason','voided_at','voided_by') order by column_name"
    )).rows.map((row) => row.column_name), [
      'committed_on', 'decision_id', 'delivery_confirmed_on', 'expected_on', 'finish',
      'needed_on', 'quantity', 'void_reason', 'voided_at', 'voided_by'
    ]);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select distinct routine_name from information_schema.routines where routine_name in ('studio_sourcing_board','studio_sourcing_decide','studio_sourcing_studio_decide','studio_void_sourcing_item') order by routine_name"
    )).rows.map((row) => row.routine_name), [
      'studio_sourcing_board', 'studio_sourcing_decide', 'studio_sourcing_studio_decide', 'studio_void_sourcing_item'
    ]);
    assert.deepEqual((await db.query<{ routine_name: string }>(
      "select routine_name from information_schema.routines where routine_name in ('studio_send_handoff','studio_task_handoffs','studio_worker_handoff') order by routine_name"
    )).rows.map((row) => row.routine_name), [
      'studio_send_handoff', 'studio_task_handoffs', 'studio_worker_handoff'
    ]);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_tasks' and column_name in ('mailbox_id','owner_only') order by column_name"
    )).rows.map((row) => row.column_name), ['mailbox_id', 'owner_only']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_outbox' and column_name='mailbox_id'"
    )).rows.map((row) => row.column_name), ['mailbox_id']);
    assert.deepEqual((await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name='studio_agent_memory' and column_name in ('agent','area','subject','subject_id','approval','source','source_id','answered_by_message_id') order by column_name"
    )).rows.map((row) => row.column_name), [
      'agent', 'answered_by_message_id', 'approval', 'area', 'source', 'source_id', 'subject', 'subject_id'
    ]);
  } finally {
    await db.close();
  }
});

// Legacy tests assume an MFA member has a live Auth session unless they name
// a session id. SEC-13 now requires one, so a stable session is created for
// the fixture user on first use. Tests that check revoked or absent sessions
// pass their own session id.
const defaultSessionFor = (sub: string) =>
  `4f000000-0000-4000-8000-${createHash('sha256').update(sub).digest('hex').slice(0, 12)}`;

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string, sessionId?: string) {
  // A live session row is required by the shared RLS gate; explicit session
  // ids are left as-is so revoked-session tests still fail closed.
  if (role === 'authenticated' && sub && !sessionId) sessionId = (await ensureTestSession(db, sub)) ?? undefined;
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal, session_id: sessionId ?? null })]);
}

test('suppressed addresses stay owner-visible and a customer reply queues one approved email', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    await db.query("insert into studio_email_suppressions(address,reason,detail) values ('bounced@resend.dev','bounced','Mailbox full')");

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ address: string }>('select address from studio_email_suppressions')).rows.length, 1);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query('select address from studio_email_suppressions')).rows.length, 0);
    assert.equal((await db.query<{ mail: string | null }>(
      "select studio_queue_customer_reply('nadia@example.com','Re: your quote','Hello','<parent@example.com>','<parent@example.com>') as mail"
    )).rows[0].mail, null);

    await assume(db, 'anon');
    await assert.rejects(db.query('select address from studio_email_suppressions'));

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const created = await db.query<{ mail: string }>(
      "select studio_queue_customer_reply('nadia@example.com','Re: your quote','Hello Nadia','<parent@example.com>','<parent@example.com>') as mail"
    );
    const mailId = created.rows[0].mail;
    assert.match(mailId, /^[0-9a-f-]{36}$/);
    const row = await db.query<{
      source_email: string; status: string; recipient: string; in_reply_to: string | null; subject: string;
    }>('select t.source_email, t.status, o.recipient, o.in_reply_to, o.subject ' +
      'from studio_outbox o join studio_tasks t on t.id = o.task_id where o.id = $1', [mailId]);
    assert.equal(row.rows[0].source_email, 'nadia@example.com');
    assert.equal(row.rows[0].status, 'review');
    assert.equal(row.rows[0].recipient, 'nadia@example.com');
    assert.equal(row.rows[0].in_reply_to, '<parent@example.com>');
    assert.equal(row.rows[0].subject, 'Re: your quote');
    assert.equal((await db.query<{ mail: string | null }>(
      "select studio_queue_customer_reply('not-an-email','Re: x','Hello',null,null) as mail"
    )).rows[0].mail, null);

    await db.query('delete from studio_email_suppressions where address = $1', ['bounced@resend.dev']);
    assert.equal((await db.query('select address from studio_email_suppressions')).rows.length, 0);
  } finally {
    await db.close();
  }
});

test('a booking status email is queued once and only by the owner', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const confirmed = await db.query<{ id: string }>(
      "insert into studio_bookings (name,email,kind,starts_at,status) values ('Nadia Hart','nadia@example.com','consultation','2026-12-20T10:00:00Z','confirmed') returning id"
    );
    const bookingId = confirmed.rows[0].id;
    const pending = await db.query<{ id: string }>(
      "insert into studio_bookings (name,email,kind,starts_at,status) values ('Sam Pending','sam@example.com','site_visit','2026-12-21T10:00:00Z','pending') returning id"
    );

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ mail: string | null }>(
      'select studio_queue_booking_email($1,$2,$3,$4) as mail',
      [bookingId, 'confirmed', 'Your consultation is confirmed', 'Hello Nadia']
    )).rows[0].mail, null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const queued = await db.query<{ mail: string }>(
      'select studio_queue_booking_email($1,$2,$3,$4) as mail',
      [bookingId, 'confirmed', 'Your consultation is confirmed', 'Hello Nadia']
    );
    const mailId = queued.rows[0].mail;
    assert.match(mailId, /^[0-9a-f-]{36}$/);
    const row = await db.query<{
      title: string; status: string; source_email: string; source_event: string;
      recipient: string; subject: string; body: string;
    }>('select t.title, t.status, t.source_email, t.source_event, o.recipient, o.subject, o.body '
      + 'from studio_outbox o join studio_tasks t on t.id = o.task_id where o.id = $1', [mailId]);
    assert.equal(row.rows[0].status, 'review');
    assert.equal(row.rows[0].source_email, 'nadia@example.com');
    assert.equal(row.rows[0].recipient, 'nadia@example.com');
    assert.equal(row.rows[0].subject, 'Your consultation is confirmed');
    assert.equal(row.rows[0].body, 'Hello Nadia');
    assert.equal(row.rows[0].source_event, `booking-mail:${bookingId}:confirmed`);
    assert.match(row.rows[0].title, /^Booking confirmed/);

    assert.equal((await db.query<{ mail: string | null }>(
      'select studio_queue_booking_email($1,$2,$3,$4) as mail',
      [bookingId, 'confirmed', 'Your consultation is confirmed', 'Hello Nadia']
    )).rows[0].mail, null);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_outbox')).rows[0].count, 1);

    assert.equal((await db.query<{ mail: string | null }>(
      'select studio_queue_booking_email($1,$2,$3,$4) as mail',
      [pending.rows[0].id, 'confirmed', 'Too early', 'Hello Sam']
    )).rows[0].mail, null);
    assert.equal((await db.query<{ mail: string | null }>(
      'select studio_queue_booking_email($1,$2,$3,$4) as mail',
      [bookingId, 'confirmed', 'Bad body', '']
    )).rows[0].mail, null);
  } finally {
    await db.close();
  }
});

test('a client booking token can cancel once and request one reschedule', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const tokenA = 'a'.repeat(64);
    const tokenB = 'b'.repeat(64);
    const tokenC = 'c'.repeat(64);
    const expired = 'd'.repeat(64);
    const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');
    const inserted = await db.query<{ id: string; name: string }>(
      `insert into studio_bookings
        (name,email,kind,starts_at,status,manage_token_hash,manage_token_expires_at,calendar_event_id)
       values
        ('Nadia Hart','nadia@example.com','consultation','2020-01-01T10:00:00Z','confirmed',$1,now()+interval '30 days','evt_nadia'),
        ('Sam Reed','sam@example.com','site_visit','2020-01-02T10:00:00Z','confirmed',$2,now()+interval '30 days',null),
        ('Eve Stone','eve@example.com','consultation','2020-01-03T10:00:00Z','confirmed',$3,now()+interval '30 days',null),
        ('Old Link','old@example.com','site_visit','2020-01-04T10:00:00Z','confirmed',$4,now()-interval '1 day',null)
       returning id,name`,
      [tokenHash(tokenA), tokenHash(tokenB), tokenHash(tokenC), tokenHash(expired)]
    );
    const byName = Object.fromEntries(inserted.rows.map((row) => [row.name, row.id]));
    const idA = byName['Nadia Hart'];
    const idB = byName['Sam Reed'];
    const idC = byName['Eve Stone'];
    assert.ok(idA && idB && idC);

    await assume(db, 'anon');
    const viewA = await db.query<{ name: string; kind: string; status: string }>(
      'select name, kind, status from studio_booking_manage_view($1)', [tokenA]
    );
    assert.equal(viewA.rows.length, 1);
    assert.equal(viewA.rows[0].name, 'Nadia');
    assert.equal(viewA.rows[0].kind, 'consultation');
    assert.equal(viewA.rows[0].status, 'confirmed');
    assert.equal((await db.query<{ name: string }>('select name from studio_booking_manage_view($1)', [tokenB])).rows[0].name, 'Sam');
    assert.equal((await db.query('select * from studio_booking_manage_view($1)', ['z'.repeat(64)])).rows.length, 0);
    assert.equal((await db.query('select * from studio_booking_manage_view($1)', [expired])).rows.length, 0);
    assert.equal((await db.query('select * from studio_booking_manage_view($1)', ['a'.repeat(63)])).rows.length, 0);

    const cancelled = await db.query<{ outcome: string; calendar_event_id: string | null; mail_queued: boolean }>(
      'select * from studio_booking_cancel_by_token($1,$2,$3,$4)',
      [tokenA, 'Booking update — test', 'Hello Nadia, your booking is cancelled.', true]
    );
    assert.equal(cancelled.rows[0].outcome, 'cancelled');
    assert.equal(cancelled.rows[0].calendar_event_id, 'evt_nadia');
    assert.equal(cancelled.rows[0].mail_queued, true);

    await assume(db, 'service_role');
    const a = await db.query<{
      status: string; cancelled_via: string; calendar_cleanup_status: string; calendar_event_id: string | null;
    }>('select status,cancelled_via,calendar_cleanup_status,calendar_event_id from studio_bookings where id=$1', [idA]);
    assert.equal(a.rows[0].status, 'cancelled');
    assert.equal(a.rows[0].cancelled_via, 'client');
    assert.equal(a.rows[0].calendar_cleanup_status, 'pending');
    assert.equal(a.rows[0].calendar_event_id, 'evt_nadia');
    assert.equal((await db.query<{ status: string }>('select status from studio_bookings where id=$1', [idB])).rows[0].status, 'confirmed');

    const mail = await db.query<{
      recipient: string; subject: string; body: string; approved_by: string; source_event: string; status: string;
    }>('select o.recipient,o.subject,o.body,o.approved_by,t.source_event,t.status '
      + 'from studio_outbox o join studio_tasks t on t.id = o.task_id where t.source_event = $1',
    [`booking-cancel-client:${idA}`]);
    assert.equal(mail.rows.length, 1);
    assert.equal(mail.rows[0].recipient, 'nadia@example.com');
    assert.equal(mail.rows[0].approved_by, ids.owner);
    assert.equal(mail.rows[0].status, 'review');
    assert.equal(mail.rows[0].source_event, `booking-cancel-client:${idA}`);
    // SEC-04: the caller cannot choose the wording and no raw token is stored.
    assert.equal(mail.rows[0].subject, 'Booking update — Own. Interior Design');
    assert.match(mail.rows[0].body, /^Hello Nadia,/);
    assert.match(mail.rows[0].body, /has been cancelled\./);
    assert.match(mail.rows[0].body, /John/);
    assert.equal(JSON.stringify(mail.rows[0]).includes('Booking update — test'), false);
    assert.equal(JSON.stringify(mail.rows[0]).includes('Hello Nadia, your booking is cancelled.'), false);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from information_schema.columns where table_name='studio_bookings' and column_name='manage_token'"
    )).rows[0].count, 0);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from information_schema.columns where table_name='studio_bookings' and column_name='manage_token_hash'"
    )).rows[0].count, 1);
    const storedHash = (await db.query<{ manage_token_hash: string }>(
      'select manage_token_hash from studio_bookings where id=$1', [idA]
    )).rows[0].manage_token_hash;
    assert.equal(storedHash, createHash('sha256').update(tokenA).digest('hex'));
    assert.equal(storedHash.includes(tokenA), false);

    await assume(db, 'anon');
    const again = await db.query<{ outcome: string; mail_queued: boolean }>(
      'select * from studio_booking_cancel_by_token($1,$2,$3,$4)',
      [tokenA, 'Booking update — test', 'Hello Nadia, your booking is cancelled.', true]
    );
    assert.equal(again.rows[0].outcome, 'already_cancelled');
    assert.equal(again.rows[0].mail_queued, false);
    await assume(db, 'service_role');
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_outbox')).rows[0].count, 1);

    await assume(db, 'service_role');
    const closedDays = (await db.query<{ closed_on: string }>(
      'select closed_on::text as closed_on from studio_booking_closures'
    )).rows.map((row) => row.closed_on);
    await assume(db, 'anon');
    const slots = bookingSlots(new Date(), 14, closedDays);
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenA, slots[0].start]
    )).rows[0].outcome, 'cancelled');

    const noMail = await db.query<{ outcome: string; mail_queued: boolean }>(
      'select * from studio_booking_cancel_by_token($1,$2,$3,$4)', [tokenB, '', '', false]
    );
    assert.equal(noMail.rows[0].outcome, 'cancelled');
    assert.equal(noMail.rows[0].mail_queued, false);
    await assume(db, 'service_role');
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_outbox')).rows[0].count, 1);

    await assume(db, 'anon');
    const requested = await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenC, slots[0].start]
    );
    assert.equal(requested.rows[0].outcome, 'requested');
    await assume(db, 'service_role');
    const c = await db.query<{ requested_starts_at: string | Date; reschedule_status: string }>(
      'select requested_starts_at,reschedule_status from studio_bookings where id=$1', [idC]
    );
    assert.equal(new Date(c.rows[0].requested_starts_at).toISOString(), slots[0].start);
    assert.equal(c.rows[0].reschedule_status, 'requested');
    const task = await db.query<{ status: string; source_event: string }>(
      'select status,source_event from studio_tasks where source_event=$1', [`booking-reschedule:${idC}`]
    );
    assert.equal(task.rows[0].status, 'review');
    assert.equal(task.rows[0].source_event, `booking-reschedule:${idC}`);

    await assume(db, 'anon');
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenC, slots[0].start]
    )).rows[0].outcome, 'requested');
    await assume(db, 'service_role');
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_tasks where source_event=$1', [`booking-reschedule:${idC}`]
    )).rows[0].count, 1);
    await assume(db, 'anon');
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenC, slots[1].start]
    )).rows[0].outcome, 'already_requested');

    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', ['z'.repeat(64), slots[0].start]
    )).rows[0].outcome, 'invalid');
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [expired, slots[0].start]
    )).rows[0].outcome, 'invalid');
    assert.equal((await db.query<{ outcome: string }>(
      'select outcome from studio_booking_cancel_by_token($1,$2,$3,$4)', [expired, 'x', 'y', true]
    )).rows[0].outcome, 'invalid');

    await assume(db, 'service_role');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_booking_record_calendar_cleanup($1,'removed') as ok", [tokenA]
    )).rows[0].ok, true);
    const cleaned = await db.query<{ calendar_event_id: string | null; calendar_cleanup_status: string }>(
      'select calendar_event_id,calendar_cleanup_status from studio_bookings where id=$1', [idA]
    );
    assert.equal(cleaned.rows[0].calendar_event_id, null);
    assert.equal(cleaned.rows[0].calendar_cleanup_status, 'removed');

    await assume(db, 'anon');
    await assert.rejects(db.query("select studio_booking_record_calendar_cleanup($1,'failed')", [tokenA]));
    assert.equal((await db.query<{ status: string }>('select status from studio_booking_manage_view($1)', [tokenA])).rows[0].status, 'cancelled');
  } finally {
    await db.close();
  }
});

test('staff accept or decline one requested reschedule with a real calendar and mail outcome', async () => {
  const db = await install();
  try {
    type Decision = {
      outcome: string; starts_at: string | Date | null; calendar_event_id: string | null;
      mail_queued: boolean; request_id: string | null;
    };
    // Start two days ahead over three weeks so weekends and bank holidays
    // (including Christmas and New Year) can never reduce the fixture below 19.
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() + 2);
    const slots = bookingSlots(start, 21);
    assert.ok(slots.length >= 19, 'enough future booking slots');
    const token = {
      a: 'a'.repeat(64), b: 'b'.repeat(64), c: 'c'.repeat(64), d: 'd'.repeat(64),
      e: 'e'.repeat(64), f: 'f'.repeat(64), g: '1'.repeat(64), h: '2'.repeat(64), i: '3'.repeat(64)
    };
    const past = new Date(Date.now() - 86_400_000).toISOString();

    await assume(db, 'service_role');
    const add = async (
      name: string, email: string, manage: string, starts: string, status: 'confirmed' | 'cancelled',
      event: string | null, requested: string | null = null
    ) => (await db.query<{ id: string; reschedule_request_id: string | null }>(
      `insert into studio_bookings
        (name,email,kind,starts_at,status,manage_token_hash,manage_token_expires_at,calendar_event_id,
         requested_starts_at,reschedule_status,reschedule_request_id)
       values ($1,$2,'consultation',$3,$4,$5,now()+interval '30 days',$6,$7,$8,
         case when $8 = 'requested' then gen_random_uuid() else null end)
       returning id,reschedule_request_id`,
      [name, email, starts, status, createHash('sha256').update(manage).digest('hex'),
        event, requested, requested ? 'requested' : null]
    )).rows[0];

    const a = await add('Ada Accept', 'ada@example.com', token.a, slots[0].start, 'confirmed', 'evt_a');
    const b = await add('Ben Decline', 'ben@example.com', token.b, slots[1].start, 'confirmed', 'evt_b');
    const c = await add('Cara Cancelled', 'cara@example.com', token.c, slots[2].start, 'cancelled', 'evt_c', slots[13].start);
    const d = await add('Dee Stale', 'dee@example.com', token.d, slots[3].start, 'confirmed', 'evt_d');
    const e = await add('Eve Conflict', 'eve@example.com', token.e, slots[4].start, 'confirmed', 'evt_e');
    await add('Finn Taken', 'finn@example.com', token.f, slots[15].start, 'confirmed', 'evt_f');
    const g = await add('Gus No Mail', 'gus@example.com', token.g, slots[5].start, 'confirmed', null);
    const h = await add('Hana No Calendar', 'hana@example.com', token.h, slots[6].start, 'confirmed', 'evt_h');
    const i = await add('Ivan Expired', 'ivan@example.com', token.i, past, 'confirmed', 'evt_i', slots[18].start);
    assert.ok(a.id && b.id && c.id && d.id && e.id && g.id && h.id && i.id);

    await assume(db, 'anon');
    const request = async (manage: string, start: string) => (await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [manage, start]
    )).rows[0].outcome;
    assert.equal(await request(token.a, slots[10].start), 'requested');
    assert.equal(await request(token.b, slots[11].start), 'requested');
    assert.equal(await request(token.d, slots[14].start), 'requested');
    assert.equal(await request(token.e, slots[15].start), 'requested');
    assert.equal(await request(token.g, slots[16].start), 'requested');
    assert.equal(await request(token.h, slots[17].start), 'requested');
    assert.equal(await request(token.c, slots[13].start), 'cancelled');

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const ownerOnly = await db.query<Decision>(
      'select * from studio_booking_decide_reschedule($1,$2,$3,$4,$5,$6)',
      [a.id, 'accept', slots[10].start, 'Reschedule accepted', 'Hello Ada', true]
    );
    assert.equal(ownerOnly.rows[0].outcome, 'denied');
    assert.equal(ownerOnly.rows[0].mail_queued, false);

    await assume(db, 'anon');
    await assert.rejects(db.query(
      'select * from studio_booking_decide_reschedule($1,$2,$3,$4,$5,$6)',
      [a.id, 'accept', slots[10].start, 'Reschedule accepted', 'Hello Ada', true]
    ), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const decide = async (
      booking: string, decision: string, expected: string, subject = 'Reschedule decision', body = 'Hello', mail = true
    ) => (await db.query<Decision>(
      'select * from studio_booking_decide_reschedule($1,$2,$3,$4,$5,$6)',
      [booking, decision, expected, subject, body, mail]
    )).rows[0];

    const acceptedA = await decide(a.id, 'accept', slots[10].start, 'Your consultation has moved', 'Hello Ada, your consultation has moved.');
    assert.equal(acceptedA.outcome, 'accepted');
    assert.equal(new Date(acceptedA.starts_at ?? '').toISOString(), slots[10].start);
    assert.equal(acceptedA.calendar_event_id, 'evt_a');
    assert.equal(acceptedA.mail_queued, true);
    assert.match(acceptedA.request_id ?? '', /^[0-9a-f-]{36}$/);

    await assume(db, 'service_role');
    const aRow = await db.query<{
      status: string; starts_at: string | Date; requested_starts_at: string | null; reschedule_status: string;
      reschedule_request_id: string; calendar_move_status: string; calendar_event_id: string;
    }>('select status,starts_at,requested_starts_at,reschedule_status,reschedule_request_id,'
      + 'calendar_move_status,calendar_event_id from studio_bookings where id=$1', [a.id]);
    assert.equal(aRow.rows[0].status, 'confirmed');
    assert.equal(new Date(aRow.rows[0].starts_at).toISOString(), slots[10].start);
    assert.equal(aRow.rows[0].requested_starts_at, null);
    assert.equal(aRow.rows[0].reschedule_status, 'accepted');
    assert.equal(aRow.rows[0].calendar_move_status, 'pending');
    assert.equal(aRow.rows[0].calendar_event_id, 'evt_a');

    const aMail = await db.query<{
      source_event: string; subject: string; body: string; status: string; approved_by: string;
    }>('select t.source_event,o.subject,o.body,o.status,o.approved_by '
      + 'from studio_outbox o join studio_tasks t on t.id=o.task_id where t.source_event=$1',
    [`booking-reschedule-accepted:${a.id}:${acceptedA.request_id}`]);
    assert.equal(aMail.rows.length, 1);
    assert.equal(aMail.rows[0].subject, 'Your consultation has moved');
    assert.match(aMail.rows[0].body, /consultation has moved/);
    assert.equal(aMail.rows[0].status, 'queued');
    assert.equal(aMail.rows[0].approved_by, ids.owner);
    assert.equal((await db.query<{ status: string; result: string }>(
      'select status,result from studio_tasks where source_event=$1', [`booking-reschedule:${a.id}`]
    )).rows[0].status, 'done');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const acceptedAgain = await decide(a.id, 'accept', slots[10].start, 'Your consultation has moved', 'Hello Ada');
    assert.equal(acceptedAgain.outcome, 'already_accepted');
    assert.equal(acceptedAgain.mail_queued, false);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_tasks where source_event like $1',
      [`booking-reschedule-accepted:${a.id}:%`]
    )).rows[0].count, 1);
    assert.equal((await decide(a.id, 'decline', slots[10].start)).outcome, 'already_accepted');

    await assume(db, 'service_role');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_booking_record_calendar_move($1,$2,$3) as ok', [a.id, 'updated', 'evt_a']
    )).rows[0].ok, true);
    assert.deepEqual((await db.query<{ calendar_move_status: string; calendar_event_id: string }>(
      'select calendar_move_status,calendar_event_id from studio_bookings where id=$1', [a.id]
    )).rows, [{ calendar_move_status: 'updated', calendar_event_id: 'evt_a' }]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(db.query(
      "select studio_booking_record_calendar_move($1,'updated','evt_a')", [a.id]
    ), /permission denied/);

    const declinedB = await decide(b.id, 'decline', slots[11].start, 'Your booking time could not be changed', 'Hello Ben, we could not move your booking.');
    assert.equal(declinedB.outcome, 'declined');
    assert.equal(new Date(declinedB.starts_at ?? '').toISOString(), slots[1].start);
    assert.equal(declinedB.calendar_event_id, 'evt_b');
    assert.equal(declinedB.mail_queued, true);
    await assume(db, 'service_role');
    const bRow = await db.query<{
      starts_at: string | Date; requested_starts_at: string | null; reschedule_status: string;
      calendar_move_status: string; calendar_event_id: string;
    }>('select starts_at,requested_starts_at,reschedule_status,calendar_move_status,'
      + 'calendar_event_id from studio_bookings where id=$1', [b.id]);
    assert.deepEqual({
      starts_at: new Date(bRow.rows[0].starts_at).toISOString(), requested: bRow.rows[0].requested_starts_at,
      status: bRow.rows[0].reschedule_status, calendar: bRow.rows[0].calendar_move_status,
      event: bRow.rows[0].calendar_event_id
    }, { starts_at: slots[1].start, requested: null, status: 'declined', calendar: 'none', event: 'evt_b' });
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_tasks where source_event=$1',
      [`booking-reschedule-declined:${b.id}:${declinedB.request_id}`]
    )).rows[0].count, 1);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await decide(b.id, 'accept', slots[11].start)).outcome, 'already_declined');

    await assume(db, 'anon');
    const bView = await db.query<{ starts_at: string | Date; reschedule_status: string; requested_starts_at: string | null }>(
      'select starts_at,reschedule_status,requested_starts_at from studio_booking_manage_view($1)', [token.b]
    );
    assert.equal(new Date(bView.rows[0].starts_at).toISOString(), slots[1].start);
    assert.equal(bView.rows[0].reschedule_status, 'declined');
    assert.equal(bView.rows[0].requested_starts_at, null);
    assert.equal(await request(token.b, slots[12].start), 'requested');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const acceptedB = await decide(b.id, 'accept', slots[12].start, 'Your consultation has moved', 'Hello Ben, your consultation has moved.');
    assert.equal(acceptedB.outcome, 'accepted');
    assert.equal(new Date(acceptedB.starts_at ?? '').toISOString(), slots[12].start);
    assert.equal(acceptedB.mail_queued, true);
    await assume(db, 'anon');
    const bMoved = await db.query<{ starts_at: string | Date; reschedule_status: string; requested_starts_at: string | null }>(
      'select starts_at,reschedule_status,requested_starts_at from studio_booking_manage_view($1)', [token.b]
    );
    assert.equal(new Date(bMoved.rows[0].starts_at).toISOString(), slots[12].start);
    assert.equal(bMoved.rows[0].reschedule_status, 'accepted');
    assert.equal(bMoved.rows[0].requested_starts_at, null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await decide(c.id, 'accept', slots[13].start)).outcome, 'cancelled');
    assert.equal((await decide(d.id, 'accept', slots[3].start)).outcome, 'stale');
    assert.equal((await decide(d.id, 'decline', slots[14].start)).outcome, 'declined');
    const conflicting = await decide(e.id, 'accept', slots[15].start);
    assert.equal(conflicting.outcome, 'conflict');
    assert.equal(conflicting.mail_queued, false);

    const noMail = await decide(g.id, 'accept', slots[16].start, '', '', false);
    assert.equal(noMail.outcome, 'accepted');
    assert.equal(noMail.mail_queued, false);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_tasks where source_event like $1',
      [`booking-reschedule-accepted:${g.id}:%`]
    )).rows[0].count, 0);

    const noCalendar = await decide(h.id, 'accept', slots[17].start, 'Your consultation has moved', 'Hello Hana, your consultation has moved.');
    assert.equal(noCalendar.outcome, 'accepted');
    await assume(db, 'service_role');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_booking_record_calendar_move($1,$2,$3) as ok', [h.id, 'not_configured', null]
    )).rows[0].ok, true);
    assert.deepEqual((await db.query<{ calendar_move_status: string; calendar_event_id: string }>(
      'select calendar_move_status,calendar_event_id from studio_bookings where id=$1', [h.id]
    )).rows, [{ calendar_move_status: 'not_configured', calendar_event_id: 'evt_h' }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const expired = await decide(i.id, 'accept', slots[18].start);
    assert.equal(expired.outcome, 'expired');
    assert.equal(expired.mail_queued, false);

    await assume(db, 'anon');
    const movedA = await db.query<{ starts_at: string | Date; reschedule_status: string; requested_starts_at: string | null }>(
      'select starts_at,reschedule_status,requested_starts_at from studio_booking_manage_view($1)', [token.a]
    );
    assert.equal(new Date(movedA.rows[0].starts_at).toISOString(), slots[10].start);
    assert.equal(movedA.rows[0].reschedule_status, 'accepted');
    assert.equal(movedA.rows[0].requested_starts_at, null);
  } finally {
    await db.close();
  }
});

test('owner calendar sync repair claims one or many bookings and records honest outcomes', async () => {
  const db = await install();
  try {
    type Claim = {
      outcome: string; booking_id: string | null; action: string | null;
      starts_at: string | Date | null; booking_status: string | null; attempt: string | null;
    };
    await assume(db, 'service_role');
    const add = async (
      name: string, starts: string, status: 'confirmed' | 'cancelled' | 'pending',
      event: string | null, move: string | null, cleanup: string | null = null, reason: string | null = null
    ) => (await db.query<{ id: string }>(
      `insert into studio_bookings
        (name,email,kind,starts_at,status,calendar_event_id,calendar_move_status,calendar_cleanup_status,calendar_sync_reason)
       values ($1,$2,'consultation',$3,$4,$5,$6,$7,$8) returning id`,
      [name, `${name.split(' ')[0].toLowerCase()}@example.com`, starts, status, event, move, cleanup, reason]
    )).rows[0];

    const singleCreate = await add('Create One', '2027-01-04T10:00:00Z', 'confirmed', null, null);
    const singleUpdated = await add('Update One', '2027-01-05T10:00:00Z', 'confirmed', 'evt_single_updated', 'failed');
    const singleStale = await add('Stale One', '2027-01-06T10:00:00Z', 'confirmed', 'evt_single_stale', 'failed');
    const singleRemove = await add('Remove One', '2027-01-07T10:00:00Z', 'cancelled', 'evt_single_remove', null, 'failed');
    const healthy = await add('Healthy One', '2027-01-08T10:00:00Z', 'confirmed', 'evt_healthy', 'updated');
    const pending = await add('Pending One', '2027-01-11T10:00:00Z', 'pending', null, null);
    const bulkCreate = await add('Bulk Create', '2027-01-12T10:00:00Z', 'confirmed', null, null);
    const bulkUpdate = await add('Bulk Update', '2027-01-13T10:00:00Z', 'confirmed', 'evt_bulk_update', 'failed');
    const bulkRemove = await add('Bulk Remove', '2027-01-14T10:00:00Z', 'cancelled', 'evt_bulk_remove', null, 'not_configured');
    const bulkFail = await add('Bulk Fail', '2027-01-15T10:00:00Z', 'confirmed', 'evt_bulk_fail', 'failed');
    const noConfig = await add('No Config', '2027-01-18T10:00:00Z', 'confirmed', null, 'not_configured');

    const claim = async (booking: string, action: string | null = null) => (await db.query<Claim>(
      'select * from studio_booking_calendar_sync_claim($1,$2)', [booking, action]
    )).rows[0];
    const record = async (booking: string, outcome: string, event: string | null, attempt: string | null, reason: string | null) =>
      (await db.query<{ ok: boolean }>(
        'select studio_booking_record_calendar_move($1,$2,$3,$4,$5) as ok',
        [booking, outcome, event, attempt, reason]
      )).rows[0].ok;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await claim(singleCreate.id)).outcome, 'denied');

    await assume(db, 'authenticated', undefined, 'aal2');
    assert.equal((await claim(singleCreate.id)).outcome, 'denied');

    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_booking_calendar_sync_claim($1,$2)', [singleCreate.id, null]),
      /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const crossing = await db.query<Claim>(
      'select * from studio_booking_calendar_sync_claim($1,$2)',
      ['00000000-0000-4000-8000-000000000099', null]
    );
    assert.equal(crossing.rows[0].outcome, 'missing');
    assert.equal((await claim(pending.id)).outcome, 'not_confirmed');
    assert.equal((await claim(healthy.id)).outcome, 'already_synced');
    assert.equal((await claim(singleRemove.id, 'create')).outcome, 'cancelled');
    assert.equal((await claim(singleCreate.id, 'update')).outcome, 'invalid_action');

    const first = await claim(singleCreate.id);
    assert.equal(first.outcome, 'claimed');
    assert.equal(first.action, 'create');
    assert.equal(first.booking_status, 'confirmed');
    assert.match(first.attempt ?? '', /^[0-9a-f-]{36}$/);
    assert.deepEqual(Object.keys(first).sort(), ['action', 'attempt', 'booking_id', 'booking_status', 'outcome', 'starts_at']);
    assert.equal((await claim(singleCreate.id)).outcome, 'busy');

    await assume(db, 'service_role');
    assert.equal(await record(singleCreate.id, 'created', 'evt_single_created', first.attempt, null), true);
    await assume(db, 'service_role');
    const createdRow = (await db.query<{
      calendar_event_id: string; calendar_move_status: string; calendar_sync_reason: string | null;
      calendar_sync_at: string | Date | null; calendar_sync_attempt: string | null;
    }>('select calendar_event_id,calendar_move_status,calendar_sync_reason,calendar_sync_at,calendar_sync_attempt '
      + 'from studio_bookings where id=$1', [singleCreate.id])).rows[0];
    assert.deepEqual({
      event: createdRow.calendar_event_id, move: createdRow.calendar_move_status,
      reason: createdRow.calendar_sync_reason, dated: createdRow.calendar_sync_at !== null,
      attempt: createdRow.calendar_sync_attempt
    }, { event: 'evt_single_created', move: 'created', reason: null, dated: true, attempt: null });
    assert.equal(await record(singleCreate.id, 'created', 'evt_single_created', first.attempt, null), false);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await claim(singleCreate.id)).outcome, 'already_synced');

    const update = await claim(singleUpdated.id);
    assert.equal(update.action, 'update');
    await assume(db, 'service_role');
    assert.equal(await record(singleUpdated.id, 'updated', 'evt_single_updated', update.attempt, null), true);
    assert.deepEqual((await db.query(
      'select calendar_move_status,calendar_event_id from studio_bookings where id=$1', [singleUpdated.id]
    )).rows, [{ calendar_move_status: 'updated', calendar_event_id: 'evt_single_updated' }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const stale = await claim(singleStale.id);
    assert.equal(stale.action, 'update');
    await assume(db, 'service_role');
    assert.equal(await record(singleStale.id, 'created', 'evt_single_replacement', stale.attempt, null), true);
    assert.deepEqual((await db.query(
      'select calendar_move_status,calendar_event_id from studio_bookings where id=$1', [singleStale.id]
    )).rows, [{ calendar_move_status: 'created', calendar_event_id: 'evt_single_replacement' }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const remove = await claim(singleRemove.id);
    assert.equal(remove.action, 'remove');
    await assume(db, 'service_role');
    assert.equal(await record(singleRemove.id, 'none', null, remove.attempt, null), true);
    assert.deepEqual((await db.query(
      'select status,calendar_cleanup_status,calendar_event_id from studio_bookings where id=$1', [singleRemove.id]
    )).rows, [{ status: 'cancelled', calendar_cleanup_status: 'removed', calendar_event_id: null }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const all = (await db.query<Claim>('select * from studio_booking_calendar_sync_claim_all()')).rows;
    assert.equal(all.length, 5);
    assert.deepEqual(all.map((row) => row.action).sort(), ['create', 'create', 'remove', 'update', 'update']);
    assert.ok(all.every((row) => row.outcome === 'claimed' && row.attempt && row.booking_id));
    assert.deepEqual(Object.keys(all[0]).sort(), ['action', 'attempt', 'booking_id', 'booking_status', 'outcome', 'starts_at']);
    assert.equal((await db.query<Claim>('select * from studio_booking_calendar_sync_claim_all()')).rows[0].outcome, 'none');

    const claims = Object.fromEntries(all.map((row) => [row.booking_id, row]));
    const make = claims[bulkCreate.id];
    const updateBulk = claims[bulkUpdate.id];
    const removeBulk = claims[bulkRemove.id];
    const failBulk = claims[bulkFail.id];
    const configBulk = claims[noConfig.id];
    assert.ok(make?.attempt && updateBulk?.attempt && removeBulk?.attempt && failBulk?.attempt && configBulk?.attempt);

    await assume(db, 'service_role');
    assert.equal(await record(bulkCreate.id, 'created', 'evt_bulk_created', make.attempt, null), true);
    assert.equal(await record(bulkUpdate.id, 'updated', 'evt_bulk_updated', updateBulk.attempt, null), true);
    assert.equal(await record(bulkRemove.id, 'none', null, removeBulk.attempt, null), true);
    assert.equal(await record(bulkFail.id, 'failed', null, failBulk.attempt, 'Google Calendar returned an error.'), true);
    assert.equal(await record(noConfig.id, 'not_configured', null, configBulk.attempt, null), true);

    assert.deepEqual((await db.query<{
      calendar_move_status: string; calendar_event_id: string | null; calendar_sync_reason: string | null;
      calendar_sync_at: string | Date | null;
    }>('select calendar_move_status,calendar_event_id,calendar_sync_reason,calendar_sync_at '
      + 'from studio_bookings where id=$1', [bulkFail.id])).rows.map((row) => ({
      move: row.calendar_move_status, event: row.calendar_event_id, reason: row.calendar_sync_reason,
      dated: row.calendar_sync_at !== null
    })), [{ move: 'failed', event: 'evt_bulk_fail', reason: 'Google Calendar returned an error.', dated: true }]);
    assert.deepEqual((await db.query<{ calendar_move_status: string; calendar_sync_reason: string }>(
      'select calendar_move_status,calendar_sync_reason from studio_bookings where id=$1', [noConfig.id]
    )).rows, [{ calendar_move_status: 'not_configured', calendar_sync_reason: 'Google Calendar is not connected.' }]);
    assert.deepEqual((await db.query<{ calendar_cleanup_status: string; calendar_event_id: string | null }>(
      'select calendar_cleanup_status,calendar_event_id from studio_bookings where id=$1', [bulkRemove.id]
    )).rows, [{ calendar_cleanup_status: 'removed', calendar_event_id: null }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await claim(bulkCreate.id)).outcome, 'already_synced');

    await assume(db, 'service_role');
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_outbox')).rows[0].count, 0);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from studio_tasks where source_event like 'booking-calendar%'"
    )).rows[0].count, 0);
  } finally {
    await db.close();
  }
});

test('calendar export returns only safe fields to MFA members and refuses non-live bookings', async () => {
  const db = await install();
  try {
    type Export = {
      booking_id: string; status: string; service_name: string; starts_at: string | Date;
      ends_at: string | Date; timezone: string; location: string | null; join_details: string | null;
      staff_name: string | null; calendar_event_id: string | null; updated_at: string | Date;
    };
    type ExportRow = Export & Record<string, unknown>;
    await assume(db, 'service_role');
    const insert = async (name: string, status: string, starts: string, event: string | null = null) =>
      (await db.query<{ id: string }>(
        `insert into studio_bookings (name,email,phone,notes,kind,starts_at,status,calendar_event_id)
         values ($1,$2,'07123 456789','Private note','consultation',$3,$4,$5) returning id`,
        [name, `${name.split(' ')[0].toLowerCase()}@example.com`, starts, status, event]
      )).rows[0];
    const confirmed = await insert('Casey Export', 'confirmed', '2026-12-18T14:00:00Z', 'evt_export');
    const pending = await insert('Pending Export', 'pending', '2026-12-19T14:00:00Z');
    const cancelled = await insert('Cancelled Export', 'cancelled', '2026-12-20T14:00:00Z', 'evt_cancelled');

    const read = async (id: string) => (await db.query<ExportRow>(
      'select * from studio_booking_calendar_export($1)', [id]
    )).rows;

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const rows = await read(confirmed.id);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.deepEqual(Object.keys(row).sort(), [
      'booking_id', 'calendar_event_id', 'ends_at', 'join_details', 'location', 'service_name',
      'staff_name', 'starts_at', 'status', 'timezone', 'updated_at'
    ]);
    assert.equal(row.booking_id, confirmed.id);
    assert.equal(row.status, 'confirmed');
    assert.equal(row.service_name, 'Consultation');
    assert.equal(new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime(), 3_600_000);
    assert.equal(row.timezone, 'Europe/London');
    assert.equal(row.location, 'Own. Interior Design');
    assert.equal(row.join_details, null);
    assert.equal(row.staff_name, null);
    assert.equal(row.calendar_event_id, 'evt_export');
    assert.ok(row.updated_at);
    for (const privateField of ['name', 'email', 'phone', 'notes', 'manage_token']) {
      assert.equal(privateField in row, false);
    }

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await read(confirmed.id)).length, 1);

    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.equal((await read(confirmed.id)).length, 0);

    await assume(db, 'authenticated', undefined, 'aal2');
    assert.equal((await read(confirmed.id)).length, 0);

    await assume(db, 'authenticated', ids.owner, 'aal1');
    assert.equal((await read(confirmed.id)).length, 0);

    await assume(db, 'anon');
    await assert.rejects(read(confirmed.id), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await read(pending.id)).length, 0);
    assert.equal((await read(cancelled.id)).length, 0);
    assert.equal((await read('00000000-0000-4000-8000-000000000099')).length, 0);
    assert.equal((await read('00000000-0000-4000-8000-000000000098')).length, 0);

    await assume(db, 'service_role');
    assert.deepEqual((await db.query<{ calendar_event_id: string; status: string }>(
      'select calendar_event_id,status from studio_bookings where id=$1', [confirmed.id]
    )).rows, [{ calendar_event_id: 'evt_export', status: 'confirmed' }]);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_outbox')).rows[0].count, 0);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from studio_tasks where source_event like 'booking-calendar%'"
    )).rows[0].count, 0);
  } finally {
    await db.close();
  }
});

test('API idempotency replays are owner-scoped and rate state matches the limiter', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000010';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Token = { token_id: string; token: string };
    type Idempotency = {
      outcome: string; response_status: number | null;
      response_body: string | null; response_location: string | null;
    };
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const tokenA = (await db.query<Token>(
      "select * from studio_api_token_create('Idempotency A',array['bookings:read'])"
    )).rows[0];
    const tokenB = (await db.query<Token>(
      "select * from studio_api_token_create('Idempotency B',array['bookings:read'])"
    )).rows[0];
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_idempotency_available() as ok'
    )).rows[0].ok, true);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_idempotency_available() as ok'
    )).rows[0].ok, false);

    await assume(db, 'authenticated', secondOwner, 'aal2');
    const tokenC = (await db.query<Token>(
      "select * from studio_api_token_create('Idempotency C',array['bookings:read'])"
    )).rows[0];

    await assume(db, 'service_role');
    const begin = async (owner: string, token: string, key: string, route: string, hash: string) =>
      (await db.query<Idempotency>(
        'select * from studio_api_idempotency_begin($1,$2,$3,$4,$5,$6)',
        [owner, token, key, 'POST', route, hash]
      )).rows[0];
    const finish = async (owner: string, key: string, status: number, body: string, location: string | null) =>
      (await db.query<{ ok: boolean }>(
        'select studio_api_idempotency_finish($1,$2,$3,$4,$5) as ok', [owner, key, status, body, location]
      )).rows[0].ok;
    const route = '/api/v1/bookings';
    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const body = '{"version":"v1","data":{"id":"booking-one"}}';

    assert.equal((await begin(ids.owner, tokenA.token_id, 'retry-1', route, hashA)).outcome, 'new');
    assert.equal(await finish(ids.owner, 'retry-1', 201, body, '/api/v1/bookings/booking-one'), true);
    const replay = await begin(ids.owner, tokenA.token_id, 'retry-1', route, hashA);
    assert.equal(replay.outcome, 'replay');
    assert.equal(replay.response_status, 201);
    assert.equal(replay.response_body, body);
    assert.equal(replay.response_location, '/api/v1/bookings/booking-one');
    assert.equal((await begin(ids.owner, tokenA.token_id, 'retry-1', route, hashB)).outcome, 'conflict');
    assert.equal((await begin(
      ids.owner, tokenA.token_id, 'retry-1', '/api/v1/bookings/other', hashA
    )).outcome, 'conflict');

    // Another key of the same owner replays the original response.
    assert.equal((await begin(ids.owner, tokenB.token_id, 'retry-1', route, hashA)).outcome, 'replay');
    // Another owner with the same key is separate and cannot touch the row.
    assert.equal((await begin(secondOwner, tokenC.token_id, 'retry-1', route, hashA)).outcome, 'new');
    assert.equal(await finish(secondOwner, 'retry-1', 201, body, null), true);
    assert.equal((await begin(secondOwner, tokenC.token_id, 'retry-1', route, hashA)).outcome, 'replay');
    assert.equal((await begin(secondOwner, tokenA.token_id, 'stolen', route, hashA)).outcome, 'invalid');
    assert.equal(await finish(secondOwner, 'retry-1', 200, body, null), false);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_api_idempotency'
    )).rows[0].count, 2);

    assert.equal((await begin(ids.owner, tokenA.token_id, 'cross', route, hashA)).outcome, 'new');
    assert.equal(await finish(secondOwner, 'cross', 200, body, null), false);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_idempotency_clear($1,$2) as ok', [secondOwner, 'cross']
    )).rows[0].ok, false);
    assert.equal((await begin(ids.owner, tokenA.token_id, 'cross', route, hashA)).outcome, 'pending');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_idempotency_clear($1,$2) as ok', [ids.owner, 'cross']
    )).rows[0].ok, true);

    await db.query(
      "update studio_api_idempotency set created_at=now()-interval '2 days', expires_at=now()-interval '1 second' where owner_id=$1 and idem_key='retry-1'",
      [ids.owner]
    );
    assert.equal((await begin(ids.owner, tokenA.token_id, 'retry-1', route, hashA)).outcome, 'new');

    assert.equal((await begin(ids.owner, tokenA.token_id, 'stale', route, hashA)).outcome, 'new');
    await db.query(
      "update studio_api_idempotency set created_at=now()-interval '3 minutes' where owner_id=$1 and idem_key='stale'",
      [ids.owner]
    );
    assert.equal((await begin(ids.owner, tokenA.token_id, 'stale', route, hashA)).outcome, 'new');

    assert.equal((await begin(ids.owner, tokenB.token_id, 'clear-me', route, hashA)).outcome, 'new');
    assert.equal((await begin(ids.owner, tokenB.token_id, 'clear-me', route, hashA)).outcome, 'pending');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_idempotency_clear($1,$2) as ok', [ids.owner, 'clear-me']
    )).rows[0].ok, true);
    assert.equal((await begin(ids.owner, tokenB.token_id, 'clear-me', route, hashA)).outcome, 'new');

    for (const [role, sub, aal] of [
      ['authenticated', ids.owner, 'aal2'], ['anon', undefined, undefined]
    ] as const) {
      await assume(db, role, sub, aal);
      await assert.rejects(() => begin(ids.owner, tokenA.token_id, 'denied', route, hashA), /permission denied/);
      await assert.rejects(() => finish(ids.owner, 'denied', 200, body, null), /permission denied/);
      await assert.rejects(db.query(
        'select studio_api_idempotency_clear($1,$2)', [ids.owner, 'denied']
      ), /permission denied/);
      await assert.rejects(db.query('select * from studio_api_idempotency'), /permission denied/);
      await assert.rejects(db.query(
        'select * from studio_api_rate_state($1,$2)', ['idem-rate', 3]
      ), /permission denied/);
    }
    await assume(db, 'anon');
    await assert.rejects(db.query(
      'select studio_api_idempotency_available()'
    ), /permission denied/);

    await assume(db, 'service_role');
    for (let i = 0; i < 3; i += 1) {
      await db.query(
        "select studio_api_record_request(null,null,'/api/v1/bookings','GET',200,'idem-rate')"
      );
    }
    const blocked = (await db.query<{ allowed: boolean; remaining: number; reset_at: string }>(
      'select * from studio_api_rate_state($1,$2)', ['idem-rate', 3]
    )).rows[0];
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.ok(Date.parse(blocked.reset_at) > Date.now());
    const open = (await db.query<{ allowed: boolean; remaining: number }>(
      'select * from studio_api_rate_state($1,$2)', ['idem-rate', 4]
    )).rows[0];
    assert.equal(open.allowed, true);
    assert.equal(open.remaining, 1);
    assert.deepEqual((await db.query(
      'select * from studio_api_rate_state($1,$2)', ['bad bucket', 3]
    )).rows, []);
  } finally {
    await db.close();
  }
});

test('owner webhooks enqueue safe booking events and refuse non-owners', async () => {
  const db = await install();
  try {
    type Endpoint = { endpoint_id: string; secret: string };
    type EndpointList = { id: string; label: string; url: string; events: string[]; enabled: boolean };
    type Delivery = { id: string; endpoint_id: string; event_name: string; request_body: string; status: string };
    const createEndpoint = async (label: string, url: string, events: string[]) => (await db.query<Endpoint>(
      'select * from studio_webhook_endpoint_create($1,$2,$3::text[])', [label, url, events]
    )).rows[0];
    const list = async () => (await db.query<EndpointList>('select * from studio_webhook_endpoint_list()')).rows;
    const add = async (starts: string, token: string | null = null) => (await db.query<{ id: string }>(
      `insert into studio_bookings (name,email,phone,notes,kind,starts_at,status,manage_token_hash,manage_token_expires_at)
       values ('Webhook Client','webhook@example.com','07700 900000','Private webhook note','consultation',$1,'pending',$2,
       case when $2::text is null then null else now()+interval '30 days' end) returning id`,
      [starts, token ? createHash('sha256').update(token).digest('hex') : null]
    )).rows[0];
    const confirm = async (id: string) => { await db.query("update studio_bookings set status='confirmed' where id=$1", [id]); };
    const closedDays = (await db.query<{ closed_on: string }>(
      'select closed_on::text as closed_on from studio_booking_closures'
    )).rows.map((row) => row.closed_on);
    // The owner closure period can leave fewer than 10 slots in the 14-day
    // public window, so this fixture reads the wider 30-day reschedule window.
    const slots = bookingSlots(new Date(), 30, closedDays);
    assert.ok(slots.length >= 10, 'enough future booking slots');
    const tokenA = 'a'.repeat(64);
    const tokenB = 'b'.repeat(64);
    const tokenC = 'c'.repeat(64);
    const tokenD = 'd'.repeat(64);
    const tokenE = 'e'.repeat(64);

    await assume(db, 'service_role');
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const all = await createEndpoint('All events', 'https://receiver.example/all', [
      'booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
      'booking.reschedule_requested', 'booking.reschedule_declined'
    ]);
    const cancelledOnly = await createEndpoint('Cancelled only', 'https://receiver.example/cancelled', ['booking.cancelled']);
    const paused = await createEndpoint('Paused', 'https://receiver.example/paused', ['booking.confirmed']);
    const rotated = await createEndpoint('Rotated', 'https://receiver.example/rotated', ['booking.confirmed', 'booking.cancelled']);
    assert.match(all.secret, /^[a-f0-9]{64}$/);
    const listed = await list();
    assert.equal(listed.length, 4);
    assert.ok(listed.every((row) => !('secret' in row)));
    assert.equal((await db.query('select * from studio_webhook_attempt_list()')).rows.length, 0);

    for (const [userId, aal] of [
      [ids.staff, 'aal2'], [ids.customer, 'aal2'], [undefined, 'aal2'], [ids.owner, 'aal1']
    ] as const) {
      await assume(db, 'authenticated', userId ?? undefined, aal);
      assert.equal((await list()).length, 0);
      assert.equal((await db.query<Endpoint>(
        "select * from studio_webhook_endpoint_create('No access','https://receiver.example/no',array['booking.confirmed'])"
      )).rows.length, 0);
      assert.equal((await db.query<{ secret: string | null }>(
        'select studio_webhook_endpoint_rotate_secret($1) as secret', [all.endpoint_id]
      )).rows[0].secret, null);
      assert.equal((await db.query<{ ok: boolean }>(
        'select studio_webhook_endpoint_set_enabled($1,false) as ok', [all.endpoint_id]
      )).rows[0].ok, false);
      assert.equal((await db.query<{ ok: boolean }>(
        'select studio_webhook_endpoint_delete($1) as ok', [all.endpoint_id]
      )).rows[0].ok, false);
      assert.equal((await db.query<{ ok: boolean }>(
        "select studio_webhook_endpoint_update($1,'No access','https://receiver.example/no',array['booking.confirmed']) as ok",
        [all.endpoint_id]
      )).rows[0].ok, false);
      assert.equal((await db.query('select * from studio_webhook_attempt_list()')).rows.length, 0);
    }

    await assume(db, 'authenticated', ids.owner, 'aal2');
    for (const table of ['studio_webhook_endpoints', 'studio_webhook_deliveries', 'studio_webhook_attempts']) {
      await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
    }
    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_webhook_endpoint_list()'), /permission denied/);
    await assert.rejects(db.query(
      "select * from studio_webhook_endpoint_create('No access','https://receiver.example/no',array['booking.confirmed'])"
    ), /permission denied/);
    await assert.rejects(db.query('select * from studio_webhook_attempt_list()'), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const rotatedSecret = (await db.query<{ secret: string }>(
      'select studio_webhook_endpoint_rotate_secret($1) as secret', [rotated.endpoint_id]
    )).rows[0].secret;
    assert.match(rotatedSecret, /^[a-f0-9]{64}$/);
    assert.notEqual(rotatedSecret, rotated.secret);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_set_enabled($1,false) as ok', [paused.endpoint_id]
    )).rows[0].ok, true);

    await assume(db, 'service_role');
    const confirmed = await add(slots[0].start);
    await confirm(confirmed.id);
    const clientCancel = await add(slots[1].start, tokenA);
    await confirm(clientCancel.id);
    await assume(db, 'anon');
    const cancelled = await db.query<{ outcome: string }>(
      "select * from studio_booking_cancel_by_token($1,'','',false)", [tokenA]
    );
    assert.equal(cancelled.rows[0].outcome, 'cancelled');

    await assume(db, 'service_role');
    const requested = await add(slots[2].start, tokenB);
    await confirm(requested.id);
    await assume(db, 'anon');
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenB, slots[3].start]
    )).rows[0].outcome, 'requested');

    await assume(db, 'service_role');
    const accepted = await add(slots[4].start, tokenC);
    await confirm(accepted.id);
    await assume(db, 'anon');
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenC, slots[5].start]
    )).rows[0].outcome, 'requested');
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ outcome: string }>(
      'select * from studio_booking_decide_reschedule($1,$2,$3,$4,$5,$6)',
      [accepted.id, 'accept', slots[5].start, '', '', false]
    )).rows[0].outcome, 'accepted');

    await assume(db, 'service_role');
    const declined = await add(slots[6].start, tokenD);
    await confirm(declined.id);
    await assume(db, 'anon');
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenD, slots[7].start]
    )).rows[0].outcome, 'requested');
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ outcome: string }>(
      'select * from studio_booking_decide_reschedule($1,$2,$3,$4,$5,$6)',
      [declined.id, 'decline', slots[7].start, '', '', false]
    )).rows[0].outcome, 'declined');

    // The API reschedule helper supplies a server-side manage token and calls
    // this same function; the API cancel helper updates the booking to cancelled.
    await assume(db, 'service_role');
    const apiDriven = await add(slots[8].start, tokenE);
    await confirm(apiDriven.id);
    assert.equal((await db.query<{ outcome: string }>(
      'select studio_booking_request_reschedule($1,$2) as outcome', [tokenE, slots[9].start]
    )).rows[0].outcome, 'requested');
    await db.query(
      "update studio_bookings set status='cancelled',cancelled_via='studio',requested_starts_at=null,reschedule_status=null where id=$1",
      [apiDriven.id]
    );

    await assume(db, 'service_role');
    const allDeliveries = (await db.query<Delivery>(
      'select * from studio_webhook_deliveries where endpoint_id=$1 order by created_at,id', [all.endpoint_id]
    )).rows;
    const eventNames = new Set(allDeliveries.map((row) => row.event_name));
    for (const name of [
      'booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
      'booking.reschedule_requested', 'booking.reschedule_declined'
    ]) assert.ok(eventNames.has(name), name);
    const cancelledOnlyRows = (await db.query<Delivery>(
      'select * from studio_webhook_deliveries where endpoint_id=$1', [cancelledOnly.endpoint_id]
    )).rows;
    assert.equal(cancelledOnlyRows.length, 2);
    assert.ok(cancelledOnlyRows.every((row) => row.event_name === 'booking.cancelled'));
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_webhook_deliveries where endpoint_id=$1', [paused.endpoint_id]
    )).rows[0].count, 0);
    assert.ok(allDeliveries.every((row) => row.status === 'queued'));

    const confirmedDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.confirmed' && JSON.parse(row.request_body).booking.id === confirmed.id
    );
    assert.ok(confirmedDelivery);
    const payload = JSON.parse(confirmedDelivery.request_body) as {
      version: string; id: string; event: string; occurred_at: string; booking: Record<string, unknown>; reschedule: unknown;
    };
    assert.equal(payload.version, '2026-12-12');
    assert.equal(payload.event, 'booking.confirmed');
    assert.match(payload.id, /^[0-9a-f-]{36}$/);
    assert.match(payload.occurred_at, /Z$/);
    assert.equal(payload.booking.id, confirmed.id);
    assert.equal(payload.booking.service, 'Consultation');
    assert.equal(payload.booking.status, 'confirmed');
    assert.equal(payload.booking.timezone, 'Europe/London');
    assert.equal(payload.booking.location, 'Own. Interior Design');
    assert.equal(payload.booking.join_details, null);
    assert.equal(payload.booking.staff_name, null);
    assert.equal(payload.booking.calendar_event_id, null);
    assert.equal(payload.booking.cancelled_via, null);
    assert.equal(payload.reschedule, null);
    assert.match(String(payload.booking.starts_at), /Z$/);
    assert.match(String(payload.booking.ends_at), /Z$/);
    assert.deepEqual(Object.keys(payload.booking).sort(), [
      'calendar_event_id', 'cancelled_via', 'ends_at', 'id', 'join_details', 'location',
      'service', 'staff_name', 'starts_at', 'status', 'timezone', 'updated_at'
    ]);
    for (const privateValue of ['webhook@example.com', '07700 900000', 'Private webhook note']) {
      assert.equal(confirmedDelivery.request_body.includes(privateValue), false);
    }
    assert.equal('name' in payload.booking, false);
    assert.equal('email' in payload.booking, false);
    assert.equal('phone' in payload.booking, false);
    assert.equal('notes' in payload.booking, false);
    assert.equal('payment' in payload.booking, false);

    const cancelledDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.cancelled' && JSON.parse(row.request_body).booking.id === clientCancel.id
    );
    assert.ok(cancelledDelivery);
    const cancelledPayload = JSON.parse(cancelledDelivery.request_body);
    assert.equal(cancelledPayload.booking.cancelled_via, 'client');

    const requestedDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.reschedule_requested' && JSON.parse(row.request_body).booking.id === requested.id
    );
    assert.ok(requestedDelivery);
    const requestedPayload = JSON.parse(requestedDelivery.request_body);
    assert.equal(requestedPayload.booking.id, requested.id);
    assert.equal(requestedPayload.reschedule.status, 'requested');
    assert.equal(new Date(requestedPayload.reschedule.requested_starts_at).toISOString(), slots[3].start);
    assert.equal(new Date(requestedPayload.reschedule.previous_starts_at).toISOString(), slots[2].start);

    const rescheduledDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.rescheduled' && JSON.parse(row.request_body).booking.id === accepted.id
    );
    assert.ok(rescheduledDelivery);
    const rescheduledPayload = JSON.parse(rescheduledDelivery.request_body);
    assert.equal(rescheduledPayload.reschedule.status, 'accepted');
    assert.equal(new Date(rescheduledPayload.reschedule.previous_starts_at).toISOString(), slots[4].start);
    assert.equal(new Date(rescheduledPayload.reschedule.requested_starts_at).toISOString(), slots[5].start);
    assert.match(String(rescheduledPayload.reschedule.request_id), /^[0-9a-f-]{36}$/);

    const declinedDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.reschedule_declined' && JSON.parse(row.request_body).booking.id === declined.id
    );
    assert.ok(declinedDelivery);
    const declinedPayload = JSON.parse(declinedDelivery.request_body);
    assert.equal(declinedPayload.reschedule.status, 'declined');
    assert.equal(new Date(declinedPayload.reschedule.requested_starts_at).toISOString(), slots[7].start);

    const apiRequestedDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.reschedule_requested' && JSON.parse(row.request_body).booking.id === apiDriven.id
    );
    assert.ok(apiRequestedDelivery);
    const apiRequestedPayload = JSON.parse(apiRequestedDelivery.request_body);
    assert.equal(apiRequestedPayload.reschedule.status, 'requested');
    assert.equal(new Date(apiRequestedPayload.reschedule.previous_starts_at).toISOString(), slots[8].start);
    assert.equal(new Date(apiRequestedPayload.reschedule.requested_starts_at).toISOString(), slots[9].start);
    const apiCancelledDelivery = allDeliveries.find((row) =>
      row.event_name === 'booking.cancelled' && JSON.parse(row.request_body).booking.id === apiDriven.id
    );
    assert.ok(apiCancelledDelivery);
    assert.equal(JSON.parse(apiCancelledDelivery.request_body).booking.cancelled_via, 'studio');

    const timestamp = '1765543200';
    for (const row of [
      requestedDelivery, rescheduledDelivery, declinedDelivery, apiRequestedDelivery, apiCancelledDelivery
    ]) {
      const signature = webhookSignature(all.secret, timestamp, row.request_body);
      assert.equal(webhookSignatureValid(all.secret, timestamp, row.request_body, `sha256=${signature}`), true);
      for (const privateValue of ['webhook@example.com', '07700 900000', 'Private webhook note']) {
        assert.equal(row.request_body.includes(privateValue), false);
      }
    }

    type Claim = { delivery_id: string; event_name: string; request_body: string; attempt: number; attempt_id: string; claim_token: string };
    for (let index = 0; index < 30; index += 1) {
      const claim = (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
      if (!claim) break;
      const outcome = (await db.query<{ outcome: string }>(
        'select studio_webhook_record_attempt($1,$2,$3,true,200,null,false) as outcome',
        [claim.delivery_id, claim.claim_token, claim.attempt_id]
      )).rows[0].outcome;
      assert.equal(outcome, 'delivered');
    }
    const delivered = (await db.query<{ id: string; event_name: string; status: string; attempts: number }>(
      'select id,event_name,status,attempts from studio_webhook_deliveries where endpoint_id=$1', [all.endpoint_id]
    )).rows;
    assert.ok(delivered.length >= 5);
    assert.ok(delivered.every((row) => row.status === 'delivered' && row.attempts === 1));
    const rescheduleRows = delivered.filter((row) => row.event_name.startsWith('booking.reschedule'));
    for (const name of [
      'booking.reschedule_requested', 'booking.rescheduled', 'booking.reschedule_declined'
    ]) assert.ok(rescheduleRows.some((row) => row.event_name === name), name);
    assert.ok(rescheduleRows.every((row) => row.status === 'delivered' && row.attempts === 1));

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_webhook_endpoint_update($1,'All events changed','https://receiver.example/changed',array['booking.confirmed']) as ok",
      [all.endpoint_id]
    )).rows[0].ok, true);
    const changed = (await list()).find((row) => row.id === all.endpoint_id);
    assert.equal(changed?.label, 'All events changed');
    assert.equal(changed?.url, 'https://receiver.example/changed');
    assert.deepEqual(changed?.events, ['booking.confirmed']);
  } finally {
    await db.close();
  }
});

test('webhook claims once, rotates the secret and ends bounded retries in a failure', async () => {
  const db = await install();
  try {
    type Endpoint = { endpoint_id: string; secret: string };
    type Claim = {
      delivery_id: string; endpoint_id: string; endpoint_url: string; secret: string; event_name: string;
      request_body: string; attempt: number; attempt_id: string; claim_token: string;
    };
    const add = async (starts: string) => (await db.query<{ id: string }>(
      `insert into studio_bookings (name,email,phone,notes,kind,starts_at,status)
       values ('Webhook Worker','worker@example.com','07700 900000','Private worker note','consultation',$1,'pending') returning id`,
      [starts]
    )).rows[0];
    const confirm = async (id: string) => { await db.query("update studio_bookings set status='confirmed' where id=$1", [id]); };
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
    const record = async (item: Claim, ok: boolean, code: number | null, error: string | null, retryable: boolean) =>
      (await db.query<{ outcome: string }>(
        'select studio_webhook_record_attempt($1,$2,$3,$4,$5,$6,$7) as outcome',
        [item.delivery_id, item.claim_token, item.attempt_id, ok, code, error, retryable]
      )).rows[0].outcome;
    const slots = bookingSlots(new Date());
    assert.ok(slots.length >= 4, 'enough future booking slots');

    await assume(db, 'service_role');
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const endpoint = (await db.query<Endpoint>(
      "select * from studio_webhook_endpoint_create('Worker','https://receiver.example/worker',array['booking.confirmed'])"
    )).rows[0];
    const oldSecret = endpoint.secret;

    await assume(db, 'service_role');
    const firstBooking = await add(slots[0].start);
    await confirm(firstBooking.id);
    const first = await claim();
    assert.ok(first);
    assert.equal(first.endpoint_id, endpoint.endpoint_id);
    assert.equal(first.event_name, 'booking.confirmed');
    assert.equal(first.attempt, 1);
    assert.equal(first.secret, oldSecret);
    assert.equal(await claim(), null);

    assert.equal(await record(first, false, 503, 'HTTP 503', true), 'retry');
    const queued = (await db.query<{
      status: string; attempts: number; next_attempt_at: string | Date;
    }>('select status,attempts,next_attempt_at from studio_webhook_deliveries where id=$1', [first.delivery_id])).rows[0];
    assert.equal(queued.status, 'queued');
    assert.equal(queued.attempts, 1);
    assert.ok(new Date(queued.next_attempt_at).getTime() > Date.now());
    assert.deepEqual((await db.query<{ attempt: number; status: string; response_code: number }>(
      'select attempt,status,response_code from studio_webhook_attempts where delivery_id=$1 order by attempt', [first.delivery_id]
    )).rows, [{ attempt: 1, status: 'failed', response_code: 503 }]);

    await db.query("update studio_webhook_deliveries set next_attempt_at=now()-interval '1 second' where id=$1", [first.delivery_id]);
    const retry = await claim();
    assert.ok(retry);
    assert.equal(retry.delivery_id, first.delivery_id);
    assert.equal(retry.attempt, 2);
    assert.equal(retry.secret, oldSecret);
    assert.equal(await record(retry, true, 200, null, false), 'delivered');
    assert.equal(await claim(), null);
    assert.deepEqual((await db.query<{ status: string; attempts: number }>(
      'select status,attempts from studio_webhook_deliveries where id=$1', [first.delivery_id]
    )).rows, [{ status: 'delivered', attempts: 2 }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const newSecret = (await db.query<{ secret: string }>(
      'select studio_webhook_endpoint_rotate_secret($1) as secret', [endpoint.endpoint_id]
    )).rows[0].secret;
    assert.notEqual(newSecret, oldSecret);
    await assume(db, 'service_role');
    const rotatedBooking = await add(slots[1].start);
    await confirm(rotatedBooking.id);
    const rotatedClaim = await claim();
    assert.ok(rotatedClaim);
    assert.equal(rotatedClaim.secret, newSecret);
    assert.equal(await record(rotatedClaim, true, 200, null, false), 'delivered');

    const terminalBooking = await add(slots[2].start);
    await confirm(terminalBooking.id);
    let terminal = null as Claim | null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      terminal = await claim();
      assert.ok(terminal);
      assert.equal(terminal.attempt, attempt);
      assert.equal(await record(terminal, false, 503, 'HTTP 503', true), attempt < 4 ? 'retry' : 'failed');
      if (attempt < 4) {
        await db.query("update studio_webhook_deliveries set next_attempt_at=now()-interval '1 second' where id=$1", [terminal.delivery_id]);
      }
    }
    assert.ok(terminal);
    assert.equal(await claim(), null);
    assert.deepEqual((await db.query<{ status: string; attempts: number; next_attempt_at: string | null; last_error: string }>(
      'select status,attempts,next_attempt_at,last_error from studio_webhook_deliveries where id=$1', [terminal.delivery_id]
    )).rows, [{ status: 'failed', attempts: 4, next_attempt_at: null, last_error: 'HTTP 503' }]);
    assert.deepEqual((await db.query<{ attempt: number; status: string }>(
      'select attempt,status from studio_webhook_attempts where delivery_id=$1 order by attempt', [terminal.delivery_id]
    )).rows, [
      { attempt: 1, status: 'failed' }, { attempt: 2, status: 'failed' },
      { attempt: 3, status: 'failed' }, { attempt: 4, status: 'failed' }
    ]);

    const rejectedBooking = await add(slots[3].start);
    await confirm(rejectedBooking.id);
    const rejected = await claim();
    assert.ok(rejected);
    assert.equal(await record(rejected, false, 400, 'HTTP 400', false), 'failed');
    assert.equal(await claim(), null);
  } finally {
    await db.close();
  }
});

test('paused and deleted webhooks stop sends but keep the attempt audit', async () => {
  const db = await install();
  try {
    type Endpoint = { endpoint_id: string; secret: string };
    type Claim = { delivery_id: string; attempt: number; attempt_id: string; claim_token: string };
    const add = async (starts: string) => (await db.query<{ id: string }>(
      `insert into studio_bookings (name,email,kind,starts_at,status)
       values ('Webhook Pause','pause@example.com','consultation',$1,'pending') returning id`, [starts]
    )).rows[0];
    const confirm = async (id: string) => { await db.query("update studio_bookings set status='confirmed' where id=$1", [id]); };
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
    const record = async (item: Claim) => (await db.query<{ outcome: string }>(
      'select studio_webhook_record_attempt($1,$2,$3,true,200,null,false) as outcome',
      [item.delivery_id, item.claim_token, item.attempt_id]
    )).rows[0].outcome;
    const count = async (endpointId: string) => (await db.query<{ count: number }>(
      'select count(*)::int as count from studio_webhook_deliveries where endpoint_id=$1', [endpointId]
    )).rows[0].count;
    const slots = bookingSlots(new Date());

    await assume(db, 'service_role');
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const endpoint = (await db.query<Endpoint>(
      "select * from studio_webhook_endpoint_create('Pause audit','https://receiver.example/audit',array['booking.confirmed'])"
    )).rows[0];

    await assume(db, 'service_role');
    const first = await add(slots[0].start);
    await confirm(first.id);
    const delivered = await claim();
    assert.ok(delivered);
    assert.equal(await record(delivered), 'delivered');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_set_enabled($1,false) as ok', [endpoint.endpoint_id]
    )).rows[0].ok, true);
    await assume(db, 'service_role');
    const pausedBooking = await add(slots[1].start);
    await confirm(pausedBooking.id);
    assert.equal(await count(endpoint.endpoint_id), 1);
    assert.equal(await claim(), null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_set_enabled($1,true) as ok', [endpoint.endpoint_id]
    )).rows[0].ok, true);
    await assume(db, 'service_role');
    const queuedBooking = await add(slots[2].start);
    await confirm(queuedBooking.id);
    assert.equal(await count(endpoint.endpoint_id), 2);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_set_enabled($1,false) as ok', [endpoint.endpoint_id]
    )).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.equal(await claim(), null);
    assert.equal((await db.query<{ status: string }>(
      "select status from studio_webhook_deliveries where endpoint_id=$1 and status='skipped'", [endpoint.endpoint_id]
    )).rows.length, 1);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_set_enabled($1,true) as ok', [endpoint.endpoint_id]
    )).rows[0].ok, true);
    await assume(db, 'service_role');
    const second = await add(slots[3].start);
    await confirm(second.id);
    assert.equal(await count(endpoint.endpoint_id), 3);
    const secondClaim = await claim();
    assert.ok(secondClaim);
    assert.equal(await record(secondClaim), 'delivered');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_delete($1) as ok', [endpoint.endpoint_id]
    )).rows[0].ok, true);
    assert.equal((await db.query('select * from studio_webhook_endpoint_list()')).rows.length, 0);
    const attempts = (await db.query<{ endpoint_id: string; status: string }>(
      'select * from studio_webhook_attempt_list($1,20)', [endpoint.endpoint_id]
    )).rows;
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every((row) => row.status === 'delivered'));

    await assume(db, 'service_role');
    const deletedBooking = await add(slots[4].start);
    await confirm(deletedBooking.id);
    assert.equal(await count(endpoint.endpoint_id), 3);
    assert.equal(await claim(), null);
  } finally {
    await db.close();
  }
});

test('a failed webhook delivery is owner-visible and replays as a fresh protected delivery', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000001';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Endpoint = { endpoint_id: string; secret: string };
    type Claim = {
      delivery_id: string; endpoint_id: string; event_name: string; request_body: string;
      attempt: number; attempt_id: string; claim_token: string;
    };
    type Delivery = {
      delivery_id: string; endpoint_id: string; endpoint_label: string; event_id: string;
      event_name: string; status: string; attempts: number; last_response_code: number | null;
      last_error: string | null; created_at: string; updated_at: string; delivered_at: string | null;
      replay_of: string | null; replayed_at: string | null; replay_id: string | null;
    };
    const add = async (starts: string) => (await db.query<{ id: string }>(
      `insert into studio_bookings (name,email,phone,notes,kind,starts_at,status)
       values ('Webhook Replay','replay@example.com','07700 900000','Private replay note','consultation',$1,'pending') returning id`,
      [starts]
    )).rows[0];
    const confirm = async (id: string) => { await db.query("update studio_bookings set status='confirmed' where id=$1", [id]); };
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
    const record = async (
      item: Claim, ok: boolean, code: number | null, error: string | null, retryable: boolean
    ) => (await db.query<{ outcome: string }>(
      'select studio_webhook_record_attempt($1,$2,$3,$4,$5,$6,$7) as outcome',
      [item.delivery_id, item.claim_token, item.attempt_id, ok, code, error, retryable]
    )).rows[0].outcome;
    const list = async () => (await db.query<Delivery>(
      'select * from studio_webhook_delivery_list(null,20)'
    )).rows;
    const replay = async (id: string) => (await db.query<{ replay: string | null }>(
      'select studio_webhook_delivery_replay($1) as replay', [id]
    )).rows[0].replay;
    const slots = bookingSlots(new Date());

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const endpoint = (await db.query<Endpoint>(
      "select * from studio_webhook_endpoint_create('Replay receiver','https://receiver.example/replay',array['booking.confirmed'])"
    )).rows[0];
    await assume(db, 'service_role');
    const booking = await add(slots[0].start);
    await confirm(booking.id);

    let terminal: Claim | null = null;
    let stableDeliveryId = '';
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      terminal = await claim();
      assert.ok(terminal);
      if (attempt === 1) stableDeliveryId = terminal.delivery_id;
      assert.equal(terminal.delivery_id, stableDeliveryId);
      assert.equal(terminal.attempt, attempt);
      if (attempt === 1) {
        assert.equal((await db.query<{ event_id: string }>(
          'select event_id from studio_webhook_deliveries where id=$1', [terminal.delivery_id]
        )).rows.length, 1);
      }
      assert.equal(
        await record(terminal, false, 503, 'The receiver returned HTTP 503.', true),
        attempt < 4 ? 'retry' : 'failed'
      );
      if (attempt < 4) {
        await db.query("update studio_webhook_deliveries set next_attempt_at=now()-interval '1 second' where id=$1", [terminal.delivery_id]);
      }
    }
    assert.ok(terminal);
    const originalId = terminal.delivery_id;
    const originalBody = terminal.request_body;
    const originalEventId = (await db.query<{ event_id: string }>(
      'select event_id from studio_webhook_deliveries where id=$1', [originalId]
    )).rows[0].event_id;
    assert.equal(await claim(), null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const failedList = await list();
    assert.equal(failedList.length, 1);
    assert.equal(failedList[0].delivery_id, originalId);
    assert.equal(failedList[0].endpoint_label, 'Replay receiver');
    assert.equal(failedList[0].event_id, originalEventId);
    assert.equal(failedList[0].status, 'failed');
    assert.equal(failedList[0].attempts, 4);
    assert.equal(failedList[0].last_response_code, 503);
    assert.equal(failedList[0].last_error, 'The receiver returned HTTP 503.');
    assert.equal(failedList[0].replay_of, null);
    assert.equal(failedList[0].replay_id, null);
    assert.ok(failedList[0].delivered_at === null);

    await assume(db, 'authenticated', secondOwner, 'aal2');
    assert.deepEqual(await list(), []);
    assert.equal(await replay(originalId), null);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual(await list(), []);
    assert.equal(await replay(originalId), null);

    await assume(db, 'anon');
    await assert.rejects(() => db.query('select * from studio_webhook_delivery_list(null,20)'), /permission denied/);
    await assert.rejects(() => db.query('select studio_webhook_delivery_replay($1)', [originalId]), /permission denied/);
    await assert.rejects(() => db.query('select * from studio_api_webhook_delivery_page($1,20,null,null)', [ids.owner]), /permission denied/);
    await assert.rejects(() => db.query('select * from studio_api_webhook_delivery_read($1,$2)', [ids.owner, originalId]), /permission denied/);
    await assert.rejects(() => db.query('select studio_api_webhook_delivery_available()'), /permission denied/);
    await assert.rejects(() => db.query('select * from studio_webhook_deliveries'), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ available: boolean }>(
      'select studio_api_webhook_delivery_available() as available'
    )).rows[0].available, true);
    const replayId = await replay(originalId);
    assert.ok(replayId);
    assert.match(replayId, /^[0-9a-f-]{36}$/);
    assert.notEqual(replayId, originalId);
    assert.equal(await replay(originalId), null);
    const replayedList = await list();
    assert.equal(replayedList.length, 2);
    const original = replayedList.find((row) => row.delivery_id === originalId);
    const replayed = replayedList.find((row) => row.delivery_id === replayId);
    assert.ok(original && replayed);
    assert.equal(original.status, 'failed');
    assert.equal(original.attempts, 4);
    assert.equal(original.replay_id, replayId);
    assert.equal(original.replayed_at, null);
    assert.equal(replayed.event_id, originalEventId);
    assert.equal(replayed.event_name, 'booking.confirmed');
    assert.equal(replayed.status, 'queued');
    assert.equal(replayed.attempts, 0);
    assert.equal(replayed.replay_of, originalId);
    assert.ok(replayed.replayed_at);
    assert.equal(replayed.replay_id, null);

    await assume(db, 'service_role');
    const replayRow = (await db.query<{
      request_body: string; replayed_by: string; attempts: number; status: string;
    }>('select request_body,replayed_by,attempts,status from studio_webhook_deliveries where id=$1', [replayId]
    )).rows[0];
    assert.equal(replayRow.request_body, originalBody);
    assert.equal(replayRow.replayed_by, ids.owner);
    assert.equal(replayRow.attempts, 0);
    assert.equal(replayRow.status, 'queued');
    const originalAttempts = (await db.query<{ attempt: number; status: string }>(
      'select attempt,status from studio_webhook_attempts where delivery_id=$1 order by attempt', [originalId]
    )).rows;
    assert.deepEqual(originalAttempts, [
      { attempt: 1, status: 'failed' }, { attempt: 2, status: 'failed' },
      { attempt: 3, status: 'failed' }, { attempt: 4, status: 'failed' }
    ]);

    const replayClaim = await claim();
    assert.ok(replayClaim);
    assert.equal(replayClaim.delivery_id, replayId);
    assert.equal(replayClaim.attempt, 1);
    assert.equal(replayClaim.event_name, 'booking.confirmed');
    assert.equal(replayClaim.request_body, originalBody);
    assert.equal(await record(replayClaim, true, 200, null, false), 'delivered');
    assert.equal(await record(replayClaim, true, 200, null, false), 'stale');
    assert.equal(await claim(), null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const finalList = await list();
    const finalOriginal = finalList.find((row) => row.delivery_id === originalId);
    const finalReplay = finalList.find((row) => row.delivery_id === replayId);
    assert.ok(finalOriginal && finalReplay);
    assert.equal(finalOriginal.status, 'failed');
    assert.equal(finalOriginal.attempts, 4);
    assert.equal(finalOriginal.last_response_code, 503);
    assert.equal(finalOriginal.last_error, 'The receiver returned HTTP 503.');
    assert.equal(finalReplay.status, 'delivered');
    assert.equal(finalReplay.attempts, 1);
    assert.equal(finalReplay.last_response_code, 200);
    assert.equal(finalReplay.last_error, null);
    assert.equal(await replay(replayId), null);

    await assume(db, 'service_role');
    assert.deepEqual((await db.query<{ attempt: number; status: string }>(
      'select attempt,status from studio_webhook_attempts where delivery_id=$1 order by attempt', [replayId]
    )).rows, [{ attempt: 1, status: 'delivered' }]);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_webhook_attempts where delivery_id=$1', [originalId]
    )).rows[0].count, 4);

    const apiPage = (await db.query<Delivery & { endpoint_url?: string; secret?: string; request_body?: string }>(
      'select * from studio_api_webhook_delivery_page($1,20,null,null)', [ids.owner]
    )).rows;
    assert.equal(apiPage.length, 2);
    for (const row of apiPage) {
      assert.equal('endpoint_url' in row, false);
      assert.equal('secret' in row, false);
      assert.equal('request_body' in row, false);
      assert.equal('created_by' in row, false);
      assert.deepEqual(Object.keys(row).sort(), [
        'attempts', 'created_at', 'delivered_at', 'delivery_id', 'endpoint_id', 'endpoint_label',
        'event_id', 'event_name', 'last_error', 'last_response_code', 'replay_id', 'replay_of',
        'replayed_at', 'status', 'updated_at'
      ]);
    }
    const apiRead = (await db.query<Delivery>(
      'select * from studio_api_webhook_delivery_read($1,$2)', [ids.owner, replayId]
    )).rows;
    assert.equal(apiRead.length, 1);
    assert.equal(apiRead[0].delivery_id, replayId);
    assert.equal(apiRead[0].status, 'delivered');
    assert.deepEqual((await db.query(
      'select * from studio_api_webhook_delivery_page($1,20,null,null)', [secondOwner]
    )).rows, []);
    assert.deepEqual((await db.query(
      'select * from studio_api_webhook_delivery_read($1,$2)', [secondOwner, replayId]
    )).rows, []);
    assert.deepEqual((await db.query(
      'select * from studio_api_webhook_delivery_page($1,20,null,null)', [ids.staff]
    )).rows, []);
    assert.deepEqual((await db.query(
      'select * from studio_api_webhook_delivery_page($1,0,null,null)', [ids.owner]
    )).rows, []);
    assert.deepEqual((await db.query(
      'select * from studio_api_webhook_delivery_page($1,20,null,$2)', [ids.owner, 'parked']
    )).rows, []);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_webhook_deliveries where endpoint_id=$1', [endpoint.endpoint_id]
    )).rows[0].count, 2);
  } finally {
    await db.close();
  }
});

test('company documents stay hidden until the owner approves each revision', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const created = await db.query<{ doc: string }>(
      "select studio_create_document($1,$2,$3,$4,null) as doc",
      ['Refund policy', 'policy', 'Refunds within 14 days of delivery.', 'Agreed by the owner on 1 December.']
    );
    const doc = created.rows[0].doc;
    assert.match(doc, /^[0-9a-f-]{36}$/);
    assert.equal((await db.query("select * from studio_search_documents('')")).rows.length, 0);

    const selfApproval = await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'approve','Not allowed') as ok", [doc]
    );
    assert.equal(selfApproval.rows[0].ok, false);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const approved = await db.query<{ ok: boolean }>(
      "select studio_review_document($1,1,'approve','Checked') as ok", [doc]
    );
    assert.equal(approved.rows[0].ok, true);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 14 days of delivery.');

    const revised = await db.query<{ rev: number }>(
      "select studio_revise_document($1,$2,$3) as rev", [doc, 'Refunds within 30 days.', 'Owner extended the window.']
    );
    assert.equal(revised.rows[0].rev, 2);
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 14 days of delivery.');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_document($1,2,'approve','Checked') as ok", [doc]
    )).rows[0].ok, true);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ body: string }>("select body from studio_search_documents('refund')")).rows[0].body,
      'Refunds within 30 days.');
  } finally {
    await db.close();
  }
});

test('email templates need owner approval and send only the approved revision', async () => {
  const db = await install();
  try {
    await db.query("insert into studio_tasks(title,detail,lane,agent,status) values ('Reply to Alex','Brief','Home','pam','review')");
    const { rows: [{ id: task }] } = await db.query<{ id: string }>('select id from studio_tasks');
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const { rows: [{ tpl }] } = await db.query<{ tpl: string }>(
      'select studio_create_email_template($1,$2,$3,$4,$5) as tpl',
      ['Enquiry reply', 'enquiry_reply', 'Your enquiry with {{studio_name}}',
        'Hello {{client_name}}, thank you for your enquiry. We will reply by {{reply_by}}.', 'First reply.']
    );
    assert.match(tpl, /^[0-9a-f-]{36}$/);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_email_template($1,1,'approve',null) as ok", [tpl])).rows[0].ok, false);

    const values = { client_name: 'Alex', reply_by: 'Friday', studio_name: 'Own.' };
    const queue = (input: object, template = tpl, recipient = 'alex@example.com', taskId = task) =>
      db.query<{ id: string | null }>('select studio_queue_template_mail($1,$2,$3,$4) as id',
        [taskId, template, recipient, input]);
    assert.equal((await queue(values)).rows[0].id, null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await queue(values)).rows[0].id, null);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_email_template($1,1,'approve','Checked') as ok", [tpl])).rows[0].ok, true);
    assert.equal((await queue({ client_name: 'Alex' })).rows[0].id, null);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await queue(values)).rows[0].id, null);
    assert.equal((await db.query<{ rev: number }>(
      'select studio_revise_email_template($1,$2,$3,$4) as rev',
      [tpl, 'Your enquiry with {{studio_name}}', 'Hello {{client_name}}, we will reply by {{reply_by}}.', 'Shorter reply.']
    )).rows[0].rev, 2);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.match((await queue(values)).rows[0].id ?? '', /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query(
      'select subject, body, template_version from studio_outbox')).rows,
      [{ subject: 'Your enquiry with Own.', body: 'Hello Alex, thank you for your enquiry. We will reply by Friday.', template_version: 1 }]);

    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_email_template($1,2,'approve','Checked') as ok", [tpl])).rows[0].ok, true);
    await assume(db, 'service_role');
    await db.query("insert into studio_tasks(title,detail,lane,agent,status) values ('Second reply','Brief','Home','pam','review')");
    const { rows: [{ id: next }] } = await db.query<{ id: string }>(
      "select id from studio_tasks where title = 'Second reply'");
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.match((await queue({ client_name: 'Sam', reply_by: 'Monday', studio_name: 'Own.' },
      tpl, 'sam@example.com', next)).rows[0].id ?? '', /^[0-9a-f-]{36}$/);
    assert.equal((await db.query<{ body: string }>(
      "select body from studio_outbox where recipient = 'sam@example.com'")).rows[0].body,
      'Hello Sam, we will reply by Monday.');
  } finally {
    await db.close();
  }
});

test('growth records stay owner-only and keep the lesson from a lost lead', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select * from studio_opportunities')).rows, []);
    assert.deepEqual((await db.query('select * from studio_campaigns')).rows, []);
    const staffAttempt = await db.query<{ id: string | null }>(
      'select studio_create_opportunity($1,$2,$3,$4,$5,$6,$7,$8) as id',
      ['Shop refit', 'referral', 'new', 4_200_000, 'Sam Sample', 'Send proposal', '2026-12-20', 'Referred by Alex']
    );
    assert.deepEqual(staffAttempt.rows, [{ id: null }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const { rows: [{ id }] } = await db.query<{ id: string }>(
      'select studio_create_opportunity($1,$2,$3,$4,$5,$6,$7,$8) as id',
      ['Shop refit', 'referral', 'new', 4_200_000, 'Sam Sample', 'Send proposal', '2026-12-20', 'Referred by Alex']
    );
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_update_opportunity($1,'lost',$2,$3,$4,$5,$6) as ok",
      [id, 4_200_000, 'Send proposal', '2026-12-20', '2026-12-18', 'The quote arrived late.']
    )).rows[0].ok, true);
    assert.deepEqual((await db.query('select stage, value_pence, lesson from studio_opportunities')).rows,
      [{ stage: 'lost', value_pence: 4_200_000, lesson: 'The quote arrived late.' }]);

    const { rows: [{ id: campaign }] } = await db.query<{ id: string }>(
      'select studio_create_campaign($1,$2,$3,$4,$5,$6,$7,$8) as id',
      ['Winter refresh', 'Book three consultations', 'instagram', 'live', '2026-12-01', '2026-12-20', 60_000, 'Three posts.']
    );
    assert.match(campaign, /^[0-9a-f-]{36}$/);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_update_campaign($1,'done',null) as ok", [campaign])).rows[0].ok, true);

    await assume(db, 'service_role');
    await db.query("insert into studio_tasks(title,detail,lane,agent,status) values ('Plan a campaign','Brief','Studio','angela','review')");
    assert.deepEqual((await db.query("select agent from studio_tasks where agent = 'angela'")).rows, [{ agent: 'angela' }]);
  } finally {
    await db.close();
  }
});

test('customer messages, quotes and owner-only planning records stay fenced', async () => {
  const db = await install();
  try {
    const enquiry = '90000000-0000-4000-8000-000000000010';
    await assume(db, 'authenticated', ids.staff, 'aal2');
    for (const table of ['studio_social_posts', 'studio_growth_reviews', 'studio_enquiry_lead_skips']) {
      assert.deepEqual((await db.query(`select * from ${table}`)).rows, [], `${table} hides staff`);
    }
    assert.deepEqual((await db.query<{ id: string | null }>(
      "select studio_create_social_post('instagram','A reel','2026-12-12',null) as id")).rows, [{ id: null }]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_save_growth_review('2026-12-01','Reply faster') as ok")).rows, [{ ok: false }]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_record_enquiry_quote($1,2400000,'2026-12-05') as ok", [enquiry])).rows, [{ ok: false }]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      'select studio_skip_enquiry_lead($1) as ok', [enquiry])).rows, [{ ok: false }]);
    await assert.rejects(db.query(
      "insert into studio_social_posts(channel,idea,planned_on) values ('instagram','A reel','2026-12-12')"
    ), /permission denied|row-level security/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const question = (await db.query<{ id: string }>(
      "select studio_create_question('Do you work in Derby?','Sam','sam@example.com','website','services') as id"
    )).rows[0].id;
    assert.match(question, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query<{ state: string }>(
      "select studio_answer_question_reply($1,'Yes, we do.','Do you work in Derby?','Your Derby question',true) as state",
      [question]
    )).rows, [{ state: 'queued' }]);
    assert.deepEqual((await db.query(
      'select q.reply_status, o.recipient, o.subject from studio_questions q join studio_outbox o on o.question_id = q.id'
    )).rows, [{ reply_status: 'queued', recipient: 'sam@example.com', subject: 'Your Derby question' }]);
    assert.deepEqual((await db.query<{ state: string | null }>(
      "select studio_answer_question_reply($1,'Again','Again','Again',true) as state", [question]
    )).rows, [{ state: null }]);

    const followup = (await db.query<{ id: string }>(
      "select studio_create_followup('Sam Sample','sam@example.com','referral','Ask for a review','2026-12-12') as id"
    )).rows[0].id;
    assert.match(followup, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query<{ queued: boolean }>(
      'select studio_queue_followup_message($1,$2,$3,$4) as queued',
      [followup, 'sam@example.com', 'A quick note', 'Thank you for the kind words.']
    )).rows, [{ queued: true }]);
    assert.deepEqual((await db.query<{ queued: boolean }>(
      'select studio_queue_followup_message($1,$2,$3,$4) as queued',
      [followup, 'sam@example.com', 'A quick note', 'Thank you again.']
    )).rows, [{ queued: false }]);
    assert.deepEqual((await db.query('select message_status from studio_followups where id=$1', [followup])).rows,
      [{ message_status: 'queued' }]);

    await assume(db, 'service_role');
    await db.exec("update studio_outbox set status='sent', sent_at=now()");
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query(
      'select reply_status, reply_sent_at is not null as dated from studio_questions'
    )).rows, [{ reply_status: 'sent', dated: true }]);
    assert.deepEqual((await db.query('select message_status, message_sent_at is not null as dated from studio_followups')).rows,
      [{ message_status: 'sent', dated: true }]);

    const campaign = (await db.query<{ id: string }>(
      'select studio_create_campaign($1,$2,$3,$4,$5,$6,$7,$8) as id',
      ['December social', 'Three posts', 'instagram', 'live', '2026-12-01', '2026-12-20', 0, null]
    )).rows[0].id;
    const social = (await db.query<{ id: string }>(
      'select studio_create_social_post($1,$2,$3,$4) as id',
      ['instagram', 'Show the garden room.', '2026-12-12', campaign]
    )).rows[0].id;
    assert.match(social, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_update_social_post($1,'posted','Two replies.') as ok", [social]
    )).rows, [{ ok: true }]);
    assert.deepEqual((await db.query('select status,result_note from studio_social_posts')).rows,
      [{ status: 'posted', result_note: 'Two replies.' }]);

    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_save_growth_review('2026-12-01','Answer every enquiry within a day.') as ok"
    )).rows, [{ ok: true }]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_save_growth_review('2026-12-01','Send three proposals.') as ok"
    )).rows, [{ ok: true }]);
    assert.deepEqual((await db.query('select focus from studio_growth_reviews')).rows,
      [{ focus: 'Send three proposals.' }]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_save_growth_review('2026-12-02','Not a month') as ok"
    )).rows, [{ ok: false }]);

    await db.query('insert into studio_enquiries(enquiry_id) values ($1)', [enquiry]);
    await assume(db, 'service_role');
    const lead = (await db.query<{ id: string }>(
      "insert into studio_opportunities(name,channel,stage,source_enquiry_id) values ('Garden room','website','new',$1) returning id",
      [enquiry]
    )).rows[0].id;
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ ok: boolean }>('select studio_set_lead_campaign($1,$2) as ok', [lead, campaign])).rows,
      [{ ok: true }]);
    assert.deepEqual((await db.query('select campaign_id from studio_opportunities where id=$1', [lead])).rows,
      [{ campaign_id: campaign }]);
    assert.deepEqual((await db.query<{ ok: boolean }>('select studio_skip_enquiry_lead($1) as ok', [enquiry])).rows,
      [{ ok: true }]);
    assert.deepEqual((await db.query('select id from studio_opportunities')).rows, []);
    assert.deepEqual((await db.query('select enquiry_id from studio_enquiry_lead_skips')).rows, [{ enquiry_id: enquiry }]);
    assert.deepEqual((await db.query<{ ok: boolean }>('select studio_skip_enquiry_lead($1) as ok', [enquiry])).rows,
      [{ ok: true }]);

    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_record_enquiry_quote($1,4200000,'2026-12-05') as ok", [enquiry]
    )).rows, [{ ok: true }]);
    assert.deepEqual((await db.query('select status,quote_pence,quote_sent_on::text as quote_sent_on from studio_enquiries')).rows,
      [{ status: 'quoted', quote_pence: 4200000, quote_sent_on: '2026-12-05' }]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_record_enquiry_quote($1,4200000,'2026-12-05') as ok", [enquiry]
    )).rows, [{ ok: true }]);
    await db.query("update studio_enquiries set status='won' where enquiry_id=$1", [enquiry]);
    assert.deepEqual((await db.query<{ ok: boolean }>(
      "select studio_record_enquiry_quote($1,999,'2026-12-06') as ok", [enquiry]
    )).rows, [{ ok: false }]);
    assert.deepEqual((await db.query('select status,quote_pence from studio_enquiries')).rows,
      [{ status: 'won', quote_pence: 4200000 }]);

    await assume(db, 'service_role');
    await db.exec("insert into studio_notifications(event_key,kind) values ('enquiry:x','new_enquiry'),('brief:2026-12-07','weekly_brief')");
    assert.deepEqual((await db.query('select kind from studio_notifications order by kind')).rows,
      [{ kind: 'new_enquiry' }, { kind: 'weekly_brief' }]);
    await assert.rejects(db.exec("insert into studio_notifications(event_key,kind) values ('x','unknown')"), /check constraint/);

    await assume(db, 'authenticated', ids.customer, 'aal2');
    for (const table of ['studio_social_posts', 'studio_growth_reviews', 'studio_enquiry_lead_skips', 'studio_questions', 'studio_followups']) {
      assert.deepEqual((await db.query(`select * from ${table}`)).rows, [], `${table} hides customers`);
    }
    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_social_posts'), /permission denied/);
    await assert.rejects(db.query('select studio_save_growth_review($1,$2)', ['2026-12-01', 'Focus']), /permission denied/);
  } finally {
    await db.close();
  }
});

test('customer follow-ups stay owner-only and move through contact, snooze and close', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select * from studio_followups')).rows, []);
    assert.deepEqual((await db.query(
      "select studio_create_followup('Alex Sample','alex@example.com','reply','Asked about fees','2026-12-09') as id"
    )).rows, [{ id: null }]);
    await assert.rejects(db.query(
      "insert into studio_followups(customer_name,reason,detail,due_on) values ('Alex','reply','Asked','2026-12-09')"
    ), /permission denied|row-level security/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const create = async (name: string, reason: string, due: string) => (await db.query<{ id: string }>(
      'select studio_create_followup($1,$2,$3,$4,$5) as id',
      [name, `${name.split(' ')[0].toLowerCase()}@example.com`, reason, 'A short note about the work.', due]
    )).rows[0].id;
    const first = await create('Alex Sample', 'reply', '2026-12-09');
    assert.match(first, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query('select customer_name,status,due_on::text from studio_followups')).rows,
      [{ customer_name: 'Alex Sample', status: 'open', due_on: '2026-12-09' }]);

    assert.equal((await db.query<{ ok: boolean }>('select studio_contact_followup($1) as ok', [first])).rows[0].ok, true);
    assert.deepEqual((await db.query('select status,last_contact_on is not null as dated from studio_followups')).rows,
      [{ status: 'contacted', dated: true }]);
    assert.equal((await db.query<{ ok: boolean }>('select studio_contact_followup($1) as ok', [first])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select studio_snooze_followup($1,$2) as ok', [first, 7])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select studio_close_followup($1) as ok', [first])).rows[0].ok, true);
    assert.deepEqual((await db.query('select status,closed_on is not null as dated from studio_followups')).rows,
      [{ status: 'closed', dated: true }]);

    const second = await create('Sam Sample', 'check_in', '2026-12-10');
    assert.equal((await db.query<{ ok: boolean }>('select studio_snooze_followup($1,$2) as ok', [second, 0])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select studio_snooze_followup($1,$2) as ok', [second, 7])).rows[0].ok, true);
    assert.deepEqual((await db.query('select status,snoozed_until > due_on as later from studio_followups where id=$1', [second])).rows,
      [{ status: 'snoozed', later: true }]);
    assert.equal((await db.query<{ ok: boolean }>('select studio_contact_followup($1) as ok', [second])).rows[0].ok, true);

    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select id from studio_followups')).rows, []);
    await assume(db, 'anon');
    await assert.rejects(db.query('select id from studio_followups'), /permission denied/);
    await assert.rejects(db.query('select studio_contact_followup($1)', [second]), /permission denied/);
  } finally {
    await db.close();
  }
});

test('automatic follow-ups keep one record per source and leave manual entries alone', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const project = '70000000-0000-4000-8000-000000000001';
    const insert = `insert into studio_followups(customer_name,reason,detail,due_on,source,source_id)
      values ('Grace Sample','check_in','The snug was finished.','2026-12-11','project',$1)`;
    await db.query(insert, [project]);
    await assert.rejects(db.query(insert, [project]), /duplicate key/);
    await db.query("insert into studio_followups(customer_name,reason,detail,due_on) values ('Manual one','reply','Note','2026-12-11')");
    await db.query("insert into studio_followups(customer_name,reason,detail,due_on) values ('Manual two','reply','Note','2026-12-11')");
    assert.deepEqual((await db.query('select source,source_id is null as manual from studio_followups order by source, customer_name')).rows, [
      { source: 'manual', manual: true },
      { source: 'manual', manual: true },
      { source: 'project', manual: false }
    ]);
  } finally {
    await db.close();
  }
});

test('enquiry status changes record when the pipeline moved', async () => {
  const db = await install();
  try {
    const enquiry = '90000000-0000-4000-8000-000000000001';
    await db.query("insert into studio_enquiries(enquiry_id,status) values ($1,'new')", [enquiry]);
    const read = async () => (await db.query<{ at: string }>(
      'select status_changed_at::text as at from studio_enquiries where enquiry_id=$1', [enquiry])).rows[0].at;
    const created = await read();
    await db.query("update studio_enquiries set status='brief_sent' where enquiry_id=$1", [enquiry]);
    const moved = await read();
    assert.ok(new Date(moved) >= new Date(created));
    await db.query("update studio_enquiries set owner_note='Called once.' where enquiry_id=$1", [enquiry]);
    assert.equal(await read(), moved);
  } finally {
    await db.close();
  }
});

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
    assert.deepEqual((await db.query('select agent,status,result from studio_tasks')).rows,
      [{ agent: 'oscar', status: 'queued', result: null }]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await modify('assign', { agent: 'pam' }), false);
    // Return the task to review so the close and reopen rules are checked.
    await assume(db, 'service_role');
    await db.query("update studio_tasks set status = 'review' where id = $1", [id]);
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

test('mailbox intake assigns the receiving agent and copies the inbox to a reply', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const enquiry = { title: 'Test enquiry', detail: 'A customer message', lane: 'eDesign',
      agent: 'pam', mailbox_id: 'enquiries', source_ref: 'Email enquiry', source_event: 'resend:mailbox-enquiry' };
    const teamMessage = { title: 'Test team message', detail: 'A team message', lane: 'Studio',
      agent: 'michael', mailbox_id: 'team', source_ref: 'Team inbox', source_event: 'resend:mailbox-team' };
    assert.deepEqual((await db.query('select studio_finish_intake($1,$2) as saved', [enquiry, []])).rows, [{ saved: true }]);
    assert.deepEqual((await db.query('select studio_finish_intake($1,$2) as saved', [teamMessage, []])).rows, [{ saved: true }]);
    assert.deepEqual((await db.query<{ agent: string; lane: string; mailbox_id: string; source_ref: string }>(
      'select agent, lane, mailbox_id, source_ref from studio_tasks where source_event=$1', [enquiry.source_event]
    )).rows, [{ agent: 'pam', lane: 'eDesign', mailbox_id: 'enquiries', source_ref: 'Email enquiry' }]);
    assert.deepEqual((await db.query<{ agent: string; lane: string; mailbox_id: string; source_ref: string }>(
      'select agent, lane, mailbox_id, source_ref from studio_tasks where source_event=$1', [teamMessage.source_event]
    )).rows, [{ agent: 'michael', lane: 'Studio', mailbox_id: 'team', source_ref: 'Team inbox' }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const { rows: [task] } = await db.query<{ id: string }>('select id from studio_tasks where source_event=$1', [enquiry.source_event]);
    await db.query("insert into studio_outbox(task_id,recipient,subject,body) values ($1,'customer@example.com','Re: Test enquiry','Hello')", [task.id]);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query<{ mailbox_id: string }>('select mailbox_id from studio_outbox')).rows,
      [{ mailbox_id: 'enquiries' }]);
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

test('a member reviews and ends only their own Auth sessions, never the current window', async () => {
  const db = await install();
  try {
    const current = '40000000-0000-4000-8000-000000000001';
    const other = '40000000-0000-4000-8000-000000000002';
    const staffSession = '40000000-0000-4000-8000-000000000003';
    await db.query(`insert into auth.sessions(id,user_id,created_at,updated_at,refreshed_at,aal,user_agent,ip) values
      ($1,$4,'2026-12-15T09:00:00Z','2026-12-15T10:00:00Z','2026-12-15T10:00:00Z','aal2','Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36','203.0.113.5'),
      ($2,$4,'2026-12-14T08:00:00Z','2026-12-14T08:00:00Z','2026-12-14T08:00:00Z','aal2','Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1','198.51.100.9'),
      ($3,$5,'2026-12-15T11:00:00Z','2026-12-15T11:00:00Z',null,'aal2','Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36','192.0.2.4')`,
      [current, other, staffSession, ids.owner, ids.staff]);

    await assume(db, 'authenticated', ids.owner, 'aal1', current);
    await assert.rejects(db.query('select * from studio_auth_session_list()'), /not authorized/);
    await assert.rejects(db.query('select studio_auth_session_revoke($1)', [other]), /not authorized/);

    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    await db.query("select studio_auth_session_touch($1,$2,$3,$4,$5)", [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
      '203.0.113.5', 'London', 'England', 'GB'
    ]);
    const listed = await db.query<{ session_id: string; city: string | null; country: string | null; is_current: boolean }>(
      'select session_id, city, country, is_current from studio_auth_session_list() order by session_id'
    );
    assert.deepEqual(listed.rows, [
      { session_id: current, city: 'London', country: 'GB', is_current: true },
      { session_id: other, city: null, country: null, is_current: false }
    ]);
    assert.equal((await db.query<{ active: boolean }>('select studio_auth_session_active() as active')).rows[0].active, true);
    assert.equal((await db.query<{ outcome: string }>('select studio_auth_session_revoke($1) as outcome', [current])).rows[0].outcome, 'current');

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    assert.equal((await db.query<{ outcome: string }>('select studio_auth_session_revoke($1) as outcome', [other])).rows[0].outcome, 'missing');
    assert.deepEqual((await db.query('select session_id from studio_auth_session_list()')).rows, [{ session_id: staffSession }]);

    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    assert.equal((await db.query<{ outcome: string }>('select studio_auth_session_revoke($1) as outcome', [other])).rows[0].outcome, 'revoked');
    assert.deepEqual((await db.query('select session_id from studio_auth_session_list()')).rows, [{ session_id: current }]);
    await assume(db, 'service_role');
    const { rows: [remaining] } = await db.query<{ owner_sessions: number }>('select count(*)::int as owner_sessions from auth.sessions where user_id=$1', [ids.owner]);
    assert.equal(remaining.owner_sessions, 1);

    await assume(db, 'authenticated', ids.owner, 'aal2', other);
    assert.equal((await db.query<{ active: boolean }>('select studio_auth_session_active() as active')).rows[0].active, false);
    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    assert.equal((await db.query<{ active: boolean }>('select studio_auth_session_active() as active')).rows[0].active, true);
  } finally {
    await db.close();
  }
});

test('a failed owner email can be retried once and never after it is sent', async () => {
  const db = await install();
  try {
    const { rows: [task] } = await db.query<{ id: string }>(`insert into studio_tasks(title, detail, lane, agent, status)
      values ('Quote check','Send the quote','Home','pam','review') returning id`);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select * from studio_retryable_mail()')).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    await db.query("insert into studio_outbox(task_id,recipient,subject,body) values ($1,'retry@example.com','Retry','Approved words')", [task.id]);
    const { rows: [queued] } = await db.query<{ id: string }>(
      "select id from studio_outbox where recipient = 'retry@example.com'"
    );
    assert.deepEqual((await db.query('select * from studio_retryable_mail()')).rows, []);
    assert.deepEqual((await db.query('select * from studio_retry_mail($1)', [queued.id])).rows, []);

    await assume(db, 'service_role');
    await db.exec("update studio_outbox set status='attention', failure_reason='Resend refused the email: domain not verified'");

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select * from studio_retryable_mail()')).rows, []);
    assert.deepEqual((await db.query('select * from studio_retry_mail($1)', [queued.id])).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query('select recipient, failure_reason from studio_retryable_mail()')).rows, [{
      recipient: 'retry@example.com', failure_reason: 'Resend refused the email: domain not verified'
    }]);
    const retried = await db.query<{ status: string; attempts: number; failure_reason: string | null; claim_token: string }>(
      'select status, attempts, failure_reason, claim_token from studio_retry_mail($1)', [queued.id]
    );
    assert.equal(retried.rows.length, 1);
    assert.equal(retried.rows[0].status, 'sending');
    assert.equal(retried.rows[0].attempts, 1);
    assert.equal(retried.rows[0].failure_reason, null);
    assert.match(retried.rows[0].claim_token, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query('select * from studio_retry_mail($1)', [queued.id])).rows, []);

    await assume(db, 'service_role');
    await db.exec("update studio_outbox set status='sent', provider_id='provider-fixture', claim_token=null, claimed_at=null");
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query('select * from studio_retry_mail($1)', [queued.id])).rows, []);
    assert.deepEqual((await db.query('select * from studio_retryable_mail()')).rows, []);
  } finally {
    await db.close();
  }
});

test('the HTTP mail API claims one row, records one outcome and keeps its key idempotent', async () => {
  const db = await install();
  try {
    const { rows: [task] } = await db.query<{ id: string }>(`insert into studio_tasks(title, detail, lane, agent, status)
      values ('API quote','Send the quote','Home','pam','review') returning id`);
    await assume(db, 'service_role');
    await db.query(`insert into studio_outbox(task_id,recipient,subject,body,status,failure_reason,approved_by)
      values ($1,'api@example.com','API retry','Approved words','attention','Resend refused the email: domain not verified',$2)`, [task.id, ids.owner]);
    const { rows: [mail] } = await db.query<{ id: string }>("select id from studio_outbox where recipient = 'api@example.com'");

    const begin = (key: string, row = mail.id) => db.query<{
      attempt_id: string; attempt_mail: string; attempt_created: boolean; attempt_state: string;
    }>('select attempt_id, attempt_mail, attempt_created, attempt_state from studio_api_begin_retry($1,$2)', [row, key]);

    const first = (await begin('idem-key-0001')).rows[0];
    assert.equal(first.attempt_created, true);
    assert.equal(first.attempt_mail, mail.id);
    assert.equal(first.attempt_state, 'in_progress');
    const repeat = (await begin('idem-key-0001')).rows[0];
    assert.equal(repeat.attempt_created, false);
    assert.equal(repeat.attempt_id, first.attempt_id);

    const claimed = (await db.query<{ status: string; attempts: number; failure_reason: string | null }>(
      'select status, attempts, failure_reason from studio_api_claim_mail($1)', [mail.id]
    )).rows[0];
    assert.equal(claimed.status, 'sending');
    assert.equal(claimed.attempts, 1);
    assert.equal(claimed.failure_reason, null);
    assert.deepEqual((await db.query('select * from studio_api_claim_mail($1)', [mail.id])).rows, []);

    assert.equal((await db.query<{ done: boolean }>(
      "select studio_api_finish_retry($1,200,'{\"ok\":true}'::jsonb) as done", [first.attempt_id]
    )).rows[0].done, true);
    assert.deepEqual((await db.query('select state, http_status from studio_mail_api_attempts where id=$1', [first.attempt_id])).rows,
      [{ state: 'completed', http_status: 200 }]);
    assert.equal((await db.query<{ done: boolean }>(
      "select studio_api_finish_retry($1,500,'{}'::jsonb) as done", [first.attempt_id]
    )).rows[0].done, false);

    await db.query("insert into studio_tasks(title,detail,lane,agent,status) values ('Other work','Other','Home','pam','review')");
    const { rows: [{ id: other }] } = await db.query<{ id: string }>("select id from studio_tasks where title = 'Other work'");
    await db.query("insert into studio_outbox(task_id,recipient,subject,body,status) values ($1,'other@example.com','Other','Approved','attention')", [other]);
    const { rows: [otherMail] } = await db.query<{ id: string }>("select id from studio_outbox where recipient = 'other@example.com'");
    const reused = (await begin('idem-key-0001', otherMail.id)).rows[0];
    assert.equal(reused.attempt_created, false);
    assert.equal(reused.attempt_mail, mail.id);

    await db.query("update studio_outbox set status='sent', provider_id='provider-fixture', claim_token=null where id=$1", [mail.id]);
    assert.deepEqual((await db.query('select * from studio_api_claim_mail($1)', [mail.id])).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(db.query('select * from studio_api_claim_mail($1)', [mail.id]), /permission denied/);
    await assert.rejects(db.query('select * from studio_api_begin_retry($1,$2)', [mail.id, 'idem-key-0002']), /permission denied/);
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

test('the Enquiries dot clears after the studio records a step', async () => {
  const db = await install();
  try {
    await db.query("insert into studio_enquiry_feed (id, reference, contact_name, email, status) values ('bbbbbbbb-0000-4000-8000-000000000901', 'ENQ-901', 'Nadia', 'nadia@example.com', 'New')");
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const dot = async () => (await db.query<{ n: number }>(
      "select (studio_nav_counts()->>'enquiries')::int as n"
    )).rows[0].n;
    assert.equal(await dot(), 1);
    await db.query("insert into studio_enquiries (enquiry_id, status) values ('bbbbbbbb-0000-4000-8000-000000000901', 'quoted')");
    assert.equal(await dot(), 0);
  } finally {
    await db.close();
  }
});

test('the waiting counts come from one function and the nav badge agrees', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const source = async () => (await db.query<{ c: Record<string, number> }>(
      'select studio_waiting_counts() as c')).rows[0].c;
    const nav = async () => (await db.query<{ c: Record<string, number> }>(
      'select studio_nav_counts() as c')).rows[0].c;

    assert.deepEqual(await source(), {
      review_tasks: 0, documents: 0, templates: 0, questions: 0, followups: 0
    });
    const zero = await nav();
    assert.deepEqual(
      [zero.today, zero.questions, zero['follow-ups'], zero.knowledge, zero.templates],
      [0, 0, 0, 0, 0]
    );

    await assume(db, 'service_role');
    await db.query("insert into studio_tasks(title, detail, lane, agent, status) values ('Check','Wait','Studio','michael','review')");
    await db.query("insert into studio_documents(title, kind) values ('Policy','policy')");
    await db.query("insert into studio_email_templates(name, use_case) values ('Quote','quote')");
    await db.query("insert into studio_questions(question) values ('Can you start in May?')");
    await db.query("insert into studio_followups(customer_name, reason, detail, due_on) values ('Ada','reply','Waiting','2026-01-01')");

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const counts = await source();
    assert.deepEqual(counts, {
      review_tasks: 1, documents: 1, templates: 1, questions: 1, followups: 1
    });
    assert.deepEqual(parseWaitingCounts(counts), {
      reviewTasks: 1, documents: 1, templates: 1, questions: 1, followups: 1
    });
    const badge = await nav();
    assert.equal(badge.today, 5);
    assert.equal(badge.questions, 1);
    assert.equal(badge['follow-ups'], 1);
    assert.equal(badge.knowledge, 1);
    assert.equal(badge.templates, 1);
  } finally {
    await db.close();
  }
});

test('staff nav counts match visible work without reducing owner approvals', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    await db.query(`insert into studio_tasks(title, detail, lane, agent, status, owner_only)
      values ('Public review','Visible','Studio','pam','review',false),
        ('Finance review','Private','Studio','oscar','review',false),
        ('Private review','Private','Studio','michael','review',true)`);
    await db.query("insert into studio_documents(title,kind,submitted_by) values ('Staff draft','policy',$1),('Owner draft','policy',$2)", [ids.staff, ids.owner]);
    await db.query("insert into studio_email_templates(name,use_case,created_by) values ('Staff draft','quote',$1),('Owner draft','quote',$2)", [ids.staff, ids.owner]);
    await db.query("insert into studio_questions(question) values ('Owner question')");
    await db.query("insert into studio_followups(customer_name,reason,detail,due_on) values ('Ada','reply','Waiting','2026-01-01')");
    const badges = async () => (await db.query<{ c: Record<string, number> }>('select studio_nav_counts() as c')).rows[0].c;
    const waiting = async () => (await db.query<{ c: Record<string, number> }>('select studio_waiting_counts() as c')).rows[0].c;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual(await waiting(), { review_tasks: 1, documents: 1, templates: 1, questions: 0, followups: 0 });
    const staff = await badges();
    assert.deepEqual([staff.today, staff.office, staff.knowledge, staff.templates, staff.questions, staff['follow-ups']], [3, 1, 1, 1, 0, 0]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual(await waiting(), { review_tasks: 3, documents: 2, templates: 2, questions: 1, followups: 1 });
    const owner = await badges();
    assert.deepEqual([owner.today, owner.office, owner.knowledge, owner.templates, owner.questions, owner['follow-ups']], [9, 3, 2, 2, 1, 1]);

    await assume(db, 'authenticated', ids.staff, 'aal1');
    assert.deepEqual(await badges(), {});
    assert.deepEqual(await waiting(), {});
    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual(await badges(), {});
    assert.deepEqual(await waiting(), {});
  } finally {
    await db.close();
  }
});

test('the nav badge reads the waiting function instead of recounting rows', async () => {
  const db = await install();
  try {
    await db.exec(`
      create or replace function public.studio_waiting_counts()
      returns jsonb language sql stable set search_path = '' as $$
        select '{"review_tasks":9,"documents":8,"templates":7,"questions":6,"followups":5}'::jsonb
      $$;
    `);
    await assume(db, 'service_role');
    await db.query("insert into studio_tasks(title, detail, lane, agent, status) values ('Only row','Wait','Studio','michael','review')");

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const badge = (await db.query<{ c: Record<string, number> }>(
      'select studio_nav_counts() as c')).rows[0].c;
    assert.equal(badge.today, 35);
    assert.equal(badge.questions, 6);
    assert.equal(badge['follow-ups'], 5);
    assert.equal(badge.knowledge, 8);
    assert.equal(badge.templates, 7);
  } finally {
    await db.close();
  }
});

test('a chat message makes one task in the normal queue for the chosen agent', async () => {
  const db = await install();
  try {
    // An empty message with no queued work makes no task.
    await assume(db, 'service_role');
    assert.equal(chatTaskDraft('   \n ', [], 'michael', 'chat:empty'), null);
    assert.deepEqual((await db.query<{ n: number }>('select count(*)::int as n from studio_tasks')).rows, [{ n: 0 }]);

    const { rows: [message] } = await db.query<{ id: string }>(
      "insert into studio_chat_messages(author, body, state, attachments) values ('owner','  Plan the snug\nCheck the oak sample  ','sent','[]') returning id"
    );
    const draft = chatTaskDraft('  Plan the snug\nCheck the oak sample  ', [], 'pam', `chat:${message.id}`);
    assert.ok(draft);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const { rows: [hand] } = await db.query<{ id: string }>(
      "insert into studio_tasks(title, detail, lane, agent) values ('Hand task','By hand','Studio','pam') returning id"
    );
    const { rows: [chat] } = await db.query<{ id: string; title: string; detail: string; agent: string; status: string }>(
      `insert into studio_tasks(title, detail, lane, agent, source_ref)
       values ($1,$2,$3,$4,$5) returning id, title, detail, agent, status`,
      [draft.title, draft.detail, draft.lane, draft.agent, draft.source_ref]
    );
    assert.deepEqual(
      { title: chat.title, detail: chat.detail, agent: chat.agent, status: chat.status },
      { title: 'Plan the snug', detail: 'Plan the snug\nCheck the oak sample', agent: 'pam', status: 'queued' }
    );
    assert.equal(chat.status, (await db.query<{ status: string }>(
      'select status from studio_tasks where id=$1', [hand.id]
    )).rows[0].status);

    // The same queue query the Today page uses, with the link back to the message.
    const queue = (await db.query<{ id: string; title: string; agent: string; status: string; source_ref: string | null }>(
      "select id,title,agent,status,source_ref from studio_tasks where status <> 'done' order by created_at desc, id desc limit 100"
    )).rows;
    assert.ok(queue.some((row) => row.id === chat.id && row.title === 'Plan the snug'
      && row.agent === 'pam' && row.status === 'queued'));
    assert.ok(queue.some((row) => row.id === hand.id));
    assert.equal(queue.find((row) => row.id === chat.id)?.source_ref, `chat:${message.id}`);
    assert.equal(chatMessageFromTask(queue.find((row) => row.id === chat.id)?.source_ref), message.id);

    // The same message cannot make a second task.
    await assert.rejects(db.query(
      `insert into studio_tasks(title, detail, lane, agent, source_ref)
       values ($1,$2,$3,$4,$5)`,
      [draft.title, draft.detail, draft.lane, draft.agent, draft.source_ref]
    ), /duplicate key|unique/);
    assert.deepEqual((await db.query<{ n: number }>(
      'select count(*)::int as n from studio_tasks where source_ref=$1', [draft.source_ref]
    )).rows, [{ n: 1 }]);
    assert.equal((await db.query<{ body: string }>(
      'select body from studio_chat_messages where id=$1', [message.id]
    )).rows[0].body.trim(), 'Plan the snug\nCheck the oak sample');

    // Immediate start gets the chat task id, not the older hand task.
    await assume(db, 'service_role');
    const run = async (id?: string) => {
      const { rows } = await db.query<{ id: string }>('select * from studio_claim_task($1::uuid)', [id ?? null]);
      return { claimed: rows[0]?.id ?? null, handoff: null };
    };
    const started = await startNamedTask(run, chat.id);
    assert.equal(started[0].claimed, chat.id);
    assert.deepEqual((await db.query('select status from studio_tasks where id=$1', [hand.id])).rows,
      [{ status: 'queued' }]);
  } finally {
    await db.close();
  }
});

test('only the owner can read the chat message a task comes from', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const { rows: [message] } = await db.query<{ id: string }>(
      "insert into studio_chat_messages(author, body, state, attachments) values ('owner','Plan the snug','sent','[]') returning id"
    );

    // Staff cannot read the message, so they cannot fire the create action at it.
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select id from studio_chat_messages where id=$1', [message.id])).rows, []);
    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select id from studio_chat_messages where id=$1', [message.id])).rows, []);

    // The owner reads it, and a failed lookup reads nothing.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ id: string }>(
      'select id from studio_chat_messages where id=$1', [message.id]
    )).rows, [{ id: message.id }]);
    assert.deepEqual((await db.query(
      'select id from studio_chat_messages where id=$1', ['00000000-0000-4000-8000-000000000000']
    )).rows, []);
  } finally {
    await db.close();
  }
});

test('The desk keeps one copy of each fact and one copy of each open question', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const { rows: [message] } = await db.query<{ id: string }>(
      "insert into studio_chat_messages(author, body, state, attachments) values ('michael','Noted.','sent','[]') returning id"
    );
    await db.query(
      "insert into studio_agent_memory(kind, body, source_message_id) values ('fact','John wants oak',$1)",
      [message.id]
    );
    await assert.rejects(db.query(
      "insert into studio_agent_memory(kind, body) values ('fact','john wants OAK')"
    ), /duplicate key|unique/);

    const { rows: [question] } = await db.query<{ id: string }>(
      "insert into studio_agent_memory(kind, body) values ('question','Which day suits the fitting?') returning id"
    );
    await assert.rejects(db.query(
      "insert into studio_agent_memory(kind, body) values ('question','Which day suits the fitting?')"
    ), /duplicate key|unique/);

    // Once John answers, the same question can be asked again later.
    await db.query('update studio_agent_memory set answered_at=now() where id=$1', [question.id]);
    await db.query("insert into studio_agent_memory(kind, body) values ('question','Which day suits the fitting?')");

    // Staff cannot read the memory; the owner can.
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select id from studio_agent_memory')).rows, []);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select id from studio_agent_memory')).rows.length, 3);

    // Another agent writes into the same shared memory, with its context.
    await assume(db, 'service_role');
    await db.query(
      "insert into studio_agent_memory(kind, body, agent, area, subject, approval, source) values ('fact','The Harts brief is missing the snug width.','pam','customer','Harts','none','task')"
    );
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query(
      "select agent, area, subject, approval, source from studio_agent_memory where body='The Harts brief is missing the snug width.'"
    )).rows, [{ agent: 'pam', area: 'customer', subject: 'Harts', approval: 'none', source: 'task' }]);
  } finally {
    await db.close();
  }
});

test('a refused model call gives its token reservation back', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const { rows: [refused] } = await db.query<{ id: string }>(
      'select public.studio_reserve_usage($1, 500, 2000000) as id',
      ['10000000-0000-4000-8000-000000000009']
    );
    assert.equal((await db.query<{ released: boolean }>(
      'select public.studio_release_usage($1) as released', [refused.id]
    )).rows[0].released, true);
    assert.deepEqual((await db.query('select id from studio_usage where id=$1', [refused.id])).rows, []);

    const { rows: [used] } = await db.query<{ id: string }>(
      'select public.studio_reserve_usage($1, 500, 2000000) as id',
      ['10000000-0000-4000-8000-000000000010']
    );
    await db.query('select public.studio_finish_usage($1, 100, 50, 2000000)', [used.id]);
    assert.equal((await db.query<{ released: boolean }>(
      'select public.studio_release_usage($1) as released', [used.id]
    )).rows[0].released, false);
    assert.equal((await db.query('select id from studio_usage where id=$1', [used.id])).rows.length, 1);

    // Only the server key can release a reservation.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(db.query('select public.studio_release_usage($1)', [used.id]), /permission denied/);
  } finally {
    await db.close();
  }
});

test('the chat search finds an older message, and an empty or unmatched term finds none', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    await db.exec(`
      insert into studio_chat_messages(author, body, state, attachments) values
        ('owner','Plan the oak shelf for the snug','sent','[]'),
        ('michael','The quote is ready to send','sent','[]'),
        ('owner','Save 50% on the old fabric','sent','[]');
    `);

    const find = async (query: string) => (await db.query<{ body: string }>(
      'select body from studio_chat_messages where body ilike $1 order by created_at desc',
      [chatSearchPattern(query)]
    )).rows.map((row) => row.body);

    assert.deepEqual(await find('OAK'), ['Plan the oak shelf for the snug']);
    assert.deepEqual(await find('quote'), ['The quote is ready to send']);
    assert.deepEqual(await find('attic'), []);
    assert.deepEqual(await find('   '), []);
    // A typed % is a plain character, not "match every message".
    assert.deepEqual(await find('50%'), ['Save 50% on the old fabric']);
  } finally {
    await db.close();
  }
});

test('immediate start claims the named task and never an older queued task', async () => {
  const db = await install();
  try {
    await db.exec("insert into studio_tasks(title, detail, lane, agent, status, created_at) values ('Older unrelated','Wait','Home','pam','queued', now() - interval '1 hour')");
    await db.exec("insert into studio_tasks(title, detail, lane, agent, status) values ('New task','Start now','Home','pam','queued')");
    const { rows: [newer] } = await db.query<{ id: string }>("select id from studio_tasks where title = 'New task'");
    const { rows: [older] } = await db.query<{ id: string }>("select id from studio_tasks where title = 'Older unrelated'");
    await assume(db, 'service_role');

    const run = async (id?: string) => {
      const { rows } = await db.query<{ id: string }>(
        'select * from studio_claim_task($1::uuid)', [id ?? null]
      );
      return { claimed: rows[0]?.id ?? null, handoff: null };
    };

    const first = await startNamedTask(run, newer.id);
    assert.equal(first[0].claimed, newer.id);
    assert.deepEqual((await db.query('select status from studio_tasks where id = $1', [older.id])).rows,
      [{ status: 'queued' }]);

    // A second trigger for the same task finds the claim taken and starts nothing.
    const second = await startNamedTask(run, newer.id);
    assert.equal(second[0].claimed, null);
    assert.deepEqual((await db.query('select status from studio_tasks where id = $1', [newer.id])).rows,
      [{ status: 'running' }]);
    assert.deepEqual((await db.query('select status from studio_tasks where id = $1', [older.id])).rows,
      [{ status: 'queued' }]);

    // A deferred named task does not fall back to older queued work either.
    await db.query("update studio_tasks set status='queued', claim_token=null, not_before=now() + interval '10 minutes' where id=$1",
      [newer.id]);
    const deferred = await startNamedTask(run, newer.id);
    assert.equal(deferred[0].claimed, null);
    assert.deepEqual((await db.query('select status from studio_tasks where id = $1', [older.id])).rows,
      [{ status: 'queued' }]);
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

test('Holly Daze extracts only evidenced missing facts and prompts for the rest', () => {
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
    assert.deepEqual((await db.query('select status,signoff_status,progress,completed_on is not null as finished from studio_projects where id=$1',[project.id])).rows,
      [{status:'completed',signoff_status:'signed',progress:100,finished:true}]);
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
    assert.deepEqual((await db.query("select kind from studio_claim_notification('owner@example.com')")).rows, []);
    assert.deepEqual((await db.query("select status from studio_notifications where kind='worker_failed'")).rows, [{ status: 'in_app' }]);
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
      {kind:'task_failed',payload:{task_id:task.id}},
      {kind:'task_review',payload:{task_id:task.id}}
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

test('owner alert bar keeps error notices in the Desk and lets the owner clear them', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    await db.exec(`insert into studio_tasks(title,detail,lane,agent,status,attempts)
      values ('Failed draft','Brief','Home','pam','failed',3)`);
    await db.exec("insert into studio_notifications(event_key,kind) values ('mail:test','mail_attention')");
    assert.deepEqual((await db.query<{ kind: string; status: string }>(
      'select kind,status from studio_notifications order by kind'
    )).rows, [
      { kind: 'mail_attention', status: 'in_app' },
      { kind: 'task_failed', status: 'in_app' }
    ]);
    assert.deepEqual((await db.query("select kind from studio_claim_notification('owner@example.com')")).rows, []);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select * from studio_owner_alerts()')).rows, []);
    assert.deepEqual((await db.query('select studio_clear_owner_alerts() as n')).rows, [{ n: 0 }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const { rows } = await db.query<{ id: string; kind: string }>('select id,kind from studio_owner_alerts() order by kind');
    assert.deepEqual(rows.map((row) => row.kind), ['mail_attention', 'task_failed']);
    assert.deepEqual((await db.query('select studio_clear_owner_alert($1) as ok', [rows[0].id])).rows, [{ ok: true }]);
    assert.deepEqual((await db.query('select kind from studio_owner_alerts()')).rows, [{ kind: 'task_failed' }]);
    assert.deepEqual((await db.query('select studio_clear_owner_alerts() as n')).rows, [{ n: 1 }]);
    assert.deepEqual((await db.query('select * from studio_owner_alerts()')).rows, []);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query("select cleared_by from studio_notifications where kind='mail_attention'")).rows,
      [{ cleared_by: ids.owner }]);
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
  assert.equal(workerState(run(26, 'ok'), null, now), 'stale');
  // One missed 12-minute call leaves the worker healthy; two do not.
  assert.equal(workerState(run(24, 'ok'), null, now), 'healthy');
  assert.equal(workerState(run(3, 'running'), run(5, 'ok'), now), 'stale');
  assert.equal(workerState(run(1, 'running'), run(26, 'ok'), now), 'starting');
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

test('customer questions stay owner-only and publish only approved public answers', async () => {
  const db = await install();
  try {
    const create = 'select studio_create_question($1,$2,$3,$4,$5) as id';
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query(create,
      ['Do you charge for the first visit?', 'Alex', 'alex@example.com', 'email', 'pricing'])).rows, [{ id: null }]);
    assert.deepEqual((await db.query('select * from studio_questions')).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const created = await db.query<{ id: string }>(create,
      ['Do you charge for the first visit?', 'Alex', 'alex@example.com', 'email', 'pricing']);
    const id = created.rows[0].id;
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await db.query('select question, public_question, status from studio_questions')).rows,
      [{ question: 'Do you charge for the first visit?', public_question: null, status: 'waiting' }]);

    await assume(db, 'anon');
    assert.deepEqual((await db.query("select * from studio_public_questions('', '')")).rows, []);
    await assert.rejects(db.query('select * from studio_questions'), /permission denied/);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query("select studio_answer_question($1,$2,$3) as ok",
      [id, 'The first visit is paid.', 'Do you charge for the first visit?'])).rows, [{ ok: false }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query("select studio_answer_question($1,$2,$3) as ok",
      [id, 'The first visit is paid. The fee is agreed in writing.', 'Do you charge for the first visit?'])).rows, [{ ok: true }]);
    assert.deepEqual((await db.query("select studio_answer_question($1,$2,$3) as ok",
      [id, 'Second answer', 'Second question'])).rows, [{ ok: false }]);

    await assume(db, 'anon');
    const publicRows = await db.query<{ id: string; question: string; answer: string; category: string; answered_on: Date }>(
      "select * from studio_public_questions('visit', 'pricing')"
    );
    assert.deepEqual(Object.keys(publicRows.rows[0]).sort(), ['answer', 'answered_on', 'category', 'id', 'question']);
    assert.equal(publicRows.rows[0].question, 'Do you charge for the first visit?');
    assert.equal(publicRows.rows[0].answer, 'The first visit is paid. The fee is agreed in writing.');
    assert.equal(publicRows.rows[0].category, 'pricing');
    assert.deepEqual((await db.query("select * from studio_public_questions('garden', '')")).rows, []);
    assert.deepEqual((await db.query("select * from studio_public_questions('visit', 'timing')")).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const unsafe = await db.query<{ id: string }>(create,
      ['Can you email me at alex@example.com?', 'Alex', 'alex@example.com', 'email', 'general']);
    assert.deepEqual((await db.query("select studio_answer_question($1,$2,$3) as ok",
      [unsafe.rows[0].id, 'Yes, we can.', 'Can you email me at alex@example.com?'])).rows, [{ ok: false }]);

    const skipped = await db.query<{ id: string }>(create,
      ['Can you recommend a builder?', null, null, 'phone', 'general']);
    assert.deepEqual((await db.query('select studio_skip_question($1) as ok', [skipped.rows[0].id])).rows, [{ ok: true }]);
    await assume(db, 'anon');
    assert.deepEqual((await db.query("select id from studio_public_questions('', '')")).rows, [{ id }]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query("select status, count(*)::int as n from studio_questions group by status order by status")).rows,
      [{ status: 'answered', n: 1 }, { status: 'skipped', n: 1 }, { status: 'waiting', n: 1 }]);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select * from studio_questions')).rows, []);
  } finally {
    await db.close();
  }
});

test('reconciliation reads are owner-scoped, ordered and cursor-stable', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000002';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);

    await assume(db, 'service_role');
    const rows: Record<string, string> = {};
    const add = async (
      name: string, owner: string, status: string, starts: string, updated: string
    ) => {
      const result = await db.query<{ id: string }>(
        `insert into studio_bookings
          (name,email,phone,notes,kind,starts_at,status,owner_id,updated_at)
         values ($1,$2,'07700 900000','private reconcile note','consultation',$3,$4,$5,$6)
         returning id`,
        [name, `${name.toLowerCase().replaceAll(' ', '.')}@example.com`, starts, status, owner, updated]
      );
      rows[name] = result.rows[0].id;
    };
    await add('Owner A pending', ids.owner, 'pending', '2026-12-20T10:00:00Z', '2026-12-12T10:00:00Z');
    await add('Owner A confirmed one', ids.owner, 'confirmed', '2026-12-21T10:00:00Z', '2026-12-12T10:01:00Z');
    await add('Owner A cancelled', ids.owner, 'cancelled', '2026-12-22T10:00:00Z', '2026-12-12T10:02:00Z');
    await add('Owner A confirmed two', ids.owner, 'confirmed', '2026-12-23T10:00:00Z', '2026-12-12T10:03:00Z');
    await add('Owner A confirmed three', ids.owner, 'confirmed', '2026-12-24T10:00:00Z', '2026-12-12T10:04:00Z');
    await add('Owner B confirmed', secondOwner, 'confirmed', '2026-12-25T10:00:00Z', '2026-12-12T10:05:00Z');
    await add('Owner B cancelled', secondOwner, 'cancelled', '2026-12-26T10:00:00Z', '2026-12-12T10:06:00Z');

    type Row = {
      id: string; status: string; kind: string; starts_at: string; created_at: string;
      calendar_event_id: string | null; cancelled_via: string | null;
      calendar_sync_at: string | null; calendar_move_at: string | null;
      updated_at: string; snapshot: string;
    };
    const page = async (
      owner: string, limit: number, from: string | null = null, to: string | null = null,
      status: string[] | null = null, updatedSince: string | null = null,
      snapshot: string | null = '2027-01-01T00:00:00Z', cursorUpdated: string | null = null,
      cursorId: string | null = null
    ) => (await db.query<Row>(
      `select * from studio_api_booking_page(
        $1,$2,$3::timestamptz,$4::timestamptz,$5::text[],$6::timestamptz,
        $7::timestamptz,$8::timestamptz,$9::uuid)`,
      [owner, limit, from, to, status, updatedSince, snapshot, cursorUpdated, cursorId]
    )).rows;
    const single = async (owner: string, id: string) => (await db.query<Omit<Row, 'snapshot'>>(
      'select * from studio_api_booking_read($1,$2)', [owner, id]
    )).rows;

    const all = await page(ids.owner, 50);
    assert.deepEqual(all.map((row) => row.id), [
      rows['Owner A pending'], rows['Owner A confirmed one'], rows['Owner A cancelled'],
      rows['Owner A confirmed two'], rows['Owner A confirmed three']
    ]);
    assert.deepEqual(Object.keys(all[0]).sort(), [
      'calendar_event_id', 'calendar_move_at', 'calendar_sync_at', 'cancelled_via',
      'created_at', 'id', 'kind', 'snapshot', 'starts_at', 'status', 'updated_at'
    ]);
    assert.equal(JSON.stringify(all).includes('private reconcile note'), false);
    assert.equal(JSON.stringify(all).includes('@example.com'), false);
    assert.equal(JSON.stringify(all).includes(ids.owner), false);
    assert.equal((await page(secondOwner, 50)).map((row) => row.id).join(','),
      [rows['Owner B confirmed'], rows['Owner B cancelled']].join(','));

    const walked: string[] = [];
    let snapshot: string | null = '2027-01-01T00:00:00Z';
    let cursorUpdated: string | null = null;
    let cursorId: string | null = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const result = await page(ids.owner, 2, null, null, null, null, snapshot, cursorUpdated, cursorId);
      assert.ok(result.length > 0);
      snapshot = result[0].snapshot;
      const visible = result.slice(0, 2);
      walked.push(...visible.map((row) => row.id));
      if (result.length <= 2) break;
      const last = visible[visible.length - 1];
      cursorUpdated = last.updated_at;
      cursorId = last.id;
    }
    assert.deepEqual(walked, all.map((row) => row.id));
    assert.equal(new Set(walked).size, walked.length);
    assert.equal(walked.length, 5);

    const names = Object.fromEntries(Object.entries(rows).map(([name, id]) => [id, name]));
    const labelled = (result: Row[]) => result.map((row) => names[row.id]);
    assert.deepEqual(labelled(await page(ids.owner, 50, null, null, ['confirmed'])), [
      'Owner A confirmed one', 'Owner A confirmed two', 'Owner A confirmed three'
    ]);
    assert.deepEqual(labelled(await page(
      ids.owner, 50, '2026-12-21T00:00:00Z', '2026-12-23T23:59:59Z'
    )), [
      'Owner A confirmed one', 'Owner A cancelled', 'Owner A confirmed two'
    ]);
    assert.deepEqual(labelled(await page(
      ids.owner, 50, null, null, null, '2026-12-12T10:03:00Z'
    )), [
      'Owner A confirmed two', 'Owner A confirmed three'
    ]);
    assert.deepEqual((await page(ids.owner, 50, null, null, ['waiting'])), []);
    assert.deepEqual((await page(ids.owner, 0)), []);
    assert.deepEqual((await page(ids.owner, 50, '2026-12-24T00:00:00Z', '2026-12-20T00:00:00Z')), []);

    const one = (await single(ids.owner, rows['Owner A pending']))[0];
    assert.equal(one.id, rows['Owner A pending']);
    assert.equal('name' in one, false);
    assert.equal('email' in one, false);
    assert.equal('notes' in one, false);
    assert.equal('owner_id' in one, false);
    assert.deepEqual(await single(secondOwner, rows['Owner A pending']), []);

    const defaulted = await db.query<{ id: string; owner_id: string; updated_at: string }>(
      `insert into studio_bookings (name,email,kind,starts_at,status,updated_at)
       values ('Default owner','default@example.com','site_visit','2026-12-27T10:00:00Z','pending','2020-01-01T00:00:00Z')
       returning id,owner_id,updated_at`
    );
    assert.equal(defaulted.rows[0].owner_id, ids.owner);
    await db.query("update studio_bookings set status='confirmed' where id=$1", [defaulted.rows[0].id]);
    const changed = (await db.query<{ updated_at: string }>(
      'select updated_at from studio_bookings where id=$1', [defaulted.rows[0].id]
    )).rows[0];
    assert.ok(new Date(changed.updated_at).getTime() > new Date('2020-01-01T00:00:00Z').getTime());

    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(() => page(ids.owner, 25), /permission denied/);
    await assert.rejects(() => single(ids.owner, rows['Owner A pending']), /permission denied/);
    await assert.rejects(db.query('select * from studio_bookings'), /permission denied/);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_reconcile_available() as ok'
    )).rows[0].ok, true);
    await assume(db, 'anon');
    await assert.rejects(() => page(ids.owner, 25), /permission denied/);
    await assert.rejects(() => single(ids.owner, rows['Owner A pending']), /permission denied/);
    await assert.rejects(db.query('select * from studio_bookings'), /permission denied/);
    await assert.rejects(db.query('select studio_api_reconcile_available() as ok'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('owner API tokens stay hashed, scoped, auditable and owner-only', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000001';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Token = { token_id: string; token: string; expires_at: string };
    type Listed = {
      id: string; name: string; scopes: string[]; created_at: string;
      last_used_at: string | null; expires_at: string; revoked_at: string | null;
    };
    type Activity = {
      id: string; token_id: string | null; token_name: string | null; token_hint: string | null;
      route: string; method: string; status: number; created_at: string;
    };
    const create = async (name: string, scopes: string[]) => (await db.query<Token>(
      'select * from studio_api_token_create($1,$2::text[])', [name, scopes]
    )).rows;
    const list = async () => (await db.query<Listed>('select * from studio_api_token_list()')).rows;
    const revoke = async (id: string) => (await db.query<{ ok: boolean }>(
      'select studio_api_token_revoke($1) as ok', [id]
    )).rows[0].ok;
    const activity = async (limit = 20) => (await db.query<Activity>(
      'select * from studio_api_activity_list($1)', [limit]
    )).rows;
    const resolve = async (value: string) => (await db.query<{
      token_id: string; token_name: string; owner_id: string; scopes: string[]
    }>('select * from studio_api_token_resolve($1)', [value])).rows;

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const made = (await create('Automation', [
      'bookings:read', 'bookings:reconcile', 'webhooks:read', 'bookings:cancel',
      'bookings:reschedule', 'services:read', 'availability:read'
    ]))[0];
    assert.match(made.token, /^studio_[a-f0-9]{64}$/);
    assert.match(made.token_id, /^[0-9a-f-]{36}$/);
    const createdList = await list();
    assert.equal(createdList.length, 1);
    assert.equal(createdList[0].name, 'Automation');
    assert.deepEqual(createdList[0].scopes, [
      'availability:read', 'bookings:cancel', 'bookings:read', 'bookings:reconcile',
      'bookings:reschedule', 'services:read', 'webhooks:read'
    ]);
    assert.equal(createdList[0].last_used_at, null);
    assert.equal(createdList[0].revoked_at, null);
    assert.equal('token' in createdList[0], false);
    assert.equal('token_hash' in createdList[0], false);

    await assume(db, 'service_role');
    const stored = (await db.query<{ token_hash: string; token_hint: string; scopes: string[] }>(
      'select token_hash, token_hint, scopes from studio_api_tokens where id=$1', [made.token_id]
    )).rows[0];
    assert.equal(stored.token_hash, createHash('sha256').update(made.token).digest('hex'));
    assert.equal(stored.token_hint, made.token.slice(0, 15));
    assert.deepEqual(stored.scopes, [
      'availability:read', 'bookings:cancel', 'bookings:read', 'bookings:reconcile',
      'bookings:reschedule', 'services:read', 'webhooks:read'
    ]);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from information_schema.columns where table_name='studio_api_tokens' and column_name in ('token','plaintext')"
    )).rows[0].count, 0);

    const valid = await resolve(made.token);
    assert.equal(valid.length, 1);
    assert.equal(valid[0].token_id, made.token_id);
    assert.equal(valid[0].token_name, 'Automation');
    assert.equal(valid[0].owner_id, ids.owner);
    assert.deepEqual(valid[0].scopes, [
      'availability:read', 'bookings:cancel', 'bookings:read', 'bookings:reconcile',
      'bookings:reschedule', 'services:read', 'webhooks:read'
    ]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await create('Unknown scope', ['bookings:read', 'other:read'])).length, 0);
    assert.equal((await create('Duplicate scope', [
      'bookings:read', 'bookings:reconcile', 'bookings:create', 'bookings:cancel',
      'bookings:reschedule', 'services:read', 'bookings:read'
    ])).length, 0);
    assert.equal((await create('Too many scopes', [
      'bookings:read', 'bookings:reconcile', 'bookings:create', 'bookings:cancel',
      'bookings:reschedule', 'services:read', 'availability:read', 'bookings:read'
    ])).length, 0);
    assert.equal((await list()).length, 1);
    await assume(db, 'service_role');
    await assert.rejects(db.query(
      "insert into studio_api_tokens(name,token_hash,token_hint,scopes) values ('Bad', $1, 'studio_cccccccc', array['other:read'])",
      ['c'.repeat(64)]
    ), /violates check constraint/);
    assert.ok((await db.query<{ last_used_at: string | null }>(
      'select last_used_at from studio_api_tokens where id=$1', [made.token_id]
    )).rows[0].last_used_at);
    for (const wrong of [`studio_${'f'.repeat(64)}`, `studio_${'0'.repeat(64)}`, 'not-a-token']) {
      assert.equal((await resolve(wrong)).length, 0);
    }

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await revoke(made.token_id)), true);
    assert.equal((await revoke(made.token_id)), false);
    assert.ok((await list())[0].revoked_at);
    await assume(db, 'service_role');
    assert.equal((await resolve(made.token)).length, 0);

    await assume(db, 'service_role');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_api_record_request($1,$2,'/api/v1/bookings','GET',200,$3) as ok",
      [made.token_id, made.token.slice(0, 15), `token:${made.token_id}`]
    )).rows[0].ok, true);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const audit = await activity();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].token_id, made.token_id);
    assert.equal(audit[0].token_name, 'Automation');
    assert.equal(audit[0].route, '/api/v1/bookings');
    assert.equal(audit[0].status, 200);

    for (const [userId, aal] of [
      [ids.staff, 'aal2'], [ids.customer, 'aal2'],
      [undefined, 'aal2'], [ids.owner, 'aal1']
    ] as const) {
      await assume(db, 'authenticated', userId ?? undefined, aal);
      assert.equal((await list()).length, 0);
      assert.equal((await create('No access', ['bookings:read'])).length, 0);
      assert.equal(await revoke(made.token_id), false);
      assert.equal((await activity()).filter((row) => row.token_id === made.token_id).length, 0);
      await assert.rejects(() => resolve(made.token), /permission denied/);
    }

    await assume(db, 'authenticated', secondOwner, 'aal2');
    assert.equal((await list()).length, 0);
    assert.equal(await revoke(made.token_id), false);
    assert.equal((await activity()).filter((row) => row.token_id === made.token_id).length, 0);
    await assert.rejects(() => resolve(made.token), /permission denied/);
    assert.equal((await create('Second owner token', ['bookings:read'])).length, 1);
    assert.equal((await list()).length, 1);
    assert.notEqual((await list())[0].id, made.token_id);

    await assume(db, 'anon');
    await assert.rejects(db.query(
      "select studio_private.api_scopes_valid(array['bookings:read'])"
    ), /permission denied/);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(db.query(
      "select studio_private.api_scopes_valid(array['bookings:read'])"
    ), /permission denied/);
    for (const table of ['studio_api_tokens', 'studio_api_activity']) {
      await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
    }
    await assume(db, 'anon');
    await assert.rejects(list, /permission denied/);
    await assert.rejects(() => create('No access', ['bookings:read']), /permission denied/);
    await assert.rejects(() => revoke(made.token_id), /permission denied/);
    await assert.rejects(() => activity(), /permission denied/);
    await assert.rejects(() => resolve(made.token), /permission denied/);
    await assert.rejects(() => db.query('select studio_api_rate_ok($1,$2)', ['ip:test', 10]), /permission denied/);
    await assert.rejects(() => db.query(
      "select studio_api_record_request(null,null,'/api/v1','GET',200,'ip:test')"
    ), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const expiring = (await create('Expiry test', ['bookings:read']))[0];
    await assume(db, 'service_role');
    await db.query("update studio_api_tokens set expires_at=now()-interval '1 second' where id=$1", [expiring.token_id]);
    assert.equal((await resolve(expiring.token)).length, 0);

    for (let i = 0; i < 3; i += 1) {
      await db.query(
        "select studio_api_record_request(null,null,'/api/v1/bookings','GET',401,'ip:rate-test')"
      );
    }
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_rate_ok($1,$2) as ok', ['ip:rate-test', 3]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_rate_ok($1,$2) as ok', ['ip:rate-test', 4]
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_rate_ok($1,$2) as ok', ['ip:other', 3]
    )).rows[0].ok, true);
  } finally {
    await db.close();
  }
});

test('an owner test fire stores one signed test delivery and its real outcome', async () => {
  const db = await install();
  try {
    type Endpoint = { endpoint_id: string; secret: string };
    type Target = {
      delivery_id: string; attempt_id: string; claim_token: string;
      endpoint_url: string; secret: string; request_body: string;
    };
    const targetFor = async (endpointId: string) => (await db.query<Target>(
      'select * from studio_webhook_test_create($1)', [endpointId]
    )).rows[0] ?? null;
    const record = async (target: Target, ok: boolean, code: number | null, error: string | null) => (
      await db.query<{ outcome: string }>(
        'select studio_webhook_test_record($1,$2,$3,$4,$5,$6) as outcome',
        [target.delivery_id, target.claim_token, target.attempt_id, ok, code, error]
      )
    ).rows[0].outcome;

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const endpoint = (await db.query<Endpoint>(
      "select * from studio_webhook_endpoint_create('Test receiver','https://receiver.example/test',array['booking.confirmed'])"
    )).rows[0];

    const first = await targetFor(endpoint.endpoint_id);
    assert.ok(first);
    assert.equal(first.secret, endpoint.secret);
    assert.equal(first.endpoint_url, 'https://receiver.example/test');
    const payload = JSON.parse(first.request_body) as {
      version: string; id: string; event: string; occurred_at: string; test: boolean;
    };
    assert.equal(payload.version, '2026-12-12');
    assert.equal(payload.event, 'webhook.test');
    assert.equal(payload.test, true);
    assert.match(payload.id, /^[0-9a-f-]{36}$/);
    assert.match(payload.occurred_at, /Z$/);
    const timestamp = '1765543200';
    assert.equal(webhookSignatureValid(endpoint.secret, timestamp, first.request_body,
      `sha256=${webhookSignature(endpoint.secret, timestamp, first.request_body)}`), true);

    assert.equal(await record(first, true, 204, null), 'delivered');
    assert.equal(await record(first, true, 204, null), 'stale');

    const second = await targetFor(endpoint.endpoint_id);
    assert.ok(second);
    assert.equal(await record(second, false, 500, 'The receiver returned HTTP 500.'), 'failed');

    await assume(db, 'service_role');
    const rows = (await db.query<{
      id: string; event_name: string; status: string; attempts: number;
      next_attempt_at: string | null; last_response_code: number | null; last_error: string | null;
    }>(
      'select id,event_name,status,attempts,next_attempt_at,last_response_code,last_error from studio_webhook_deliveries where endpoint_id=$1 order by created_at,id',
      [endpoint.endpoint_id]
    )).rows;
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.event_name === 'webhook.test' && row.attempts === 1));
    const delivered = rows.find((row) => row.status === 'delivered');
    const failed = rows.find((row) => row.status === 'failed');
    assert.ok(delivered && failed);
    assert.equal(delivered.last_response_code, 204);
    assert.equal(delivered.next_attempt_at, null);
    assert.equal(failed.last_response_code, 500);
    assert.equal(failed.last_error, 'The receiver returned HTTP 500.');
    assert.equal(failed.next_attempt_at, null);
    assert.deepEqual((await db.query<{ attempt: number; status: string; response_code: number | null }>(
      'select attempt,status,response_code from studio_webhook_attempts where delivery_id=$1 order by attempt', [failed.id]
    )).rows, [{ attempt: 1, status: 'failed', response_code: 500 }]);
    assert.deepEqual((await db.query<{ attempt: number; status: string; response_code: number | null }>(
      'select attempt,status,response_code from studio_webhook_attempts where delivery_id=$1 order by attempt', [delivered.id]
    )).rows, [{ attempt: 1, status: 'delivered', response_code: 204 }]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const history = (await db.query<{ event_name: string; status: string }>(
      'select * from studio_webhook_delivery_list(null,20)'
    )).rows;
    assert.equal(history.length, 2);
    assert.ok(history.every((row) => row.event_name === 'webhook.test'));

    for (const [userId, aal] of [
      [ids.staff, 'aal2'], [ids.owner, 'aal1'], [undefined, 'aal2']
    ] as const) {
      await assume(db, 'authenticated', userId, aal);
      assert.equal(await targetFor(endpoint.endpoint_id), null);
      assert.equal(await record(second, true, 200, null), 'denied');
    }

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_webhook_endpoint_set_enabled($1,false) as ok', [endpoint.endpoint_id]
    )).rows[0].ok, true);
    assert.equal(await targetFor(endpoint.endpoint_id), null);

    await assume(db, 'anon');
    await assert.rejects(() => db.query(
      'select * from studio_webhook_test_create($1)', [endpoint.endpoint_id]
    ), /permission denied/);
    await assert.rejects(() => db.query(
      'select studio_webhook_test_record($1,$2,$3,true,200,null)',
      [second.delivery_id, second.claim_token, second.attempt_id]
    ), /permission denied/);
  } finally {
    await db.close();
  }
});

test('webhook retries keep one signed body, use the documented backoff and allow one owner retry at a time', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000002';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Endpoint = { endpoint_id: string; secret: string };
    type Claim = {
      delivery_id: string; endpoint_id: string; event_name: string; request_body: string;
      attempt: number; attempt_id: string; claim_token: string;
      signed_at: string; attempt_limit: number;
    };
    type DeliveryState = {
      status: string; attempts: number; attempt_limit: number; next_attempt_at: string | null;
    };
    const add = async (starts: string) => (await db.query<{ id: string }>(
      `insert into studio_bookings (name,email,kind,starts_at,status)
       values ('Webhook Retry','retry@example.com','consultation',$1,'pending') returning id`,
      [starts]
    )).rows[0];
    const confirm = async (id: string) => { await db.query("update studio_bookings set status='confirmed' where id=$1", [id]); };
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
    const record = async (item: Claim, code: number) => (await db.query<{ outcome: string }>(
      'select studio_webhook_record_attempt($1,$2,$3,false,$4,$5,true) as outcome',
      [item.delivery_id, item.claim_token, item.attempt_id, code, `The receiver returned HTTP ${code}.`]
    )).rows[0].outcome;
    const state = async (id: string) => (await db.query<DeliveryState>(
      'select status,attempts,attempt_limit,next_attempt_at from studio_webhook_deliveries where id=$1', [id]
    )).rows[0];
    const retry = async (id: string) => (await db.query<{ outcome: string }>(
      'select studio_webhook_delivery_retry($1) as outcome', [id]
    )).rows[0].outcome;
    const slots = bookingSlots(new Date());
    assert.ok(slots.length >= 1, 'enough future booking slots');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const endpoint = (await db.query<Endpoint>(
      "select * from studio_webhook_endpoint_create('Retry receiver','https://receiver.example/retry',array['booking.confirmed'])"
    )).rows[0];

    await assume(db, 'service_role');
    const booking = await add(slots[0].start);
    await confirm(booking.id);

    const first = await claim();
    assert.ok(first);
    assert.equal(first.attempt, 1);
    assert.equal(first.attempt_limit, 4);
    const signedAt = first.signed_at;
    const timestamp = String(Math.floor(new Date(signedAt).getTime() / 1000));
    const signature = webhookSignature(endpoint.secret, timestamp, first.request_body);
    assert.equal(webhookSignatureValid(endpoint.secret, timestamp, first.request_body, `sha256=${signature}`), true);

    // Four automatic attempts. Each retry keeps the delivery id, event body,
    // signed timestamp and signature, and the recorded wait grows 10, 30, 90.
    const waits = [10, 30, 90];
    let current = first;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      assert.equal(current.delivery_id, first.delivery_id);
      assert.equal(current.attempt, attempt);
      assert.equal(new Date(current.signed_at).toISOString(), new Date(signedAt).toISOString());
      assert.equal(current.request_body, first.request_body);
      assert.equal(webhookSignature(endpoint.secret, timestamp, current.request_body), signature);
      assert.equal(await record(current, 503), attempt < 4 ? 'retry' : 'failed');
      const row = await state(first.delivery_id);
      if (attempt < 4) {
        assert.equal(row.status, 'queued');
        assert.equal(row.attempts, attempt);
        assert.ok(row.next_attempt_at);
        const wait = (new Date(row.next_attempt_at).getTime() - Date.now()) / 1000;
        assert.ok(wait > waits[attempt - 1] - 2 && wait < waits[attempt - 1] + 2,
          `attempt ${attempt} waits ${waits[attempt - 1]} seconds, saw ${wait}`);
        await db.query("update studio_webhook_deliveries set next_attempt_at=now()-interval '1 second' where id=$1", [first.delivery_id]);
        const next = await claim();
        assert.ok(next);
        current = next;
      } else {
        assert.equal(row.status, 'failed');
        assert.equal(row.attempts, 4);
        assert.equal(row.attempt_limit, 4);
        assert.equal(row.next_attempt_at, null);
      }
    }
    assert.equal(await claim(), null);

    // The owner adds one attempt at a time. The attempt number continues and
    // the signed body never changes. The hard ceiling is eight attempts.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await retry(first.delivery_id), 'queued');
    assert.equal(await retry(first.delivery_id), 'not_failed');
    await assume(db, 'service_role');
    assert.equal((await state(first.delivery_id)).attempt_limit, 5);
    for (let limit = 5; limit <= 8; limit += 1) {
      const retried = await claim();
      assert.ok(retried);
      assert.equal(retried.attempt, limit);
      assert.equal(retried.attempt_limit, limit);
      assert.equal(retried.delivery_id, first.delivery_id);
      assert.equal(new Date(retried.signed_at).toISOString(), new Date(signedAt).toISOString());
      assert.equal(retried.request_body, first.request_body);
      assert.equal(webhookSignature(endpoint.secret, timestamp, retried.request_body), signature);
      assert.equal(await record(retried, 503), 'failed');
      if (limit < 8) {
        await assume(db, 'authenticated', ids.owner, 'aal2');
        assert.equal(await retry(first.delivery_id), 'queued');
        await assume(db, 'service_role');
        assert.equal((await state(first.delivery_id)).attempt_limit, limit + 1);
      }
    }
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal(await retry(first.delivery_id), 'limit');

    // Every attempt keeps its number, status, code and time.
    await assume(db, 'service_role');
    const attempts = (await db.query<{
      attempt: number; status: string; response_code: number | null; started_at: string; finished_at: string | null;
    }>('select attempt,status,response_code,started_at,finished_at from studio_webhook_attempts where delivery_id=$1 order by attempt',
      [first.delivery_id])).rows;
    assert.deepEqual(attempts.map((row) => row.attempt), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.ok(attempts.every((row) => row.status === 'failed' && row.response_code === 503 && row.finished_at));
    assert.equal((await state(first.delivery_id)).attempts, 8);
    assert.equal((await state(first.delivery_id)).status, 'failed');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const listed = (await db.query<{ status: string; attempts: number; attempt_limit: number }>(
      'select * from studio_webhook_delivery_list(null,20)'
    )).rows[0];
    assert.equal(listed.status, 'failed');
    assert.equal(listed.attempts, 8);
    assert.equal(listed.attempt_limit, 8);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await retry(first.delivery_id), 'denied');
    await assume(db, 'authenticated', ids.owner, 'aal1');
    assert.equal(await retry(first.delivery_id), 'denied');
    await assume(db, 'authenticated', secondOwner, 'aal2');
    assert.equal(await retry(first.delivery_id), 'missing');
    await assume(db, 'anon');
    await assert.rejects(() => db.query(
      'select studio_webhook_delivery_retry($1)', [first.delivery_id]
    ), /permission denied/);
  } finally {
    await db.close();
  }
});

test('an API event is stored, fanned out to subscribed webhooks and owner-visible', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000003';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Endpoint = { endpoint_id: string; secret: string };
    type Token = { token_id: string; token: string; expires_at: string };
    type Accepted = { event_id: string; received_at: string; deliveries: number };
    type Claim = {
      delivery_id: string; endpoint_id: string; event_name: string; request_body: string;
      attempt: number; attempt_id: string; claim_token: string;
    };
    type EventList = {
      event_id: string; event_type: string; payload: Record<string, unknown>;
      source_token_name: string | null; source_hint: string | null; received_at: string;
      deliveries: number; delivered: number; failed: number;
    };
    const createEndpoint = async (label: string, url: string, events: string[]) => (await db.query<Endpoint>(
      'select * from studio_webhook_endpoint_create($1,$2,$3::text[])', [label, url, events]
    )).rows[0];
    const createToken = async (name: string, scopes: string[]) => (await db.query<Token>(
      'select * from studio_api_token_create($1,$2::text[])', [name, scopes]
    )).rows[0];
    const accept = async (owner: string, token: string, type: string, payload: unknown) => (await db.query<Accepted>(
      'select * from studio_inbound_event_accept($1,$2,$3,$4::jsonb)',
      [owner, token, type, JSON.stringify(payload)]
    )).rows[0] ?? null;
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
    const record = async (item: Claim, ok: boolean, code: number | null) => (await db.query<{ outcome: string }>(
      'select studio_webhook_record_attempt($1,$2,$3,$4,$5,$6,false) as outcome',
      [item.delivery_id, item.claim_token, item.attempt_id, ok, code, ok ? null : `HTTP ${code}`]
    )).rows[0].outcome;
    const list = async () => (await db.query<EventList>('select * from studio_inbound_event_list(20)')).rows;

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const inbound = await createEndpoint('Inbound receiver', 'https://receiver.example/inbound', ['integration.event']);
    const bookingOnly = await createEndpoint('Booking receiver', 'https://receiver.example/booked', ['booking.confirmed']);
    const token = await createToken('Inbound tool', ['events:write']);
    assert.match(token.token, /^studio_[a-f0-9]{64}$/);
    const tokenList = (await db.query<{ scopes: string[] }>('select * from studio_api_token_list()')).rows;
    assert.deepEqual(tokenList[0].scopes, ['events:write']);

    await assume(db, 'service_role');
    const accepted = await accept(ids.owner, token.token_id, 'order.created', { order_id: 'A-1', total: 249 });
    assert.ok(accepted);
    assert.equal(accepted.deliveries, 1);
    const stored = (await db.query<{
      event_type: string; payload: Record<string, unknown>; source_token_id: string;
      received_at: string; owner_id: string;
    }>('select event_type,payload,source_token_id,received_at,owner_id from studio_inbound_events where id=$1',
      [accepted.event_id])).rows[0];
    assert.equal(stored.event_type, 'order.created');
    assert.deepEqual(stored.payload, { order_id: 'A-1', total: 249 });
    assert.equal(stored.source_token_id, token.token_id);
    assert.equal(stored.owner_id, ids.owner);
    assert.ok(stored.received_at);

    const deliveries = (await db.query<{
      id: string; endpoint_id: string; event_name: string; request_body: string; status: string; attempts: number;
    }>('select id,endpoint_id,event_name,request_body,status,attempts from studio_webhook_deliveries where event_id=$1',
      [accepted.event_id])).rows;
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].endpoint_id, inbound.endpoint_id);
    assert.equal(deliveries[0].event_name, 'integration.event');
    assert.equal(deliveries[0].status, 'queued');
    assert.equal(deliveries[0].attempts, 0);
    const envelope = JSON.parse(deliveries[0].request_body) as {
      version: string; id: string; event: string; occurred_at: string;
      data: { type: string; payload: Record<string, unknown> };
    };
    assert.equal(envelope.version, '2026-12-12');
    assert.equal(envelope.id, accepted.event_id);
    assert.equal(envelope.event, 'integration.event');
    assert.match(envelope.occurred_at, /Z$/);
    assert.equal(envelope.data.type, 'order.created');
    assert.deepEqual(envelope.data.payload, { order_id: 'A-1', total: 249 });
    assert.equal(deliveries[0].request_body.includes(token.token), false);
    assert.equal(deliveries[0].request_body.includes(token.token_id), false);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_webhook_deliveries where endpoint_id=$1', [bookingOnly.endpoint_id]
    )).rows[0].count, 0);

    const claimed = await claim();
    assert.ok(claimed);
    assert.equal(claimed.delivery_id, deliveries[0].id);
    assert.equal(claimed.event_name, 'integration.event');
    assert.equal(claimed.request_body, deliveries[0].request_body);
    assert.equal(await record(claimed, true, 200), 'delivered');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const listed = await list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].event_id, accepted.event_id);
    assert.equal(listed[0].event_type, 'order.created');
    assert.deepEqual(listed[0].payload, { order_id: 'A-1', total: 249 });
    assert.equal(listed[0].source_token_name, 'Inbound tool');
    assert.equal(listed[0].source_hint, token.token.slice(0, 15));
    assert.equal(listed[0].deliveries, 1);
    assert.equal(listed[0].delivered, 1);
    assert.equal(listed[0].failed, 0);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual(await list(), []);
    await assume(db, 'authenticated', secondOwner, 'aal2');
    assert.deepEqual(await list(), []);
    await assume(db, 'anon');
    await assert.rejects(() => db.query('select * from studio_inbound_event_list(20)'), /permission denied/);
    await assert.rejects(() => db.query(
      'select * from studio_inbound_event_accept($1,$2,$3,$4::jsonb)',
      [ids.owner, token.token_id, 'order.created', '{}']
    ), /permission denied/);

    // A revoked key cannot write, and an event from another owner cannot reuse it.
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_api_token_revoke($1) as ok', [token.token_id]
    )).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.equal(await accept(ids.owner, token.token_id, 'order.shipped', {}), null);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_inbound_events'
    )).rows[0].count, 1);

    // A second owner can post, but has no endpoint and so fans out to nobody.
    await assume(db, 'authenticated', secondOwner, 'aal2');
    const secondToken = await createToken('Second events', ['events:write']);
    await assume(db, 'service_role');
    assert.equal(await accept(ids.owner, secondToken.token_id, 'order.created', {}), null);
    const other = await accept(secondOwner, secondToken.token_id, 'order.created', {});
    assert.ok(other);
    assert.equal(other.deliveries, 0);

    // Invalid type and payload are refused before storage.
    assert.equal(await accept(secondOwner, secondToken.token_id, 'Order Created', {}), null);
    assert.equal(await accept(secondOwner, secondToken.token_id, 'order.created', ['a']), null);
  } finally {
    await db.close();
  }
});

test('API event reads are owner-scoped, filterable and expose delivery outcomes', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000004';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Accepted = { event_id: string; received_at: string; deliveries: number };
    type Outcome = {
      delivery_id: string; endpoint_id: string; endpoint_label: string; status: string;
      attempts: number; last_status: number | null; last_error: string | null;
      created_at: string; updated_at: string; delivered_at: string | null;
    };
    type PageRow = {
      event_id: string; event_type: string; payload: Record<string, unknown>; source_name: string | null;
      received_at: string; deliveries: number; delivered: number; failed: number;
    };
    type ReadRow = PageRow & { outcomes: Outcome[] };
    type ListRow = PageRow & {
      source_token_name: string | null; source_hint: string | null; outcomes: Outcome[];
    };
    type Claim = { delivery_id: string; event_name: string; claim_token: string; attempt_id: string };
    const createEndpoint = async (label: string, url: string, events: string[]) => (await db.query<{ endpoint_id: string }>(
      'select * from studio_webhook_endpoint_create($1,$2,$3::text[])', [label, url, events]
    )).rows[0];
    const createToken = async (name: string, scopes: string[]) => (await db.query<{ token_id: string; token: string }>(
      'select * from studio_api_token_create($1,$2::text[])', [name, scopes]
    )).rows[0];
    const accept = async (owner: string, token: string, type: string, payload: unknown) => (await db.query<Accepted>(
      'select * from studio_inbound_event_accept($1,$2,$3,$4::jsonb)', [owner, token, type, JSON.stringify(payload)]
    )).rows[0];
    const page = async (owner: string, limit: number, type: string | null = null, since: string | null = null,
      until: string | null = null, at: string | null = null, id: string | null = null) => (await db.query<PageRow>(
      'select * from studio_api_event_page($1,$2,$3,$4,$5,$6,$7)', [owner, limit, type, since, until, at, id]
    )).rows;
    const read = async (owner: string, event: string) => (await db.query<ReadRow>(
      'select * from studio_api_event_read($1,$2)', [owner, event]
    )).rows[0] ?? null;
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;

    await assume(db, 'authenticated', ids.owner, 'aal2');
    await createEndpoint('Inbound receiver', 'https://receiver.example/inbound', ['integration.event']);
    const token = await createToken('Event reader', ['events:read', 'events:write']);
    const tokenList = (await db.query<{ scopes: string[] }>('select * from studio_api_token_list()')).rows;
    assert.deepEqual(tokenList[0].scopes, ['events:read', 'events:write']);

    await assume(db, 'service_role');
    const first = await accept(ids.owner, token.token_id, 'order.created', { order: 1 });
    const second = await accept(ids.owner, token.token_id, 'order.created', { order: 2 });
    const third = await accept(ids.owner, token.token_id, 'order.shipped', { order: 3 });
    assert.ok(first && second && third);
    await db.query(
      "update studio_inbound_events set received_at = case id when $1 then '2026-12-12T10:00:00Z'::timestamptz " +
      "when $2 then '2026-12-12T10:05:00Z'::timestamptz else '2026-12-12T10:10:00Z'::timestamptz end " +
      'where id in ($1,$2,$3)',
      [first.event_id, second.event_id, third.event_id]
    );

    const newest = await page(ids.owner, 2);
    assert.deepEqual(newest.map((row) => row.event_id), [third.event_id, second.event_id]);
    assert.equal(newest[0].deliveries, 1);
    assert.equal(newest[0].source_name, 'Event reader');
    assert.equal(newest[0].event_type, 'order.shipped');
    assert.deepEqual(newest[0].payload, { order: 3 });
    const cursorAt = new Date(newest[1].received_at).toISOString();
    const older = await page(ids.owner, 2, null, null, null, cursorAt, newest[1].event_id);
    assert.deepEqual(older.map((row) => row.event_id), [first.event_id]);

    assert.deepEqual((await page(ids.owner, 20, 'order.created')).map((row) => row.event_id), [second.event_id, first.event_id]);
    assert.deepEqual((await page(ids.owner, 20, null, '2026-12-12T10:04:00Z')).map((row) => row.event_id), [third.event_id, second.event_id]);
    assert.deepEqual((await page(ids.owner, 20, null, null, '2026-12-12T10:06:00Z')).map((row) => row.event_id), [second.event_id, first.event_id]);
    assert.deepEqual((await page(ids.owner, 20, 'order.created', '2026-12-12T10:04:00Z', '2026-12-12T10:06:00Z')).map((row) => row.event_id), [second.event_id]);
    assert.deepEqual(await page(ids.owner, 20, 'order.none'), []);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const pending = await claim();
      if (!pending) break;
      assert.equal(pending.event_name, 'integration.event');
      await db.query('select studio_webhook_record_attempt($1,$2,$3,true,200,null,false)', [
        pending.delivery_id, pending.claim_token, pending.attempt_id
      ]);
    }

    const detail = await read(ids.owner, first.event_id);
    assert.ok(detail);
    assert.equal(detail.event_type, 'order.created');
    assert.equal(detail.source_name, 'Event reader');
    assert.deepEqual(detail.payload, { order: 1 });
    assert.equal(detail.outcomes.length, 1);
    assert.equal(detail.outcomes[0].endpoint_label, 'Inbound receiver');
    assert.equal(detail.outcomes[0].status, 'delivered');
    assert.equal(detail.outcomes[0].attempts, 1);
    assert.equal(detail.outcomes[0].last_status, 200);
    assert.equal(detail.outcomes[0].last_error, null);
    assert.ok(detail.outcomes[0].created_at);
    assert.ok(detail.outcomes[0].delivered_at);

    await assume(db, 'authenticated', secondOwner, 'aal2');
    const secondToken = await createToken('Second reader', ['events:read', 'events:write']);
    await createEndpoint('Second receiver', 'https://receiver.example/second', ['integration.event']);
    await assume(db, 'service_role');
    const foreign = await accept(secondOwner, secondToken.token_id, 'order.created', { order: 9 });
    assert.ok(foreign);
    assert.equal(foreign.deliveries, 1);
    assert.equal((await page(ids.owner, 20)).some((row) => row.event_id === foreign.event_id), false);
    assert.deepEqual((await page(secondOwner, 20)).map((row) => row.event_id), [foreign.event_id]);
    assert.equal(await read(ids.owner, foreign.event_id), null);
    assert.equal(await read(secondOwner, first.event_id), null);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const listed = (await db.query<ListRow>('select * from studio_inbound_event_list(20)')).rows;
    const listedFirst = listed.find((row) => row.event_id === first.event_id);
    assert.ok(listedFirst);
    assert.equal(listedFirst.source_token_name, 'Event reader');
    assert.equal(listedFirst.source_hint, token.token.slice(0, 15));
    assert.equal(listedFirst.outcomes.length, 1);
    assert.equal(listedFirst.outcomes[0].status, 'delivered');
    await assert.rejects(() => db.query(
      'select * from studio_api_event_page($1,20,null,null,null,null,null)', [ids.owner]
    ), /permission denied/);

    await assume(db, 'anon');
    await assert.rejects(() => db.query(
      'select * from studio_api_event_read($1,$2)', [ids.owner, first.event_id]
    ), /permission denied/);
  } finally {
    await db.close();
  }
});

test('delivery redelivery is owner-scoped, queueable and keeps the attempt history', async () => {
  const db = await install();
  try {
    const secondOwner = '20000000-0000-4000-8000-000000000005';
    await db.query('insert into auth.users values ($1)', [secondOwner]);
    await db.query("insert into studio_members(user_id,role) values ($1,'owner')", [secondOwner]);
    type Accepted = { event_id: string; deliveries: number };
    type Claim = { delivery_id: string; attempt: number; attempt_id: string; claim_token: string };
    type Attempt = {
      attempt: number; status: string; http_status: number | null; error: string | null;
      started_at: string; finished_at: string | null;
    };
    type Outcome = {
      delivery_id: string; endpoint_label: string; status: string; attempts: number;
      last_status: number | null; last_error: string | null; delivered_at: string | null;
      attempt_history: Attempt[];
    };
    type ReadRow = { event_id: string; outcomes: Outcome[] };
    type Redeliver = {
      outcome: string; delivery_id: string | null; event_id: string | null; status: string | null;
      attempts: number | null; attempt_limit: number | null; next_attempt_at: string | null;
    };
    const createEndpoint = async (label: string, url: string, events: string[]) => (await db.query<{ endpoint_id: string }>(
      'select * from studio_webhook_endpoint_create($1,$2,$3::text[])', [label, url, events]
    )).rows[0];
    const createToken = async (name: string, scopes: string[]) => (await db.query<{ token_id: string }>(
      'select * from studio_api_token_create($1,$2::text[])', [name, scopes]
    )).rows[0];
    const accept = async (owner: string, token: string, type: string, payload: unknown) => (await db.query<Accepted>(
      'select * from studio_inbound_event_accept($1,$2,$3,$4::jsonb)', [owner, token, type, JSON.stringify(payload)]
    )).rows[0];
    const claim = async () => (await db.query<Claim>('select * from studio_claim_webhook_delivery()')).rows[0] ?? null;
    const record = async (item: Claim, ok: boolean, code: number) => (await db.query<{ outcome: string }>(
      'select studio_webhook_record_attempt($1,$2,$3,$4,$5,$6,false) as outcome',
      [item.delivery_id, item.claim_token, item.attempt_id, ok, code, ok ? null : `HTTP ${code}`]
    )).rows[0].outcome;
    const read = async (owner: string, event: string) => (await db.query<ReadRow>(
      'select * from studio_api_event_read($1,$2)', [owner, event]
    )).rows[0] ?? null;
    const apiRedeliver = async (owner: string, event: string, delivery: string) => (await db.query<Redeliver>(
      'select * from studio_api_delivery_redeliver($1,$2,$3)', [owner, event, delivery]
    )).rows[0];
    const deliveryId = async (event: string) => (await db.query<{ id: string }>(
      'select id from studio_webhook_deliveries where event_id=$1', [event]
    )).rows[0].id;

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const endpoint = await createEndpoint('Redeliver receiver', 'https://receiver.example/redeliver', ['integration.event']);
    const token = await createToken('Redelivery tool', ['events:write', 'events:read', 'deliveries:redeliver']);
    const scopes = (await db.query<{ scopes: string[] }>('select * from studio_api_token_list()')).rows[0].scopes;
    assert.deepEqual(scopes, ['deliveries:redeliver', 'events:read', 'events:write']);

    await assume(db, 'service_role');
    const first = await accept(ids.owner, token.token_id, 'order.created', { order: 1 });
    const second = await accept(ids.owner, token.token_id, 'order.shipped', { order: 2 });
    assert.ok(first && second);
    const firstDelivery = await deliveryId(first.event_id);
    const secondDelivery = await deliveryId(second.event_id);

    const firstAttempt = await claim();
    assert.ok(firstAttempt);
    assert.equal(firstAttempt.delivery_id, firstDelivery);
    assert.equal(await record(firstAttempt, false, 500), 'failed');
    const secondAttempt = await claim();
    assert.ok(secondAttempt);
    assert.equal(secondAttempt.delivery_id, secondDelivery);
    assert.equal(await record(secondAttempt, true, 200), 'delivered');

    let detail = await read(ids.owner, first.event_id);
    assert.ok(detail);
    assert.equal(detail.outcomes.length, 1);
    assert.equal(detail.outcomes[0].status, 'failed');
    assert.equal(detail.outcomes[0].attempts, 1);
    assert.equal(detail.outcomes[0].last_status, 500);
    assert.equal(detail.outcomes[0].attempt_history.length, 1);
    assert.equal(detail.outcomes[0].attempt_history[0].attempt, 1);
    assert.equal(detail.outcomes[0].attempt_history[0].http_status, 500);
    assert.ok(detail.outcomes[0].attempt_history[0].finished_at);

    const queued = await apiRedeliver(ids.owner, first.event_id, firstDelivery);
    assert.equal(queued.outcome, 'ok');
    assert.equal(queued.status, 'queued');
    assert.equal(queued.attempts, 1);
    assert.equal(queued.attempt_limit, 4);
    assert.ok(queued.next_attempt_at);

    const retry = await claim();
    assert.ok(retry);
    assert.equal(retry.delivery_id, firstDelivery);
    assert.equal(retry.attempt, 2);
    assert.equal(await record(retry, true, 200), 'delivered');

    detail = await read(ids.owner, first.event_id);
    assert.ok(detail);
    assert.equal(detail.outcomes[0].status, 'delivered');
    assert.equal(detail.outcomes[0].attempts, 2);
    assert.equal(detail.outcomes[0].last_status, 200);
    assert.equal(detail.outcomes[0].last_error, null);
    assert.equal(detail.outcomes[0].attempt_history.length, 2);
    assert.equal(detail.outcomes[0].attempt_history[0].status, 'failed');
    assert.equal(detail.outcomes[0].attempt_history[0].http_status, 500);
    assert.equal(detail.outcomes[0].attempt_history[1].status, 'delivered');
    assert.equal(detail.outcomes[0].attempt_history[1].http_status, 200);
    assert.ok(detail.outcomes[0].attempt_history[1].finished_at);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const listed = (await db.query<ReadRow>('select * from studio_inbound_event_list(20)')).rows;
    const listedFirst = listed.find((row) => row.event_id === first.event_id);
    assert.ok(listedFirst);
    assert.equal(listedFirst.outcomes[0].attempt_history.length, 2);
    const ownerQueued = (await db.query<{ outcome: string }>(
      'select studio_inbound_event_delivery_redeliver($1,$2) as outcome', [second.event_id, secondDelivery]
    )).rows[0];
    assert.deepEqual(ownerQueued, { outcome: 'queued' });

    await assume(db, 'service_role');
    assert.equal((await apiRedeliver(ids.owner, second.event_id, firstDelivery)).outcome, 'mismatch');
    assert.equal((await apiRedeliver(ids.owner, '40000000-0000-4000-8000-000000000099', firstDelivery)).outcome, 'missing_event');
    assert.equal((await apiRedeliver(ids.owner, first.event_id, '40000000-0000-4000-8000-000000000098')).outcome, 'missing_delivery');

    await assume(db, 'authenticated', secondOwner, 'aal2');
    const secondToken = await createToken('Second redelivery tool', ['events:write', 'deliveries:redeliver']);
    await assume(db, 'service_role');
    const foreign = await accept(secondOwner, secondToken.token_id, 'order.created', { order: 9 });
    assert.ok(foreign);
    assert.equal((await apiRedeliver(secondOwner, first.event_id, firstDelivery)).outcome, 'missing_event');
    assert.equal((await apiRedeliver(secondOwner, foreign.event_id, firstDelivery)).outcome, 'missing_delivery');

    const busy = await claim();
    assert.ok(busy);
    assert.equal(busy.delivery_id, secondDelivery);
    assert.equal((await apiRedeliver(ids.owner, second.event_id, secondDelivery)).outcome, 'busy');
    assert.equal(await record(busy, true, 200), 'delivered');

    await db.query('update studio_webhook_endpoints set enabled=false where id=$1', [endpoint.endpoint_id]);
    assert.equal((await apiRedeliver(ids.owner, first.event_id, firstDelivery)).outcome, 'inactive');
    await db.query('update studio_webhook_endpoints set enabled=true where id=$1', [endpoint.endpoint_id]);

    await db.query('update studio_webhook_deliveries set attempts=8, attempt_limit=8 where id=$1', [firstDelivery]);
    assert.equal((await apiRedeliver(ids.owner, first.event_id, firstDelivery)).outcome, 'limit');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(() => db.query(
      'select * from studio_api_delivery_redeliver($1,$2,$3)', [ids.owner, first.event_id, firstDelivery]
    ), /permission denied/);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query<{ outcome: string }>(
      'select studio_inbound_event_delivery_redeliver($1,$2) as outcome', [second.event_id, secondDelivery]
    )).rows[0], { outcome: 'denied' });
    await assume(db, 'anon');
    await assert.rejects(() => db.query(
      'select studio_inbound_event_delivery_redeliver($1,$2)', [second.event_id, secondDelivery]
    ), /permission denied/);
  } finally {
    await db.close();
  }
});

test('staff submit expenses and only owners see and settle the ledger', async () => {
  const db = await install();
  const staff2 = '10000000-0000-4000-8000-000000000004';
  try {
    await db.query('insert into auth.users(id) values ($1)', [staff2]);
    await assume(db, 'service_role');
    const project = (await db.query<{ id: string }>(
      "insert into studio_projects(title, project_type) values ('Finance project', 'Residential') returning id"
    )).rows[0].id;
    const otherProject = (await db.query<{ id: string }>(
      "insert into studio_projects(title, project_type) values ('Other project', 'Commercial') returning id"
    )).rows[0].id;
    const item = (await db.query<{ id: string }>(
      "insert into studio_sourcing_items(project_id, room, title, url) values ($1, 'Office', 'Oak chair', 'https://example.com/chair') returning id",
      [project]
    )).rows[0].id;
    await db.query("insert into studio_members(user_id, role) values ($1, 'staff')", [staff2]);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const unapproved = await db.query<{ id: string | null }>(
      "select studio_submit_expense($1::uuid, $2::uuid, null::uuid, 'Fabric house', 'INV-before', 'materials', '2020-01-01'::date, 12000, 2000, 'invoiced', null, null) as id",
      [project, item]
    );
    assert.equal(unapproved.rows[0].id, null);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ approved: boolean }>(
      "select studio_sourcing_studio_decide($1,$2,1,'approved') as approved", [project, item]
    )).rows[0].approved, true);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const first = (await db.query<{ id: string | null }>(
      "select studio_submit_expense($1::uuid, $2::uuid, null::uuid, 'Fabric house', 'INV-1', 'materials', '2020-01-01'::date, 12000, 2000, 'invoiced', 'https://example.com/receipt', 'Living room') as id",
      [project, item]
    )).rows[0].id;
    assert.ok(first);
    const mismatch = (await db.query<{ id: string | null }>(
      "select studio_submit_expense($1::uuid, $2::uuid, null::uuid, 'Fabric house', 'INV-2', 'materials', '2020-01-01'::date, 12000, 2000, 'invoiced', null, null) as id",
      [otherProject, item]
    )).rows[0].id;
    assert.equal(mismatch, null);

    assert.equal((await db.query('select id from studio_expenses')).rows.length, 1);
    await assert.rejects(() => db.query(
      "insert into studio_expenses(supplier, reference, category, document_date, amount_pence) values ('Direct', 'INV-X', 'other', '2020-01-01', 100)"
    ), /permission denied/);

    // A disabled member with a live AAL2 session loses access to their rows.
    await assume(db, 'service_role');
    await db.query('update studio_members set enabled=false where user_id=$1', [ids.staff]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_expenses')).rows.length, 0);
    await assume(db, 'service_role');
    await db.query('update studio_members set enabled=true where user_id=$1', [ids.staff]);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select id from studio_expenses')).rows.length, 1);
    await assume(db, 'authenticated', staff2, 'aal2');
    assert.equal((await db.query('select id from studio_expenses')).rows.length, 0);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query<{ paid: boolean }>(
      "select studio_expense_mark_paid($1::uuid, 1, '2020-01-02'::date) as paid", [first]
    )).rows[0], { paid: false });
    assert.deepEqual((await db.query<{ voided: boolean }>(
      "select studio_expense_void($1::uuid, 1, 'Not mine to void') as voided", [first]
    )).rows[0], { voided: false });

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ paid: boolean }>(
      "select studio_expense_mark_paid($1::uuid, 1, '2020-01-02'::date) as paid", [first]
    )).rows[0], { paid: true });
    let state = (await db.query<{ status: string; paid_on: string; version: number }>(
      'select status, paid_on::text, version from studio_expenses where id=$1', [first]
    )).rows[0];
    assert.deepEqual(state, { status: 'paid', paid_on: '2020-01-02', version: 2 });

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const second = (await db.query<{ id: string | null }>(
      "select studio_submit_expense(null::uuid, null::uuid, null::uuid, 'Courier', 'INV-3', 'delivery', '2020-01-15'::date, 5000, 0, 'committed', null, null) as id"
    )).rows[0].id;
    assert.ok(second);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ invoiced: boolean }>(
      "select studio_expense_mark_invoiced($1::uuid, 1, '2020-02-01'::date) as invoiced", [second]
    )).rows[0], { invoiced: true });
    assert.deepEqual((await db.query<{ paid: boolean }>(
      "select studio_expense_mark_paid($1::uuid, 2, '2020-02-02'::date) as paid", [second]
    )).rows[0], { paid: true });
    state = (await db.query<{ status: string; paid_on: string; version: number }>(
      'select status, paid_on::text, version from studio_expenses where id=$1', [second]
    )).rows[0];
    assert.deepEqual(state, { status: 'paid', paid_on: '2020-02-02', version: 3 });

    assert.deepEqual((await db.query<{ voided: boolean }>(
      "select studio_expense_void($1::uuid, 2, 'Duplicate invoice') as voided", [first]
    )).rows[0], { voided: true });
    const voided = (await db.query<{ voided_at: string | null; void_reason: string; version: number }>(
      'select voided_at::text, void_reason, version from studio_expenses where id=$1', [first]
    )).rows[0];
    assert.ok(voided.voided_at);
    assert.equal(voided.void_reason, 'Duplicate invoice');
    assert.equal(voided.version, 3);

    await assume(db, 'anon');
    await assert.rejects(() => db.query('select id from studio_expenses'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('procurement scheduling keeps staff edits and owner voiding inside the database policy', async () => {
  const db = await install();
  const tokenHash = createHash('sha256').update('procurement-token').digest('hex');
  try {
    await assume(db, 'service_role');
    const project = (await db.query<{ id: string }>(
      "insert into studio_projects(title, project_type) values ('Procurement project', 'Residential') returning id"
    )).rows[0].id;
    const otherProject = (await db.query<{ id: string }>(
      "insert into studio_projects(title, project_type) values ('Other procurement project', 'Commercial') returning id"
    )).rows[0].id;
    const decision = (await db.query<{ id: string }>(
      "insert into studio_project_decisions(project_id,title,detail,kind,status,outcome_evidence,outcome_on,resolved_at) values ($1,'Oak finish','Approved oak sample','design','approved','Client email 1 Dec','2026-12-01',now()) returning id",
      [project]
    )).rows[0].id;
    const item = (await db.query<{ id: string }>(
      "insert into studio_sourcing_items(project_id,room,title,url,quantity,finish,needed_on,expected_on,decision_id) values ($1,'Living room','Oak chair','https://example.com/chair',2,'Natural oak','2026-12-20','2026-12-18',$2) returning id",
      [project, decision]
    )).rows[0].id;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ decided: boolean }>(
      "select studio_sourcing_studio_decide($1,$2,1,'approved') as decided", [project, item]
    )).rows[0].decided, true);
    await db.query("update studio_sourcing_items set status='ordered', order_ref='PO-1', committed_on='2026-12-01' where id=$1", [item]);
    await assert.rejects(db.query("update studio_sourcing_items set quantity=3, finish='Walnut' where id=$1", [item]), /keep their original terms/);
    assert.equal((await db.query(
      "update studio_sourcing_items set needed_on='2026-12-22', expected_on='2026-12-20', delivery_confirmed_on='2026-12-11', status='delivered', updated_at=now() where id=$1 returning id",
      [item]
    )).rows.length, 1);
    await assert.rejects(() => db.query(
      "update studio_sourcing_items set voided_at=now(), voided_by=$1, void_reason='Mistake' where id=$2",
      [ids.staff, item]
    ), /permission denied/);
    assert.deepEqual((await db.query<{ voided: boolean }>(
      "select studio_void_sourcing_item($1,'Mistake') as voided", [item]
    )).rows[0], { voided: false });

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ voided: boolean }>(
      "select studio_void_sourcing_item($1,'Mistake') as voided", [item]
    )).rows[0], { voided: true });
    assert.deepEqual((await db.query<{ voided: boolean }>(
      "select studio_void_sourcing_item($1,'Again') as voided", [item]
    )).rows[0], { voided: false });
    assert.equal((await db.query("select id from studio_sourcing_items where voided_at is not null")).rows.length, 1);

    await assume(db, 'service_role');
    await db.query('update studio_members set enabled=false where user_id=$1', [ids.staff]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_sourcing_items')).rows.length, 0);
    await assert.rejects(() => db.query(
      "insert into studio_sourcing_items(project_id,room,title,url) values ($1,'Office','Disabled insert','https://example.com/disabled')",
      [project]
    ), /row-level security|permission denied/);
    assert.equal((await db.query(
      "update studio_sourcing_items set quantity=4 where id=$1 returning id", [item]
    )).rows.length, 0);

    await assume(db, 'service_role');
    await db.query('update studio_members set enabled=true where user_id=$1', [ids.staff]);
    await db.query('delete from studio_members where user_id=$1', [ids.staff]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query('select id from studio_sourcing_items')).rows.length, 0);
    await assert.rejects(() => db.query(
      "insert into studio_sourcing_items(project_id,room,title,url) values ($1,'Office','Removed insert','https://example.com/removed')",
      [project]
    ), /row-level security|permission denied/);
    assert.equal((await db.query(
      "update studio_sourcing_items set quantity=4 where id=$1 returning id", [item]
    )).rows.length, 0);

    await assume(db, 'service_role');
    await db.query("insert into studio_members(user_id, role) values ($1, 'staff')", [ids.staff]);
    const sample = (await db.query<{ id: string }>(
      "insert into studio_sourcing_items(project_id,room,title,url,status,quantity,finish,needed_on) values ($1,'Living room','Linen lamp','https://example.com/lamp','sample_ordered',1,'Linen','2026-12-24') returning id",
      [project]
    )).rows[0].id;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    await assert.rejects(() => db.query(
      "insert into studio_sourcing_links(project_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')",
      [project, 'staff-link']
    ), /row-level security|permission denied/);
    const staffItem = (await db.query<{ id: string }>(
      "insert into studio_sourcing_items(project_id,room,title,url,quantity,finish,needed_on,decision_id) values ($1,'Office','Desk','https://example.com/desk',2,'Oak','2026-12-30',$2) returning id",
      [project, decision]
    )).rows[0].id;
    assert.ok(staffItem);
    await assert.rejects(() => db.query(
      "insert into studio_sourcing_items(project_id,room,title,url,voided_at,voided_by,void_reason) values ($1,'Office','Bad','https://example.com/bad',now(),$2,'x')",
      [project, ids.staff]
    ), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    await db.query(
      "insert into studio_sourcing_links(project_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')",
      [project, tokenHash]
    );

    await assume(db, 'service_role');
    const board = (await db.query<{ items: unknown }>(
      'select items from studio_sourcing_board($1)', [tokenHash]
    )).rows[0];
    const boardItems = (typeof board.items === 'string' ? JSON.parse(board.items) : board.items) as {
      id: string; quantity: number; finish: string | null; [key: string]: unknown;
    }[];
    assert.deepEqual(boardItems.map((row) => row.id).sort(), [sample, staffItem].sort());
    const publicSample = boardItems.find((row) => row.id === sample);
    assert.ok(publicSample);
    assert.equal(publicSample.quantity, 1);
    assert.equal(publicSample.finish, 'Linen');
    for (const key of ['order_ref', 'decision_id', 'expected_on', 'committed_on',
      'delivery_confirmed_on', 'voided_at', 'voided_by', 'void_reason']) {
      assert.equal(Object.hasOwn(publicSample, key), false, `public board omits ${key}`);
    }
    assert.deepEqual((await db.query<{ decided: boolean }>(
      "select studio_sourcing_decide($1,$2,'approved','Client','Looks good',1) as decided", [tokenHash, sample]
    )).rows[0], { decided: true });
    assert.deepEqual((await db.query<{ decided: boolean }>(
      "select studio_sourcing_decide($1,$2,'approved','Client','No',1) as decided", [tokenHash, item]
    )).rows[0], { decided: false });

    const voidedProposed = (await db.query<{ id: string }>(
      "insert into studio_sourcing_items(project_id,room,title,url,status) values ($1,'Office','Voided proposal','https://example.com/voided','proposed') returning id",
      [project]
    )).rows[0].id;
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query<{ voided: boolean }>(
      "select studio_void_sourcing_item($1,'Wrong room') as voided", [voidedProposed]
    )).rows[0], { voided: true });
    await assume(db, 'service_role');
    assert.deepEqual((await db.query<{ decided: boolean }>(
      "select studio_sourcing_decide($1,$2,'approved','Client','No',1) as decided", [tokenHash, voidedProposed]
    )).rows[0], { decided: false });

    await assert.rejects(() => db.query(
      "insert into studio_sourcing_items(project_id,room,title,url,decision_id) values ($1,'Office','Wrong decision','https://example.com/wrong',$2)",
      [otherProject, decision]
    ), /foreign key/);
  } finally {
    await db.close();
  }
});

test('agents hand work through Robin Banks and a direct hop needs an audited exception', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const addTask = async (title: string, agent: string, status = 'review', result: string | null = null) =>
      (await db.query<{ id: string }>(
        'insert into studio_tasks(title,detail,lane,agent,status,result) values ($1,$2,$3,$4,$5,$6) returning id',
        [title, `Original brief for ${title}.`, 'Home', agent, status, result]
      )).rows[0].id;
    const pam = await addTask('Ella Vator brief', 'pam', 'review', 'Ella Vator reviewed the brief.');
    const directSource = await addTask('Direct brief', 'pam');
    const oscar = await addTask('Finance question', 'oscar', 'review', 'Owner-only finance result.');
    const workerClaim = '11111111-1111-4111-8111-111111111111';
    const worker = (await db.query<{ id: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status,result,attempts,claim_token,claimed_at) values ('Worker brief','Process this brief.','Studio','pam','running','Saved result',1,$1,now()) returning id",
      [workerClaim]
    )).rows[0].id;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const first = (await db.query<{ task: string | null }>(
      "select studio_send_handoff($1,'michael','Review the measurements','Please check the measured plan before Holly Daze prices the room.',$2::jsonb,null) as task",
      [pam, JSON.stringify({ room: 'Main bedroom', width_mm: 3200 })]
    )).rows[0].task;
    assert.match(first ?? '', /^[0-9a-f-]{36}$/);
    const firstRow = (await db.query<{
      hop: number; from_agent: string; to_agent: string; status: string; exception_reason: string | null;
      sensitive: boolean; chain_id: string; parent_id: string | null; task_id: string; room: string;
    }>(
      'select hop,from_agent,to_agent,status,exception_reason,sensitive,chain_id,parent_id,task_id,payload->>\'room\' as room '
        + 'from studio_handoffs where task_id=$1', [first]
    )).rows[0];
    assert.deepEqual({
      hop: firstRow.hop, from: firstRow.from_agent, to: firstRow.to_agent, status: firstRow.status,
      reason: firstRow.exception_reason, sensitive: firstRow.sensitive, parent: firstRow.parent_id, room: firstRow.room
    }, { hop: 1, from: 'pam', to: 'michael', status: 'queued', reason: null, sensitive: false, parent: null, room: 'Main bedroom' });
    const created = (await db.query<{ agent: string; status: string; source_ref: string; owner_only: boolean; detail: string }>(
      'select agent,status,source_ref,owner_only,detail from studio_tasks where id=$1', [first]
    )).rows[0];
    assert.equal(created.agent, 'michael');
    assert.equal(created.status, 'queued');
    assert.equal(created.source_ref, 'handoff');
    assert.equal(created.owner_only, false);
    assert.match(created.detail, /Please check the measured plan/);
    assert.match(created.detail, /"width_mm": 3200/);
    assert.match(created.detail, /Ella Vator reviewed the brief/);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_task_handoffs($1)', [pam]
    )).rows[0].count, 1);

    assert.equal((await db.query<{ task: string | null }>(
      "select studio_send_handoff($1,'michael','Again','Duplicate.', '{}'::jsonb,null) as task", [pam]
    )).rows[0].task, null);
    assert.equal((await db.query<{ task: string | null }>(
      "select studio_send_handoff($1,'meredith','No reason','Direct without a reason.','{}'::jsonb,null) as task", [directSource]
    )).rows[0].task, null);
    const directTask = (await db.query<{ task: string }>(
      "select studio_send_handoff($1,'meredith','Measured plan','Holly Daze owns the measured plan and must price the joinery.','{}'::jsonb,'Holly Daze owns the measured plan and the supplier quote.') as task",
      [directSource]
    )).rows[0].task;
    const directRow = (await db.query<{
      hop: number; chain_id: string; exception_reason: string; sensitive: boolean;
    }>('select hop,chain_id,exception_reason,sensitive from studio_handoffs where task_id=$1', [directTask])).rows[0];
    assert.equal(directRow.hop, 1);
    assert.equal(directRow.exception_reason, 'Holly Daze owns the measured plan and the supplier quote.');
    assert.equal(directRow.sensitive, false);

    const second = (await db.query<{ task: string }>(
      "select studio_send_handoff($1,'michael','Escalate the quote','Send the quote decision to Robin Banks for the studio review.','{}'::jsonb,null) as task",
      [directTask]
    )).rows[0].task;
    const secondRow = (await db.query<{ hop: number; chain_id: string; parent_id: string }>(
      'select hop,chain_id,parent_id from studio_handoffs where task_id=$1', [second]
    )).rows[0];
    assert.equal(secondRow.hop, 2);
    assert.equal(secondRow.chain_id, directRow.chain_id);
    assert.ok(secondRow.parent_id);

    assert.equal((await db.query<{ task: string | null }>(
      "select studio_send_handoff($1,'michael','Finance','Staff cannot send finance work.','{}'::jsonb,null) as task", [oscar]
    )).rows[0].task, null);
    await assert.rejects(db.query(
      "insert into studio_handoffs(chain_id,from_agent,to_agent,subject,message,payload) values (gen_random_uuid(),'pam','michael','Direct','Not allowed','{}'::jsonb)"
    ), /permission denied/);
    await assert.rejects(db.query(
      'select studio_worker_handoff($1,$2,$3,$4,$5,$6::jsonb,$7)',
      [worker, workerClaim, 'michael', 'Worker', 'Worker message', '{}', null]
    ), /permission denied/);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_handoffs')).rows[0].count, 3);

    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_handoffs'));

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const financeTask = (await db.query<{ task: string }>(
      "select studio_send_handoff($1,'michael','Finance review','Robin Banks, review the supplier invoice before I approve payment.',$2::jsonb,'Keep the supplier invoice ownership with the owner.') as task",
      [oscar, JSON.stringify({ supplier: 'Sample Supplier', amount_pence: 48000 })]
    )).rows[0].task;
    const financeRow = (await db.query<{ sensitive: boolean; from_agent: string; to_agent: string }>(
      'select sensitive,from_agent,to_agent from studio_handoffs where task_id=$1', [financeTask]
    )).rows[0];
    assert.deepEqual(financeRow, { sensitive: true, from_agent: 'oscar', to_agent: 'michael' });
    assert.equal((await db.query<{ owner_only: boolean }>(
      'select owner_only from studio_tasks where id=$1', [financeTask]
    )).rows[0].owner_only, true);

    const financeNext = (await db.query<{ task: string }>(
      "select studio_send_handoff($1,'pam','Finance follow-up','Ella Vator, prepare the owner-approved supplier note.','{}'::jsonb,null) as task",
      [financeTask]
    )).rows[0].task;
    assert.equal((await db.query<{ sensitive: boolean }>(
      'select sensitive from studio_handoffs where task_id=$1', [financeNext]
    )).rows[0].sensitive, true);
    assert.equal((await db.query<{ owner_only: boolean }>(
      'select owner_only from studio_tasks where id=$1', [financeNext]
    )).rows[0].owner_only, true);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_handoffs')).rows[0].count, 5);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_task_handoffs($1)', [financeTask]
    )).rows[0].count, 2);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_tasks where id in ($1,$2)', [financeTask, financeNext]
    )).rows[0].count, 0);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_handoffs')).rows[0].count, 3);
    assert.equal((await db.query<{ task: string | null }>(
      "select studio_send_handoff($1,'meredith','Leak','Staff must not route this.','{}'::jsonb,'This must not be allowed at all.') as task", [financeTask]
    )).rows[0].task, null);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_task($1,'manual') as ok", [financeTask]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_modify_task($1,'assign','{\"agent\":\"pam\"}'::jsonb) as ok", [financeTask]
    )).rows[0].ok, false);

    await assume(db, 'service_role');
    await db.query("update studio_tasks set status='review' where id=$1", [worker]);
    assert.equal((await db.query<{ task: string | null }>(
      'select studio_worker_handoff($1,$2,$3,$4,$5,$6::jsonb,$7) as task',
      [worker, workerClaim, 'michael', 'Worker handoff', 'The draft is ready for Robin Banks.', '{}', null]
    )).rows[0].task !== null, true);
    assert.equal((await db.query<{ task: string | null }>(
      'select studio_worker_handoff($1,$2,$3,$4,$5,$6::jsonb,$7) as task',
      [worker, '22222222-2222-4222-8222-222222222222', 'michael', 'Wrong claim', 'Not allowed.', '{}', null]
    )).rows[0].task, null);

    const financeClaim = '33333333-3333-4333-8333-333333333333';
    await db.query("update studio_tasks set status='running',claim_token=$2 where id=$1", [financeTask, financeClaim]);
    assert.equal((await db.query<{ task: string | null }>(
      'select studio_worker_handoff($1,$2,$3,$4,$5,$6::jsonb,$7) as task',
      [financeTask, financeClaim, 'pam', 'Finance automatic', 'Must stay with the owner.', '{}', null]
    )).rows[0].task, null);

    const firstHandoff = (await db.query<{ id: string; chain_id: string }>(
      'select id,chain_id from studio_handoffs where task_id=$1', [first]
    )).rows[0];
    await db.query("update studio_tasks set status='done' where id=$1", [first]);
    const completed = (await db.query<{ status: string; completed_at: string | Date | null }>(
      'select status,completed_at from studio_handoffs where task_id=$1', [first]
    )).rows[0];
    assert.equal(completed.status, 'completed');
    assert.ok(completed.completed_at);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const followUp = (await db.query<{ task: string }>(
      "select studio_send_handoff($1,'meredith','Follow-up','Holly Daze now owns the revised supplier comparison.','{}'::jsonb,'Holly Daze owns the revised supplier comparison and quote.') as task",
      [pam]
    )).rows[0].task;
    const followUpRow = (await db.query<{ hop: number; chain_id: string; parent_id: string }>(
      'select hop,chain_id,parent_id from studio_handoffs where task_id=$1', [followUp]
    )).rows[0];
    assert.equal(followUpRow.hop, 2);
    assert.equal(followUpRow.chain_id, firstHandoff.chain_id);
    assert.equal(followUpRow.parent_id, firstHandoff.id);
  } finally {
    await db.close();
  }
});

test('a task question waits with Robin Banks and returns to the desk with the answer', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const task = (await db.query<{ id: string }>(
      "insert into studio_tasks(title,detail,lane,agent,status,result) values ('Bedroom brief','Confirm the ceiling height before the layout check.','Home','pam','review','Ella Vator checked the plan.') returning id"
    )).rows[0].id;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const question = 'What is the finished ceiling height in the main bedroom?';
    const questionId = (await db.query<{ question: string | null }>(
      'select studio_raise_task_question($1,$2) as question', [task, question]
    )).rows[0].question;
    assert.match(questionId ?? '', /^[0-9a-f-]{36}$/);
    const waiting = (await db.query<{
      task_id: string; asked_by: string; question: string; status: string; answer: string | null;
    }>('select task_id,asked_by,question,status,answer from studio_task_questions where id=$1', [questionId])).rows[0];
    assert.deepEqual(waiting, { task_id: task, asked_by: 'pam', question, status: 'waiting', answer: null });
    assert.deepEqual((await db.query<{ agent: string; status: string }>(
      'select agent,status from studio_tasks where id=$1', [task]
    )).rows[0], { agent: 'pam', status: 'review' });
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_handoffs where source_task_id=$1', [task]
    )).rows[0].count, 0);
    assert.equal((await db.query<{ question: string | null }>(
      'select studio_raise_task_question($1,$2) as question', [task, 'A second question while the first is open.' ]
    )).rows[0].question, null);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_answer_task_question($1,$2) as ok', [questionId, 'A staff member must not answer.' ]
    )).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_task($1,'close') as ok", [task]
    )).rows[0].ok, false);
    // A draft would put the task back in the queue, so it must be refused too.
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_task($1,'draft') as ok", [task]
    )).rows[0].ok, false);
    assert.deepEqual((await db.query<{ agent: string; status: string }>(
      'select agent,status from studio_tasks where id=$1', [task]
    )).rows[0], { agent: 'pam', status: 'review' });
    // Documentation work must not start from a task that is still waiting.
    assert.equal((await db.query<{ task: string | null }>(
      'select studio_queue_document_task($1) as task', [task]
    )).rows[0].task, null);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from studio_tasks where source_ref='knowledge'"
    )).rows[0].count, 0);
    assert.deepEqual((await db.query<{
      task_title: string; task_agent: string; task_status: string; question: string;
    }>('select task_title,task_agent,task_status,question from studio_waiting_task_questions()')).rows,
    [{ task_title: 'Bedroom brief', task_agent: 'pam', task_status: 'review', question }]);
    const latest = (await db.query<{ question: string }>(
      'select question from studio_task_questions_latest where task_id=$1', [task]
    )).rows[0];
    assert.equal(latest.question, question);
    assert.equal((await db.query<{ task: string | null }>(
      "select studio_send_handoff($1,'michael','Blocked handoff','The task cannot move while Robin Banks has the question.','{}'::jsonb,null) as task",
      [task]
    )).rows[0].task, null);
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_handoffs where source_task_id=$1', [task]
    )).rows[0].count, 0);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    // The template send path and a crafted outbox insert must both refuse.
    const tpl = (await db.query<{ tpl: string }>(
      'select studio_create_email_template($1,$2,$3,$4,$5) as tpl',
      ['Reply while waiting', 'enquiry_reply', 'Hello', 'Body', 'A template for the waiting test.']
    )).rows[0].tpl;
    await db.query("select studio_review_email_template($1,1,'approve','Checked') as ok", [tpl]);
    assert.equal((await db.query<{ id: string | null }>(
      "select studio_queue_template_mail($1,$2,'client@example.com','{}'::jsonb) as id", [task, tpl]
    )).rows[0].id, null);
    await assert.rejects(
      db.query(
        "insert into studio_outbox(task_id,recipient,subject,body) values ($1,'client@example.com','Check','Body')",
        [task]
      ),
      /row-level security/
    );
    // A failed email on the paused task must not be retried either.
    await assume(db, 'service_role');
    const mail = (await db.query<{ id: string }>(
      "insert into studio_outbox(task_id,recipient,subject,body,approved_by,status,failure_reason) values ($1,'client@example.com','Failed','Body',$2,'attention','Provider refused.') returning id",
      [task, ids.owner]
    )).rows[0].id;
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query('select * from studio_retryable_mail()')).rows, []);
    assert.deepEqual((await db.query('select * from studio_retry_mail($1)', [mail])).rows, []);
    // The worker must not claim the approved mail while the task waits.
    await assume(db, 'service_role');
    await db.query("update studio_outbox set status='queued', failure_reason=null, approved_at=now() where id=$1", [mail]);
    assert.deepEqual((await db.query('select * from studio_claim_mail()')).rows, []);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    const seen = (await db.query<{
      question: string; task_title: string; task_agent: string;
    }>(`select q.question,t.title as task_title,t.agent as task_agent
      from studio_task_questions q join studio_tasks t on t.id=q.task_id where q.id=$1`, [questionId])).rows[0];
    assert.deepEqual(seen, { question, task_title: 'Bedroom brief', task_agent: 'pam' });
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_answer_task_question($1,$2) as ok', [questionId, 'Use the measured height of 2.4 metres from the plan.' ]
    )).rows[0].ok, true);
    const answered = (await db.query<{
      status: string; answer: string; answered_by: string; answered_at: string;
    }>('select status,answer,answered_by,answered_at from studio_task_questions where id=$1', [questionId])).rows[0];
    assert.equal(answered.status, 'answered');
    assert.equal(answered.answer, 'Use the measured height of 2.4 metres from the plan.');
    assert.equal(answered.answered_by, ids.owner);
    assert.ok(answered.answered_at);
    await assume(db, 'service_role');
    await db.query("update studio_outbox set status='attention' where id=$1", [mail]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select * from studio_retryable_mail()')).rows.length, 1);
    await assume(db, 'service_role');
    await db.query("update studio_outbox set status='queued', failure_reason=null, approved_at=now() where id=$1", [mail]);
    assert.equal((await db.query('select * from studio_claim_mail()')).rows.length, 1);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_answer_task_question($1,$2) as ok', [questionId, 'A second answer.' ]
    )).rows[0].ok, false);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    const back = (await db.query<{
      agent: string; status: string; question: string; answer: string;
    }>(`select t.agent,t.status,q.question,q.answer
      from studio_tasks t join studio_task_questions q on q.task_id=t.id where q.id=$1`, [questionId])).rows[0];
    assert.deepEqual(back, {
      agent: 'pam', status: 'review', question,
      answer: 'Use the measured height of 2.4 metres from the plan.'
    });
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_handoffs where source_task_id=$1', [task]
    )).rows[0].count, 0);
    assert.deepEqual((await db.query('select * from studio_waiting_task_questions()')).rows, []);
    // The claimed test mail must not block the close.
    await assume(db, 'service_role');
    await db.query('delete from studio_outbox where task_id=$1', [task]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_review_task($1,'close') as ok", [task]
    )).rows[0].ok, true);
  } finally {
    await db.close();
  }
});

test('the latest task question view keeps a waiting question beyond a page cap', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    await db.query(`
      insert into studio_tasks(title,detail,lane,agent,status)
      select 'Question task ' || i, 'A task for the question view test.', 'Home', 'pam', 'review'
      from generate_series(1,205) as i
    `);
    await db.query(`
      insert into studio_task_questions(task_id,asked_by,question,asked_at)
      select id, 'pam', 'Which fact is missing on this task?',
        now() - (row_number() over (order by title)) * interval '1 minute'
      from studio_tasks
    `);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_task_questions_latest'
    )).rows[0].count, 205);
    const oldest = (await db.query<{ task_id: string; question: string }>(
      'select task_id,question from studio_task_questions_latest order by asked_at limit 1'
    )).rows[0];
    assert.equal(oldest.question, 'Which fact is missing on this task?');
    assert.match(oldest.task_id, /^[0-9a-f-]{36}$/);
    // The owner list reads every waiting question, not the newest page of tasks.
    assert.equal((await db.query<{ count: number }>(
      'select count(*)::int as count from studio_waiting_task_questions()'
    )).rows[0].count, 205);
  } finally {
    await db.close();
  }
});

test('a social campaign plan is owner-only and keeps its exact copy', async () => {
  const db = await install();
  try {
    const plan = {
      title: 'Plan before palette',
      posts: [{ id: 'w1-instagram' }, { id: 'w2-instagram' }],
      streams: [{ id: 'instagram', label: 'Instagram' }]
    };
    const save = async (
      channels: string[], starts = '2026-12-15', ends = '2026-12-28', weeks = 2,
      posts = 2, angle = 'process', goal = 'Book three January consultations', title = 'Plan before palette'
    ) => (await db.query<{ id: string | null }>(
      `select studio_save_social_plan($1::text,$2::text,$3::text,$4::text,$5::text[],$6::date,$7::date,$8::smallint,$9::jsonb,$10::jsonb) as id`,
      [title, goal, null, angle, channels, starts, ends, weeks,
        JSON.stringify({ ...plan, posts: Array.from({ length: posts }, (_, index) => ({ id: `p${index + 1}` })) }), null]
    )).rows[0]?.id ?? null;

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.equal(await save(['instagram']), null);
    assert.equal((await db.query('select id from studio_social_plans')).rows.length, 0);

    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_social_plans'), /permission denied/);
    await assert.rejects(db.query(
      `select studio_save_social_plan('Plan before palette','Book three January consultations',null,'process',$1::text[],'2026-12-15'::date,'2026-12-28'::date,2::smallint,$2::jsonb,null)`,
      [['instagram'], JSON.stringify(plan)]
    ), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const id = await save(['instagram']);
    assert.match(id ?? '', /^[0-9a-f-]{36}$/);
    const row = (await db.query<{
      title: string; channels: string[]; weeks: number; post_count: number;
      starts_on: string | Date; ends_on: string | Date; plan: { posts: { id: string }[] };
    }>('select title,channels,weeks,post_count,starts_on,ends_on,plan from studio_social_plans where id=$1', [id])).rows[0];
    assert.equal(row.title, 'Plan before palette');
    assert.deepEqual(row.channels, ['instagram']);
    assert.equal(row.weeks, 2);
    assert.equal(row.post_count, 2);
    assert.equal(row.plan.posts.length, 2);
    assert.equal(new Date(row.starts_on).toISOString().slice(0, 10), '2026-12-15');
    assert.equal(new Date(row.ends_on).toISOString().slice(0, 10), '2026-12-28');

    assert.equal(await save(['instagram', 'instagram']), null);
    assert.equal(await save(['email']), null);
    assert.equal(await save(['instagram'], '2026-12-15', '2026-12-29'), null);
    assert.equal(await save(['instagram'], '2026-12-15', '2026-12-28', 1, 1), null);
    assert.equal(await save(['instagram'], '2026-12-15', '2026-12-28', 2, 3), null);
    assert.equal(await save(['instagram'], '2026-12-15', '2026-12-28', 2, 2, 'other'), null);
    assert.equal(await save(['instagram', 'pinterest', 'facebook', 'linkedin']), null);
    assert.equal(await save(['instagram'], '2026-12-15', '2026-12-28', 2, 2, 'process', ''), null);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_social_plans')).rows[0].count, 1);
  } finally {
    await db.close();
  }
});

type MemoryDb = Parameters<typeof readMemory>[0];
type MemoryFilter = { column: string; value: unknown; isNull: boolean };

/** A small PostgREST-shaped adapter so the real memory functions run on PGlite. */
function memoryClient(db: PGlite): MemoryDb {
  const select = (table: string, fields: string) => {
    const filters: MemoryFilter[] = [];
    let order: { column: string; ascending: boolean } | null = null;
    let take: number | null = null;
    const builder: Record<string, unknown> = {};
    const run = async () => {
      const params: unknown[] = [];
      const where = filters.map((filter) => {
        if (filter.isNull) return `${filter.column} is null`;
        params.push(filter.value);
        return `${filter.column} = $${params.length}`;
      }).join(' and ');
      const sql = `select ${fields} from ${table}${where ? ` where ${where}` : ''}` +
        `${order ? ` order by ${order.column} ${order.ascending ? 'asc' : 'desc'}` : ''}` +
        `${take === null ? '' : ` limit ${take}`}`;
      try {
        const result = await db.query(sql, params);
        return { data: result.rows, error: null };
      } catch (error) {
        return { data: null, error };
      }
    };
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      run().then(resolve, reject);
    builder.eq = (column: string, value: unknown) => {
      filters.push({ column, value, isNull: false });
      return builder;
    };
    builder.is = (column: string, value: unknown) => {
      if (value !== null) throw new Error('The memory test adapter only supports is(null).');
      filters.push({ column, value: null, isNull: true });
      return builder;
    };
    builder.order = (column: string, options?: { ascending?: boolean }) => {
      order = { column, ascending: options?.ascending !== false };
      return builder;
    };
    builder.limit = (count: number) => {
      take = count;
      return builder;
    };
    return builder;
  };

  const update = (table: string, values: Record<string, unknown>) => {
    const filters: MemoryFilter[] = [];
    const builder: Record<string, unknown> = {};
    const run = async () => {
      const keys = Object.keys(values);
      const params = keys.map((key) => values[key]);
      const where = filters.map((filter) => {
        if (filter.isNull) return `${filter.column} is null`;
        params.push(filter.value);
        return `${filter.column} = $${params.length}`;
      }).join(' and ');
      const sql = `update ${table} set ${keys.map((key, index) => `${key} = $${index + 1}`).join(', ')}` +
        `${where ? ` where ${where}` : ''}`;
      try {
        await db.query(sql, params);
        return { error: null };
      } catch (error) {
        return { error };
      }
    };
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      run().then(resolve, reject);
    builder.eq = (column: string, value: unknown) => {
      filters.push({ column, value, isNull: false });
      return builder;
    };
    builder.is = (column: string, value: unknown) => {
      if (value !== null) throw new Error('The memory test adapter only supports is(null).');
      filters.push({ column, value: null, isNull: true });
      return builder;
    };
    return builder;
  };

  const insert = async (table: string, row: Record<string, unknown>) => {
    const keys = Object.keys(row);
    const sql = `insert into ${table} (${keys.join(', ')}) values (${keys.map((_, index) => `$${index + 1}`).join(', ')})`;
    try {
      await db.query(sql, keys.map((key) => row[key]));
      return { error: null };
    } catch (error) {
      return { error };
    }
  };

  const remove = (table: string) => {
    const filters: MemoryFilter[] = [];
    const builder: Record<string, unknown> = {};
    const run = async () => {
      const params: unknown[] = [];
      const where = filters.map((filter) => {
        if (filter.isNull) return `${filter.column} is null`;
        params.push(filter.value);
        return `${filter.column} = $${params.length}`;
      }).join(' and ');
      const sql = `delete from ${table}${where ? ` where ${where}` : ''}`;
      try {
        await db.query(sql, params);
        return { error: null };
      } catch (error) {
        return { error };
      }
    };
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      run().then(resolve, reject);
    builder.eq = (column: string, value: unknown) => {
      filters.push({ column, value, isNull: false });
      return builder;
    };
    builder.is = (column: string, value: unknown) => {
      if (value !== null) throw new Error('The memory test adapter only supports is(null).');
      filters.push({ column, value: null, isNull: true });
      return builder;
    };
    return builder;
  };

  return {
    from: (table: string) => ({
      select: (fields: string) => select(table, fields),
      insert: (row: Record<string, unknown>) => insert(table, row),
      update: (values: Record<string, unknown>) => update(table, values),
      delete: () => remove(table)
    })
  } as unknown as MemoryDb;
}

test('shared memory keeps a fact and its context across agents', async () => {
  const db = await install();
  try {
    const memory = memoryClient(db);
    const documentId = '30000000-0000-4000-8000-000000000001';
    const projectId = '30000000-0000-4000-8000-000000000002';
    const taskId = '30000000-0000-4000-8000-000000000003';

    const { rows: [message] } = await db.query<{ id: string }>(
      "insert into studio_chat_messages(author, body, state, attachments) values ('owner','Please note the oak.','sent','[]') returning id"
    );
    const before = await readMemory(memory);
    assert.deepEqual(await remember(memory, message.id, before, {
      reply: 'Noted.', fact: 'The snug oak sample is approved for the Harts job.',
      question: null, answered: null
    }), { error: false });

    const approvalBody = 'The owner approved the quote process for general use on 2026-12-14.';
    assert.deepEqual(await saveMemory(memory, approvalBody, {
      agent: 'iris', area: 'document', subject: 'Quote process', subjectId: documentId,
      approval: 'approved', source: 'approval', sourceId: documentId
    }), { error: false });

    const draft = parseAgentMemory(JSON.stringify({
      summary: 'Checked the Harts brief.',
      memory: {
        text: 'Harts wants the snug oak sample.', area: 'customer', subject: 'Harts',
        approval: 'approved'
      }
    }));
    assert.ok(draft);
    assert.equal('approval' in draft, false);
    assert.deepEqual(await saveMemory(memory, draft.body, {
      agent: 'nick', area: draft.area, subject: draft.subject, subjectId: projectId,
      source: 'task', sourceId: taskId
    }), { error: false });

    const shared = await readMemory(memory);
    const facts = new Map(shared.facts.map((fact) => [fact.body, fact]));
    const chat = facts.get('The snug oak sample is approved for the Harts job.');
    assert.equal(chat?.agent, 'michael');
    assert.equal(chat?.area, 'general');
    assert.equal(chat?.subject, null);
    assert.equal(chat?.subjectId, null);
    assert.equal(chat?.approval, 'none');
    assert.equal(chat?.source, 'chat');
    assert.equal(chat?.sourceId, message.id);

    const approval = facts.get(approvalBody);
    assert.equal(approval?.agent, 'iris');
    assert.equal(approval?.area, 'document');
    assert.equal(approval?.subject, 'Quote process');
    assert.equal(approval?.subjectId, documentId);
    assert.equal(approval?.approval, 'approved');
    assert.equal(approval?.source, 'approval');
    assert.equal(approval?.sourceId, documentId);

    const customer = facts.get('Harts wants the snug oak sample.');
    assert.equal(customer?.agent, 'nick');
    assert.equal(customer?.area, 'customer');
    assert.equal(customer?.subject, 'Harts');
    assert.equal(customer?.subjectId, projectId);
    assert.equal(customer?.approval, 'none');
    assert.equal(customer?.source, 'task');
    assert.equal(customer?.sourceId, taskId);

    assert.deepEqual(await saveMemory(memory, 'A customer fact with no subject.', {
      agent: 'pam', area: 'customer'
    }), { error: true });
    assert.deepEqual(await saveMemory(memory, 'A document fact with no subject.', {
      agent: 'iris', area: 'document'
    }), { error: true });
    const afterRejected = await readMemory(memory);
    assert.equal(afterRejected.facts.some((fact) => /no subject/.test(fact.body)), false);

    assert.deepEqual(await saveMemory(memory, 'HARTS wants the snug oak sample.', {
      agent: 'michael', area: 'general'
    }), { error: false });
    const afterDuplicate = await readMemory(memory);
    assert.equal(afterDuplicate.facts.filter(
      (fact) => fact.body.toLowerCase() === 'harts wants the snug oak sample.'
    ).length, 1);
  } finally {
    await db.close();
  }
});

test('undoing a Robin Banks reply removes its fact and question and reopens the question it closed', async () => {
  const db = await install();
  try {
    const memory = memoryClient(db);
    const { rows: [olderReply, undoneReply, keptReply] } = await db.query<{ id: string }>(
      `insert into studio_chat_messages(author, body, state, attachments) values
        ('michael','Which finish suits the snug?','sent','[]'),
        ('michael','Noted the fitting.','sent','[]'),
        ('michael','Noted the sample.','sent','[]')
       returning id`
    );
    await db.query(
      "insert into studio_agent_memory(kind, body, source_message_id) values ('question','Which finish suits the snug?',$1)",
      [olderReply.id]
    );
    await db.query(
      `insert into studio_agent_memory(kind, body, agent, area, subject, source, source_message_id, source_id)
       values ('fact','The Harts brief is missing the snug width.','pam','customer','Harts','task',$1,$1)`,
      [keptReply.id]
    );

    const before = await readMemory(memory);
    assert.deepEqual(await remember(memory, undoneReply.id, before, {
      reply: 'Noted.', fact: 'The fitting is on Friday.', question: 'Which paint finish?',
      answered: 'Which finish suits the snug?'
    }), { error: false });

    const readRows = () => db.query<{
      kind: string; body: string; answered_at: string | null; answered_by_message_id: string | null;
    }>('select kind, body, answered_at, answered_by_message_id from studio_agent_memory order by body');
    const saved = (await readRows()).rows;
    assert.equal(saved.length, 4);
    const closed = saved.find((row) => row.body === 'Which finish suits the snug?');
    assert.ok(closed?.answered_at);
    assert.equal(closed?.answered_by_message_id, undoneReply.id);

    assert.deepEqual(await undoMemory(memory, undoneReply.id), { error: false });
    const reversed = (await readRows()).rows;
    assert.deepEqual(reversed.map((row) => row.body), [
      'The Harts brief is missing the snug width.', 'Which finish suits the snug?'
    ]);
    assert.equal(reversed[1].answered_at, null);
    assert.equal(reversed[1].answered_by_message_id, null);
  } finally {
    await db.close();
  }
});

test('security events are recorded and read only for the signed-in member', async () => {
  const db = await install();
  try {
    const ownerSession = '50000000-0000-4000-8000-000000000001';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$2,'aal2')", [ownerSession, ids.owner]);
    await assume(db, 'authenticated', ids.owner, 'aal2', ownerSession);
    const { rows: [recorded] } = await db.query<{ id: string }>(
      "select studio_security_event_record('passkey_added', '{\"passkey_id\":\"abc123\",\"token\":\"secret\"}'::jsonb) as id"
    );
    assert.ok(recorded.id);
    assert.deepEqual((await db.query<{ event: string }>('select event from studio_security_event_list(20)')).rows, [{ event: 'passkey_added' }]);
    await assume(db, 'authenticated', ids.staff, 'aal2', ownerSession);
    assert.deepEqual((await db.query('select * from studio_security_event_list(20)')).rows, []);
    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_security_event_list(20)'));
  } finally {
    await db.close();
  }
});

test('an owner reviews members, ends their sessions and cannot disable themselves', async () => {
  const db = await install();
  try {
    const current = '51000000-0000-4000-8000-000000000001';
    const staffSession = '51000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$3,'aal2'),($2,$4,'aal2')",
      [current, staffSession, ids.owner, ids.staff]);

    await assume(db, 'authenticated', ids.staff, 'aal2', staffSession);
    await assert.rejects(db.query('select * from studio_owner_member_list()'), /not authorized/);
    await assert.rejects(db.query('select * from studio_owner_member_sessions($1)', [ids.owner]), /not authorized/);
    await assert.rejects(db.query('select studio_owner_revoke_member_sessions($1,null)', [ids.owner]), /not authorized/);
    await assert.rejects(db.query('select studio_owner_set_member_enabled($1,false)', [ids.owner]), /not authorized/);

    await assume(db, 'authenticated', ids.owner, 'aal1', current);
    await assert.rejects(db.query('select * from studio_owner_member_list()'), /not authorized/);

    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    const listed = await db.query<{ user_id: string; session_count: number }>(
      'select user_id, session_count from studio_owner_member_list() order by user_id'
    );
    assert.deepEqual(listed.rows, [
      { user_id: ids.owner, session_count: 1 },
      { user_id: ids.staff, session_count: 1 }
    ]);
    assert.equal((await db.query('select * from studio_owner_member_sessions($1)', [ids.staff])).rows.length, 1);
    assert.equal((await db.query<{ count: number }>('select studio_owner_revoke_member_sessions($1,null) as count', [ids.staff])).rows[0].count, 1);
    await assume(db, 'service_role');
    assert.equal((await db.query('select * from auth.sessions where user_id=$1', [ids.staff])).rows.length, 0);
    assert.equal((await db.query('select * from auth.sessions where user_id=$1', [ids.owner])).rows.length, 1);

    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_set_member_enabled($1,false) as ok', [ids.owner])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_set_member_enabled($1,false) as ok', [ids.staff])).rows[0].ok, true);
    await assume(db, 'service_role');
    assert.equal((await db.query<{ enabled: boolean }>('select enabled from studio_members where user_id=$1', [ids.staff])).rows[0].enabled, false);
    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    assert.equal((await db.query<{ ok: boolean }>('select studio_owner_set_member_enabled($1,true) as ok', [ids.staff])).rows[0].ok, true);
  } finally {
    await db.close();
  }
});

test('sign-in throttle limits attempts per bucket, resets its window and stores no raw address', async () => {
  const db = await install();
  try {
    const bucket = 'b'.repeat(40);
    await assume(db, 'anon');
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const { rows } = await db.query<{ allowed: boolean }>('select studio_auth_throttle_take($1,3,600) as allowed', [bucket]);
      assert.equal(rows[0].allowed, true, `attempt ${attempt}`);
    }
    assert.equal((await db.query<{ allowed: boolean }>('select studio_auth_throttle_take($1,3,600) as allowed', [bucket])).rows[0].allowed, false);
    await assume(db, 'service_role');
    const stored = await db.query<{ bucket: string }>('select bucket from studio_auth_throttle');
    assert.deepEqual(stored.rows, [{ bucket }]);
    assert.equal(stored.rows.some((row) => row.bucket.includes('203.0.113')), false);
    await db.exec("update studio_auth_throttle set window_started_at = now() - interval '20 minutes'");
    await assume(db, 'anon');
    assert.equal((await db.query<{ allowed: boolean }>('select studio_auth_throttle_take($1,3,600) as allowed', [bucket])).rows[0].allowed, true);
  } finally {
    await db.close();
  }
});

test('session metadata prune removes stale orphan rows and keeps live session metadata', async () => {
  const db = await install();
  try {
    const live = '52000000-0000-4000-8000-000000000001';
    const orphan = '52000000-0000-4000-8000-000000000002';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$2,'aal2')", [live, ids.owner]);
    await db.query(`insert into studio_auth_session_meta(session_id,user_id,city,first_seen_at,last_seen_at)
      values ($1,$2,'London', now() - interval '200 days', now() - interval '200 days')`, [live, ids.owner]);
    await db.exec('alter table public.studio_auth_session_meta disable trigger all');
    await db.query(`insert into studio_auth_session_meta(session_id,user_id,city,first_seen_at,last_seen_at)
      values ($1,$2,'Paris', now() - interval '200 days', now() - interval '200 days')`, [orphan, ids.owner]);
    await db.exec('alter table public.studio_auth_session_meta enable trigger all');

    await assume(db, 'authenticated', ids.owner, 'aal2', live);
    await assert.rejects(db.query('select studio_prune_auth_session_meta(90)'));
    await assume(db, 'service_role');
    assert.equal((await db.query<{ count: number }>('select studio_prune_auth_session_meta(90) as count')).rows[0].count, 1);
    assert.deepEqual((await db.query<{ session_id: string }>('select session_id from studio_auth_session_meta')).rows, [{ session_id: live }]);
  } finally {
    await db.close();
  }
});

test('a member signs out all other sessions and keeps the current window', async () => {
  const db = await install();
  try {
    const current = '53000000-0000-4000-8000-000000000001';
    const second = '53000000-0000-4000-8000-000000000002';
    const third = '53000000-0000-4000-8000-000000000003';
    const staffSession = '53000000-0000-4000-8000-000000000004';
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$5,'aal2'),($2,$5,'aal2'),($3,$5,'aal2'),($4,$6,'aal2')",
      [current, second, third, staffSession, ids.owner, ids.staff]);
    await assume(db, 'authenticated', ids.owner, 'aal1', current);
    await assert.rejects(db.query('select studio_auth_session_revoke_others()'), /not authorized/);
    await assume(db, 'authenticated', ids.owner, 'aal2', current);
    assert.equal((await db.query<{ count: number }>('select studio_auth_session_revoke_others() as count')).rows[0].count, 2);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query<{ id: string }>('select id from auth.sessions order by id')).rows,
      [{ id: current }, { id: staffSession }]);
  } finally {
    await db.close();
  }
});

test('security failure counter alerts once at the threshold and notice claims dedupe', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(db.query("select studio_security_failure_record('failure-bucket-0001',5,600)"));
    await assume(db, 'service_role');
    const bucket = 'failure-bucket-0001';
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      assert.equal((await db.query<{ alert: boolean }>('select studio_security_failure_record($1,5,600) as alert', [bucket])).rows[0].alert, false);
    }
    assert.equal((await db.query<{ alert: boolean }>('select studio_security_failure_record($1,5,600) as alert', [bucket])).rows[0].alert, true);
    assert.equal((await db.query<{ alert: boolean }>('select studio_security_failure_record($1,5,600) as alert', [bucket])).rows[0].alert, false);
    await db.exec("update studio_security_failures set window_started_at = now() - interval '20 minutes', last_alert_at = now() - interval '20 minutes'");
    assert.equal((await db.query<{ alert: boolean }>('select studio_security_failure_record($1,5,600) as alert', [bucket])).rows[0].alert, false);

    assert.equal((await db.query<{ ok: boolean }>("select studio_security_notify_claim($1,'passkey_added','bucket-1') as ok", [ids.owner])).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>("select studio_security_notify_claim($1,'passkey_added','bucket-1') as ok", [ids.owner])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>("select studio_security_notify_claim($1,'passkey_added','bucket-2') as ok", [ids.owner])).rows[0].ok, true);
  } finally {
    await db.close();
  }
});

test('worker migrations persist retry timing and real maintenance failures', async () => {
  const db = await install();
  try {
    await assume(db, 'service_role');
    const { rows: [older, newer] } = await db.query<{ id: string }>(`
      insert into studio_tasks(title, detail, lane, agent, created_at) values
        ('Oldest sample', 'Test', 'Home', 'pam', now() - interval '2 days'),
        ('Newer sample', 'Test', 'Home', 'pam', now() - interval '1 day')
      returning id
    `);
    await db.query(`update studio_tasks set defer_reason = 'monthly_budget', not_before = now() + interval '30 minutes'
      where id = $1`, [older.id]);
    assert.deepEqual((await db.query('select id from studio_claim_task()')).rows, [newer]);
    assert.deepEqual((await db.query('select id from studio_claim_task($1::uuid)', [older.id])).rows, []);
    await db.query("update studio_tasks set not_before = now() - interval '1 minute' where id = $1", [older.id]);
    assert.deepEqual((await db.query('select id, attempts, defer_reason from studio_claim_task()', [])).rows,
      [{ id: older.id, attempts: 1, defer_reason: null }]);
    const { rows: [{ run }] } = await db.query<{ run: string }>('select studio_start_run() as run');
    await db.query('select studio_finish_run($1, $2::text[], 1, 0, 0)', [run, ['enquiry_leads', 'session_retention']]);
    assert.deepEqual((await db.query('select status, last_error, reviews from studio_runs where id = $1', [run])).rows,
      [{ status: 'failed', last_error: ['enquiry_leads', 'session_retention'], reviews: 1 }]);
  } finally {
    await db.close();
  }
});

test('enquiry cursor, lead and owner notices are idempotent and maintain distinct source positions', async () => {
  const db = await install();
  const older = '10000000-0000-4000-8000-000000001001';
  const recent = '10000000-0000-4000-8000-000000001002';
  const lateArrival = '10000000-0000-4000-8000-000000000999';
  const row = (id: string, notify = false) => ({ id, name: 'Sample', reference: 'ABC', notify });
  const ingest = (source: string, revision: number, position: string | null, batch: ReturnType<typeof row>[]) =>
    db.query<{ added: number | null }>('select studio_ingest_enquiry_leads($1, $2, $3, $4::jsonb, $5) as added',
      [source, revision, position, JSON.stringify(batch), '2026-12-16']);
  try {
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await assert.rejects(ingest('snapshot', 0, null, []), /permission denied/);
    await assume(db, 'service_role');
    assert.deepEqual((await ingest('snapshot', 0, older, [row(older), row(recent, true)])).rows, [{ added: 2 }]);
    assert.deepEqual((await ingest('snapshot', 0, null, [row(lateArrival)])).rows, [{ added: null }]);
    assert.deepEqual((await db.query('select after_id from studio_enquiry_sync_state where source = $1', ['bridge'])).rows,
      [{ after_id: null }]);
    assert.deepEqual((await ingest('snapshot', 1, null, [row(recent, true)])).rows, [{ added: 0 }]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query('select studio_skip_enquiry_lead($1) as skipped', [older])).rows, [{ skipped: true }]);
    await assume(db, 'service_role');
    assert.deepEqual((await ingest('snapshot', 2, null, [row(lateArrival), row(older, true)])).rows, [{ added: 1 }]);
    assert.deepEqual((await db.query('select source_enquiry_id from studio_opportunities order by source_enquiry_id')).rows,
      [{ source_enquiry_id: lateArrival }, { source_enquiry_id: recent }]);
    assert.deepEqual((await db.query("select event_key from studio_notifications where kind='new_enquiry'")).rows,
      [{ event_key: 'enquiry:' + recent }]);
    assert.deepEqual((await db.query("select after_id, last_full_scan_at is not null as swept from studio_enquiry_sync_state where source = 'snapshot'")).rows,
      [{ after_id: null, swept: true }]);
  } finally {
    await db.close();
  }
});

test('client procurement decisions are fenced to the shown revision and retain the previous receipt', async () => {
  const migration = '20261217040100_client_decision_evidence.sql';
  const db = await install(migration);
  const hash = 'a'.repeat(64);
  try {
    await assume(db, 'service_role');
    const project = (await db.query<{ id: string }>(
      "insert into studio_projects(title, project_type) values ('Test project', 'Residential') returning id"
    )).rows[0].id;
    const item = (await db.query<{ id: string }>(
      "insert into studio_sourcing_items(project_id,room,title,url,quantity,finish,price_pence,status,client_note) values ($1,'Study','Chair','https://example.com/chair',2,'Oak',14900,'approved','Original note') returning id", [project]
    )).rows[0].id;
    await db.exec('reset role');
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), 'utf8'));
    await assume(db, 'service_role');
    await assert.rejects(db.query("update studio_sourcing_items set status='ordered', committed_on='2026-12-01' where id=$1", [item]), /current approval/);
    await db.query("insert into studio_sourcing_links(project_id,token_hash,expires_at) values ($1,$2,now() + interval '1 day')", [project, hash]);
    const decide = async (revision: number, token = hash) => (await db.query<{ ok: boolean }>(
      "select studio_sourcing_decide($1,$2,'approved','Test client','Yes',$3) as ok", [token, item, revision]
    )).rows[0].ok;
    const board = async () => (await db.query<{ items: { terms_revision: number; status: string; decision_source: string | null }[] }>(
      'select items from studio_sourcing_board($1)', [hash]
    )).rows[0].items[0];
    assert.equal((await board()).terms_revision, 1);
    assert.equal(await decide(1, 'b'.repeat(64)), false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_sourcing_decide($1,$2,'approved','Test client','Old form') as ok", [hash, item]
    )).rows[0].ok, false);
    assert.equal(await decide(1), true);
    assert.deepEqual((await db.query("select legacy_decision->>'client_note' as note from studio_sourcing_items where id=$1", [item])).rows[0], { note: 'Original note' });
    assert.equal(await decide(1), false);
    assert.equal((await board()).decision_source, 'client_link');

    await assume(db, 'authenticated', ids.staff, 'aal2');
    await db.query("update studio_sourcing_items set needed_on='2026-12-21' where id=$1", [item]);
    const afterDate = (await db.query<{ terms_revision: number; decision_revision: number }>(
      'select terms_revision,decision_revision from studio_sourcing_items where id=$1', [item]
    )).rows[0];
    assert.deepEqual(afterDate, { terms_revision: 1, decision_revision: 1 });
    await db.query("update studio_sourcing_items set finish='Walnut', price_pence=24900, quantity=3 where id=$1", [item]);
    await assert.rejects(db.query("update studio_sourcing_items set status='ordered', committed_on='2026-12-01' where id=$1", [item]), /current approval/);

    await assume(db, 'service_role');
    assert.deepEqual(await board().then(({ terms_revision, status, decision_source }) => ({ terms_revision, status, decision_source })),
      { terms_revision: 2, status: 'proposed', decision_source: null });
    assert.equal(await decide(1), false);
    assert.equal(await decide(2), true);
    const receipts = (await db.query<{ revision: number; finish: string; quantity: string; price: string }>(
      "select revision,shown_terms->>'finish' as finish,shown_terms->>'quantity' as quantity,shown_terms->>'price_pence' as price from studio_sourcing_decisions where item_id=$1 order by revision", [item]
    )).rows;
    assert.deepEqual(receipts, [
      { revision: 1, finish: 'Oak', quantity: '2', price: '14900' },
      { revision: 2, finish: 'Walnut', quantity: '3', price: '24900' }
    ]);
    await assume(db, 'authenticated', ids.staff, 'aal2');
    await db.query("update studio_sourcing_items set status='ordered', committed_on='2026-12-01' where id=$1 and terms_revision=2", [item]);
  } finally { await db.close(); }
});

test('portal sign-off requires current project revision and known zero snags and records the London date once', async () => {
  const db = await install();
  const hash = 'c'.repeat(64);
  try {
    await assume(db, 'service_role');
    const project = (await db.query<{ id: string }>(
      "insert into studio_projects(title,project_type,progress,signoff_status) values ('Test project','Residential',95,'pending') returning id"
    )).rows[0].id;
    const legacy = (await db.query<{ id: string }>(
      "insert into studio_projects(title,project_type,progress,signoff_status,status) values ('Previously signed','Residential',100,'signed','completed') returning id"
    )).rows[0].id;
    await assume(db, 'authenticated', ids.owner, 'aal2');
    await db.query("insert into studio_client_links(project_id,token_hash,next_step,expires_at) values ($1,$2,'Review handover',now() + interval '1 day')", [project, hash]);
    await assume(db, 'service_role');
    const sign = async (revision: number) => (await db.query<{ ok: boolean }>(
      "select studio_client_sign($1,'Test client',$2) as ok", [hash, revision]
    )).rows[0].ok;
    const portal = async () => (await db.query<{ portal: { project: { signoff_revision: number; can_sign: boolean; completed_on: string | null }; documents: unknown[] } }>(
      'select * from studio_client_portal($1)', [hash]
    )).rows[0].portal;
    const first = await portal();
    assert.equal(first.project.can_sign, false);
    assert.deepEqual(first.documents, []);
    assert.equal(await sign(first.project.signoff_revision), false);
    await db.query('update studio_projects set open_snags=1 where id=$1', [project]);
    assert.equal(await sign((await portal()).project.signoff_revision), false);
    await db.query('update studio_projects set open_snags=0 where id=$1', [project]);
    const before = (await portal()).project;
    assert.equal(before.can_sign, true);
    assert.equal(await sign(first.project.signoff_revision), false);
    assert.equal((await db.query<{ ok: boolean }>("select studio_client_sign($1,'Test client') as ok", [hash])).rows[0].ok, false);
    await db.exec("select set_config('TimeZone',case when (now() at time zone 'Pacific/Honolulu')::date = (now() at time zone 'Europe/London')::date then 'Pacific/Kiritimati' else 'Pacific/Honolulu' end,false)");
    assert.deepEqual((await db.query("select current_date <> (now() at time zone 'Europe/London')::date as differs")).rows[0], { differs: true });
    assert.equal(await sign(before.signoff_revision), true);
    const after = (await portal()).project;
    assert.equal(after.can_sign, false);
    assert.equal(await sign(after.signoff_revision), false);
    assert.deepEqual((await db.query("select status,progress,current_stage,completed_on::text as completed_on,(now() at time zone 'Europe/London')::date::text as today from studio_projects where id=$1", [project])).rows[0],
      { status: 'completed', progress: 100, current_stage: 6, completed_on: after.completed_on, today: after.completed_on });
    assert.ok(after.completed_on);
    assert.equal((await db.query("select id from studio_project_activity where project_id=$1 and actor='Test client' and text='Client sign-off via project link.'", [project])).rows.length, 1);
    assert.deepEqual((await db.query('select completed_on from studio_projects where id=$1', [legacy])).rows[0], { completed_on: null });
    await assume(db, 'anon');
    assert.equal((await db.query<{ ok: boolean }>("select has_function_privilege(current_user, 'public.studio_client_sign(text,text,integer)', 'EXECUTE') as ok")).rows[0].ok, false);
  } finally { await db.close(); }
});
