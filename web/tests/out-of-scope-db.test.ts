import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';
import { planOutOfScopeRequest } from '../lib/out-of-scope.ts';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002',
  client: '10000000-0000-4000-8000-000000000003'
};
const project = '20000000-0000-4000-8000-000000000001';
const otherProject = '20000000-0000-4000-8000-000000000002';
const clientSession = '50000000-0000-4000-8000-000000000001';
const pgArray = (items: string[]) => `{${items.map((item) => `"${item.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

const scope = {
  rooms: ['Kitchen', 'Dining Room', 'Lounge'],
  deliverables: ['Layout drawings', 'Lighting plan'],
  exclusions: ['Structural work'],
  revisionAllowance: 2
};
const feeSchedule = [{ group_key: 'interior_design', label: 'Full interior design service', amount_pence: 360000, due_days: 14 }];

test('out-of-scope drafts save, approve once, raise the invoice and reach the client', async () => {
  const db = new PGlite();
  const sql = async <T,>(expression: string, params: unknown[] = []) =>
    (await db.query<{ result: T }>(`select ${expression} as result`, params)).rows[0].result;
  const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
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
      insert into studio_projects (id, title, project_type, client_name) values
        ('${project}', 'Maple House', 'Residential', 'Sam Client'),
        ('${otherProject}', 'Other job', 'Residential', 'Other Client');
    `);

    const plan = planOutOfScopeRequest({
      requestText: 'Please also redesign the master bedroom with new joinery.',
      scope, feeSchedule, projectTitle: 'Maple House', clientName: 'Sam Client', issuedOn: '2026-12-30'
    });
    assert.equal(plan.disposition, 'out_of_scope');
    assert.equal(plan.feePence, 120000);
    assert.ok(plan.feePence && plan.suggestedFeePence != null);

    // Owner publishes the viewer, grants the client login and saves an agreed contract.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_client_viewer_publish($1,$2,$3,$4,$5,$6)`,
      [project, 'Maple House', 'Shared summary', 'Review the concept', 'studio', true]), true);
    assert.equal(await sql(`studio_client_viewer_grant($1,$2,$3,now()+interval '7 days')`,
      [project, 'client@example.com', 'Sam Client']), true);
    const version = await sql<number | null>(
      `studio_project_contract_save($1,$2,$3,$4,$5,$6::text[],$7::text[],$8::text[],$9,$10::jsonb)`, [
        project, 'Interior design contract', 'Services, fees and payment terms.', 'client@example.com', 'agreed',
        pgArray(scope.rooms), pgArray(scope.deliverables), pgArray(scope.exclusions), scope.revisionAllowance,
        JSON.stringify(feeSchedule)
      ]);
    assert.equal(version, 1);

    const save = (overrides: {
      id?: string | null; fee?: number; lines?: { description: string; amount_pence: number }[];
      source?: string; ref?: string | null; sender?: string | null; title?: string; body?: string;
    } = {}) => sql<{ id: string; status: string } | null>(
      `studio_project_out_of_scope_save($1,$2::uuid,$3,$4,$5::text[],$6::text[],$7,$8,$9::jsonb,$10::integer,$11::integer,$12,$13,$14,$15)`, [
        project, overrides.id ?? null,
        'Please also redesign the master bedroom with new joinery.', plan.reason,
        pgArray(plan.covers), pgArray(plan.exclusions),
        overrides.title ?? plan.contractTitle, overrides.body ?? plan.contractBody,
        JSON.stringify(overrides.lines ?? plan.billLines), overrides.fee ?? plan.feePence,
        plan.suggestedFeePence, plan.feeBasis,
        overrides.source ?? 'email', overrides.ref === undefined ? 'resend:test-email-1' : overrides.ref,
        overrides.sender === undefined ? 'client@example.com' : overrides.sender
      ]);

    // Staff can draft; anon and non-staff identities cannot.
    await asUser(ids.staff, 'aal2');
    const created = await save();
    assert.equal(created?.status, 'created');
    assert.ok(created?.id);
    const proposalId = created!.id;
    const replay = await save();
    assert.equal(replay?.status, 'exists');
    assert.equal(replay?.id, proposalId, 'one draft per source email');

    const stored = (await db.query<{
      status: string; fee_pence: number; suggested_fee_pence: number; source: string; sender_email: string;
      bill_lines: { description: string; amount_pence: number }[];
    }>('select status,fee_pence,suggested_fee_pence,source,sender_email,bill_lines from studio_out_of_scope_proposals where id=$1', [proposalId])).rows[0];
    assert.equal(stored.status, 'draft');
    assert.equal(stored.fee_pence, 120000);
    assert.equal(stored.suggested_fee_pence, 120000);
    assert.equal(stored.source, 'email');
    assert.equal(stored.sender_email, 'client@example.com');
    assert.equal(stored.bill_lines[0].amount_pence, 120000);

    // Mismatched bill totals, bad control characters and wrong identities are refused.
    assert.equal(await save({ fee: 130000 }), null, 'bill lines must sum to the fee');
    assert.equal(await save({ body: 'Bad\u0007text' }), null, 'control characters are refused');
    assert.equal((await save({ source: 'manual', ref: null, sender: null, title: 'Manual extra works' }))?.status, 'created');

    await asUser(ids.client, 'aal1', clientSession);
    assert.equal(await save({ ref: 'resend:client-try' }), null, 'clients cannot create drafts');
    await db.exec('set role anon');
    await assert.rejects(save(), /permission denied/);

    // Staff can edit the draft but cannot approve it.
    await asUser(ids.staff, 'aal2');
    const edited = await save({
      id: proposalId, fee: 150000, title: 'Additional works agreement - Maple House bedroom',
      body: plan.contractBody + '\n\nEdited by staff before approval.',
      lines: [{ description: 'Additional fee - master bedroom design and joinery', amount_pence: 150000 }]
    });
    assert.equal(edited?.status, 'saved');
    assert.equal(await sql(`studio_project_out_of_scope_approve($1)`, [proposalId]), null, 'staff cannot approve');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_income')).rows[0].n, 0);

    // Owner approves in one call: invoice, scope decision, email queue and publication.
    await asUser(ids.owner, 'aal2');
    const approved = await sql<{
      id: string; invoice_id: string; invoice_reference: string; due_on: string; scope_request_id: string; email_status: string;
    }>(`studio_project_out_of_scope_approve($1)`, [proposalId]);
    assert.equal(approved.email_status, 'queued');
    assert.equal(approved.invoice_reference, 'VAR-00001');
    const issuedOn = (await db.query<{ issued_on: string }>('select issued_on from studio_income where id=$1', [approved.invoice_id])).rows[0].issued_on;
    assert.equal((Date.parse(iso(approved.due_on)) - Date.parse(iso(issuedOn))) / 86_400_000, 7, 'invoice is due 7 days after issue');

    const row = (await db.query<{
      status: string; fee_pence: number; invoice_id: string; scope_request_id: string; email_status: string;
      approved_by: string; approved_at: string | null; bill_lines: { description: string; amount_pence: number }[];
    }>('select status,fee_pence,invoice_id,scope_request_id,email_status,approved_by,approved_at,bill_lines from studio_out_of_scope_proposals where id=$1', [proposalId])).rows[0];
    assert.equal(row.status, 'approved');
    assert.equal(row.fee_pence, 150000);
    assert.equal(row.invoice_id, approved.invoice_id);
    assert.equal(row.scope_request_id, approved.scope_request_id);
    assert.equal(row.email_status, 'queued');
    assert.equal(row.approved_by, ids.owner);
    assert.ok(row.approved_at);
    assert.equal(row.bill_lines[0].amount_pence, 150000);
    assert.equal(row.bill_lines[0].description, 'Additional fee - master bedroom design and joinery');

    const invoice = (await db.query<{
      reference: string; kind: string; status: string; amount_pence: number; customer: string; notes: string;
      issued_on: string; due_on: string; project_id: string;
    }>('select reference,kind,status,amount_pence,customer,notes,issued_on,due_on,project_id from studio_income where id=$1', [approved.invoice_id])).rows[0];
    assert.equal(invoice.reference, 'VAR-00001');
    assert.equal(invoice.kind, 'invoice');
    assert.equal(invoice.status, 'due');
    assert.equal(invoice.amount_pence, 150000);
    assert.equal(invoice.customer, 'Sam Client');
    assert.equal(invoice.project_id, project);
    assert.match(invoice.notes, /Additional fee for an out-of-scope request: Master Bedroom is not included/);
    const issuedToday = (await db.query<{ today: string }>("select (now() at time zone 'Europe/London')::date::text as today")).rows[0].today;
    assert.equal(iso(invoice.issued_on), issuedToday);
    assert.equal((Date.parse(iso(invoice.due_on)) - Date.parse(iso(invoice.issued_on))) / 86_400_000, 7, 'invoice is due 7 days after issue');
    const dueLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso(invoice.due_on)}T00:00:00Z`));

    const scopeRow = (await db.query<{
      disposition: string; status: string; further_payment_pence: number; invoice_id: string; email_status: string; outbox_id: string | null;
    }>('select disposition,status,further_payment_pence,invoice_id,email_status,outbox_id from studio_scope_requests where id=$1', [approved.scope_request_id])).rows[0];
    assert.equal(scopeRow.disposition, 'out_of_scope');
    assert.equal(scopeRow.status, 'payment_requested');
    assert.equal(scopeRow.further_payment_pence, 150000);
    assert.equal(scopeRow.invoice_id, approved.invoice_id);
    assert.equal(scopeRow.email_status, 'queued');
    assert.ok(scopeRow.outbox_id);

    const outbox = (await db.query<{ recipient: string; subject: string; body: string; approved_by: string }>(
      'select recipient,subject,body,approved_by from studio_outbox where id=$1', [scopeRow.outbox_id])).rows[0];
    assert.equal(outbox.recipient, 'client@example.com');
    assert.match(outbox.subject, /^Additional works agreement and invoice - Maple House$/);
    assert.match(outbox.body, /This request is outside the agreed scope\. Master Bedroom is not included/);
    assert.match(outbox.body, /Additional works agreement - Maple House bedroom/);
    assert.match(outbox.body, /Edited by staff before approval/);
    assert.match(outbox.body, new RegExp(`Invoice VAR-00001 is due by ${dueLabel}`));
    assert.match(outbox.body, /£1,500/);
    assert.match(outbox.body, /accept the separate agreement in writing/);
    assert.match(outbox.body, /\/client\/projects\/20000000-0000-4000-8000-000000000001/);
    assert.equal(outbox.approved_by, ids.owner);
    assert.ok(outbox.body.length <= 8000);
    const task = (await db.query<{ source_event: string; status: string }>(
      "select source_event,status from studio_tasks where source_event=$1", [`out-of-scope:${proposalId}`])).rows[0];
    assert.equal(task.status, 'review');
    const activity = (await db.query<{ text: string }>(
      "select text from studio_project_activity where project_id=$1 order by id desc limit 1", [project])).rows[0];
    assert.match(activity.text, /Out-of-scope agreement approved/);
    assert.match(activity.text, /VAR-00001/);

    // Approval is one-shot.
    assert.equal(await sql(`studio_project_out_of_scope_approve($1)`, [proposalId]), null);
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from studio_income where reference like 'VAR-%'")).rows[0].n, 1);
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from studio_tasks where source_event like 'out-of-scope:%'")).rows[0].n, 1);

    // Staff cannot approve another draft; the client never sees drafts or the table.
    const second = (await db.query<{ id: string }>(
      "select id from studio_out_of_scope_proposals where source='manual' and project_id=$1", [project])).rows[0];
    await asUser(ids.staff, 'aal2');
    assert.equal(await sql(`studio_project_out_of_scope_approve($1)`, [second.id]), null);
    await db.exec('reset role');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from studio_income')).rows[0].n, 1);

    await asUser(ids.client, 'aal1', clientSession);
    const contracts = await sql<{
      contract_title: string; contract_body: string; covers: string[]; exclusions: string[];
      fee_pence: number; invoice_reference: string; invoice_due_on: string; approved_at: string | null;
    }[]>(`studio_client_out_of_scope_contracts($1)`, [project]);
    assert.equal(Array.isArray(contracts), true);
    assert.equal(contracts.length, 1, 'only approved agreements are visible');
    assert.equal(contracts[0].contract_title, 'Additional works agreement - Maple House bedroom');
    assert.match(contracts[0].contract_body, /Edited by staff before approval/);
    assert.deepEqual(contracts[0].covers, ['Additional design work for the Master Bedroom']);
    assert.equal(contracts[0].fee_pence, 150000);
    assert.equal(contracts[0].invoice_reference, 'VAR-00001');
    assert.equal(iso(contracts[0].invoice_due_on), iso(invoice.due_on));
    assert.equal(await sql(`studio_client_out_of_scope_contracts($1)`, [otherProject]), null);
    const hidden = await db.query('select * from studio_out_of_scope_proposals');
    assert.equal(hidden.rows.length, 0, 'RLS hides every draft from the client');
    const clientInvoices = (await db.query<{ reference: string; outstanding_pence: number }>(
      'select reference,outstanding_pence from studio_client_invoice_summary($1)', [project])).rows;
    assert.deepEqual(clientInvoices, [{ reference: 'VAR-00001', outstanding_pence: 150000 }]);

    // Staff cannot read the client projection, and the owner can still see the draft.
    await asUser(ids.owner, 'aal2');
    assert.equal(await sql(`studio_client_out_of_scope_contracts($1)`, [project]), null);
    const listed = (await db.query<{ status: string; id: string }>(
      'select status,id from studio_out_of_scope_proposals where project_id=$1 order by created_at', [project])).rows;
    assert.deepEqual(listed.map((entry) => entry.status).sort(), ['approved', 'draft']);

    // C-03: a huge or non-integer count in an owner security event is dropped, never raising.
    const latestEvent = async () => {
      await db.exec('reset role');
      const row = (await db.query<{ detail: Record<string, unknown> }>(
        "select detail from studio_security_events where event='session_revoked' order by ctid desc limit 1")).rows[0];
      await asUser(ids.owner, 'aal2');
      return row;
    };
    assert.equal(await sql<boolean>(
      `studio_owner_record_security_event($1,'session_revoked',$2::jsonb)`,
      [ids.owner, JSON.stringify({ count: 1e20, reason: 'bulk revoke' })]), true);
    const huge = await latestEvent();
    assert.equal('count' in huge.detail, false, 'out-of-range count is dropped');
    assert.equal(huge.detail.reason, 'bulk revoke');
    assert.equal(await sql<boolean>(
      `studio_owner_record_security_event($1,'session_revoked',$2::jsonb)`,
      [ids.owner, JSON.stringify({ count: 7.5 })]), true);
    const fractional = await latestEvent();
    assert.equal('count' in fractional.detail, false);
    assert.equal(await sql<boolean>(
      `studio_owner_record_security_event($1,'session_revoked',$2::jsonb)`,
      [ids.owner, JSON.stringify({ count: 12 })]), true);
    const valid = await latestEvent();
    assert.equal(valid.detail.count, 12);
  } finally {
    await db.close();
  }
});
