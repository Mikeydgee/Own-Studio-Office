import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import {
  classifyClientRead, portalPaymentText, safePortal
} from '../lib/client-portal.ts';
import { noticePath, noticeUrl } from '../lib/notice-target.ts';
import { ownerNoticeCopy } from '../lib/owner-notice-copy.ts';

const owner = '10000000-0000-4000-8000-000000000001';
const clientUser = '10000000-0000-4000-8000-000000000002';
const ownerSession = '50000000-0000-4000-8000-000000000001';
const clientSession = '50000000-0000-4000-8000-000000000002';
const project = '20000000-0000-4000-8000-000000000001';
const hashA = 'a'.repeat(64);
const hashB = 'b'.repeat(64);
const hashC = 'c'.repeat(64);

test('J-03: a client response notice opens the exact project and keeps a safe fallback', async () => {
  assert.equal(noticePath('client_decision', { project_id: project }), `/projects/${project}#client-portal`);
  for (const bad of ['', 'not-a-uuid', `${project}/../evil`, `${project}#client-portal`, 42, null, undefined]) {
    assert.equal(noticePath('client_decision', { project_id: bad }), '/projects', String(bad));
  }
  assert.equal(noticeUrl('https://desk.example.com', 'client_decision', { project_id: project }),
    `https://desk.example.com/projects/${project}#client-portal`);

  const [subject, body] = ownerNoticeCopy('client_decision', {
    action: 'review_accepted', name: 'Nadia Hart', project_title: 'Harbour View'
  });
  assert.match(subject, /client/i);
  assert.match(body, /Nadia Hart accepted a design revision for Harbour View/);
  const [fallbackSubject] = ownerNoticeCopy('client_decision', {});
  assert.equal(fallbackSubject, 'A client has responded');

  const source = await readFile(new URL('../public/studio-sw.js', import.meta.url), 'utf8');
  let onClick: ((event: { notification: { close(): void; data: { path?: unknown } }; waitUntil(promise: Promise<void>): void }) => void) | undefined;
  const opened: unknown[] = [];
  const self = {
    addEventListener(type: string, handler: typeof onClick) { if (type === 'notificationclick') onClick = handler; },
    clients: { openWindow: async (path: unknown) => { opened.push(path); } },
    registration: { showNotification: async () => undefined }
  };
  runInNewContext(source, { self });
  const open = async (input: unknown) => {
    opened.length = 0;
    let pending: Promise<void> | undefined;
    onClick!({ notification: { close() {}, data: { path: input } }, waitUntil(promise) { pending = promise; } });
    await pending;
    return opened[0];
  };
  assert.equal(await open(`/projects/${project}#client-portal`), `/projects/${project}#client-portal`);
  assert.equal(await open('/projects'), '/projects');
  assert.equal(await open('/projects/not-a-uuid#client-portal'), '/');
  assert.equal(await open(`/projects/${project}`), '/');
});

test('J-15: the portal payment label shows the ledger balance when the ledger sets the status', () => {
  assert.equal(portalPaymentText({ payment_status: 'deposit_due' }), 'Deposit due');
  assert.equal(portalPaymentText({
    payment_status: 'paid_in_full',
    payment_summary: { source: 'ledger', total_pence: 120_000, settled_pence: 120_000, outstanding_pence: 0 }
  }), 'Paid in full · £0.00 outstanding');
  assert.equal(portalPaymentText({
    payment_status: 'deposit_paid',
    payment_summary: { source: 'ledger', total_pence: 120_000, settled_pence: 60_000, outstanding_pence: 60_000 }
  }), 'Deposit paid · £600.00 outstanding');

  const portal = safePortal({
    project: {
      title: 'Harbour View', current_stage: 3, progress: 50, next_step: 'Next',
      payment_status: 'paid_in_full',
      payment_summary: { source: 'ledger', total_pence: 120_000, settled_pence: 120_000, outstanding_pence: 0, secret: 'x' },
      signoff_status: 'pending', can_sign: true
    }
  });
  assert.ok(portal);
  assert.deepEqual(portal.project.payment_summary, {
    source: 'ledger', total_pence: 120_000, settled_pence: 120_000, outstanding_pence: 0
  });
  assert.equal(portalPaymentText(portal.project), 'Paid in full · £0.00 outstanding');
  const bad = safePortal({
    project: {
      title: 'Harbour View', current_stage: 3, progress: 50, next_step: 'Next',
      payment_summary: { source: 'ledger', total_pence: -1, settled_pence: 0, outstanding_pence: 0 }
    }
  });
  assert.ok(bad);
  assert.equal(bad.project.payment_summary, undefined);
});

test('UI-13: an RPC error is unavailable while an absent record is missing', () => {
  assert.deepEqual(classifyClientRead({ data: null, error: null }), { state: 'missing' });
  assert.deepEqual(classifyClientRead({ data: undefined, error: null }), { state: 'missing' });
  assert.deepEqual(classifyClientRead({ data: { ok: true }, error: { message: 'timeout' } }), { state: 'unavailable' });
  assert.deepEqual(classifyClientRead({ data: { ok: true }, error: null }), { state: 'ready', data: { ok: true } });
  assert.deepEqual(classifyClientRead({ data: null, error: { message: 'rpc failed' } }), { state: 'unavailable' });
});

async function clientDatabase() {
  const db = new PGlite();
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
  const directory = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  await db.exec(`
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant execute on all functions in schema public to service_role;
    insert into auth.users(id, email, email_confirmed_at) values
      ('${owner}', 'owner@example.com', now()), ('${clientUser}', 'client@example.com', now());
    insert into auth.sessions(id, user_id) values ('${ownerSession}', '${owner}'), ('${clientSession}', '${clientUser}');
    insert into studio_members(user_id, role, enabled) values ('${owner}', 'owner', true);
  `);
  const as = async (role: 'anon' | 'authenticated' | 'service_role', claims: Record<string, unknown> = {}) => {
    await db.exec('reset role');
    await db.exec(`set role ${role}`);
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  };
  return { db, as };
}

test('SEC-09, J-15 and J-03: portal payment, soft revoke, audit, notices and retention work in Postgres', async () => {
  const { db, as } = await clientDatabase();
  try {
    const enquiry = '30000000-0000-4000-8000-000000000001';
    const quote = '40000000-4000-4000-8000-000000000001';
    const income = '60000000-0000-4000-8000-000000000001';
    const decision = '70000000-0000-4000-8000-000000000001';
    const item = '80000000-0000-4000-8000-000000000001';
    const review = '90000000-0000-4000-8000-000000000001';

    await as('service_role');
    await db.query('insert into studio_enquiries(enquiry_id) values ($1)', [enquiry]);
    await db.query(`insert into studio_projects(id, title, project_type, payment_status, signoff_status, open_snags, source_enquiry_id)
      values ($1, 'Harbour View', 'Residential', 'deposit_due', 'pending', 0, $2)`, [project, enquiry]);
    await db.query(`insert into studio_quote_documents
      (id, enquiry_id, version, client_name, project_title, scope, line_items, total_pence, sent_on, valid_until, storage_path, sha256, bytes, status, sent_at)
      values ($1, $2, 1, 'Test Client', 'Harbour View', 'Full room design',
        '[{"description":"Design fee","pence":120000}]'::jsonb, 120000, current_date - 1, current_date + 30,
        'quotes/40000000-4000-4000-8000-000000000001/40000000-4000-4000-8000-000000000002.pdf',
        repeat('a', 64), 1024, 'sent', now())`, [quote, enquiry]);
    await db.query(`insert into studio_income
      (id, project_id, customer, reference, kind, status, amount_pence, paid_pence, issued_on, accepted_quote_id,
       accepted_quote_version, accepted_on, acceptance_evidence)
      values ($1, $2, 'Test Client', 'OWN-2026-001', 'invoice', 'due', 120000, 0, current_date, $3, 1, current_date, 'Client email')`,
      [income, project, quote]);
    await db.query(`insert into studio_client_links(project_id, token_hash, next_step, expires_at)
      values ($1, $2, 'Review the samples.', now() + interval '30 days')`, [project, hashA]);

    // J-15: the ledger sets the portal status and balance.
    const portal = async (hash = hashA) => (await db.query<{ portal: {
      project: { payment_status: string; payment_summary: { total_pence: number; settled_pence: number; outstanding_pence: number } | null }
    } }>('select * from studio_client_portal($1)', [hash])).rows[0]?.portal;
    let current = await portal();
    assert.equal(current?.project.payment_status, 'deposit_due');
    assert.deepEqual(current?.project.payment_summary, {
      source: 'ledger', total_pence: 120000, settled_pence: 0, outstanding_pence: 120000
    });
    assert.ok((await db.query("select 1 from studio_link_access_audit where project_id=$1 and link_kind='client' and action='view'", [project])).rows.length >= 1);

    await db.query("update studio_income set paid_pence=120000, status='paid', paid_on=current_date where id=$1", [income]);
    current = await portal();
    assert.equal(current?.project.payment_status, 'paid_in_full');
    assert.equal(current?.project.payment_summary?.outstanding_pence, 0);

    // A stale manual status does not override a paid ledger.
    await db.query("update studio_projects set payment_status='deposit_due' where id=$1", [project]);
    assert.equal((await portal())?.project.payment_status, 'paid_in_full');
    // A manual paid status does not override an unpaid ledger.
    await db.query("update studio_income set paid_pence=0, status='due', paid_on=null where id=$1", [income]);
    await db.query("update studio_projects set payment_status='paid_in_full' where id=$1", [project]);
    assert.equal((await portal())?.project.payment_status, 'deposit_due');
    await db.query("update studio_projects set payment_status='deposit_due' where id=$1", [project]);

    // J-03: a client decision writes one notice, one activity row and one audit row.
    await db.query(`insert into studio_project_decisions(id, project_id, title, detail, kind, needed_by, client_visible)
      values ($1, $2, 'Pendant position', 'Move the pendant left.', 'design', current_date + 5, true)`, [decision, project]);
    await as('service_role');
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_decide($1,$2,$3,$4,$5) as ok', [hashA, decision, 'approved', 'Test Client', 'Looks good']
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_decide($1,$2,$3,$4,$5) as ok', [hashA, decision, 'declined', 'Test Client', '']
    )).rows[0].ok, false);
    const notices = (await db.query<{ event_key: string; kind: string; payload: { project_id: string; action: string; name: string } }>(
      "select event_key, kind, payload from studio_notifications where kind='client_decision' order by created_at"
    )).rows;
    assert.equal(notices.length, 1);
    assert.equal(notices[0].event_key, `client-decision:${decision}`);
    assert.equal(notices[0].payload.project_id, project);
    assert.equal(notices[0].payload.action, 'decision_approved');
    assert.equal(notices[0].payload.name, 'Test Client');
    const activity = (await db.query<{ actor: string; text: string }>(
      'select actor, text from studio_project_activity where project_id=$1 order by id', [project]
    )).rows;
    assert.ok(activity.some((row) => row.actor === 'Test Client' && row.text.includes('approved a decision via project link')));
    assert.ok((await db.query("select 1 from studio_link_access_audit where project_id=$1 and action='decision_approved'", [project])).rows.length === 1);

    // SEC-09: revoking keeps the row, audits the change and blocks every token read.
    await as('authenticated', { sub: owner, aal: 'aal2', session_id: ownerSession });
    assert.equal((await db.query("update studio_client_links set revoked_at=now() where project_id=$1 returning project_id", [project])).rows.length, 1);
    await as('service_role');
    assert.equal((await portal()), undefined);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_decide($1,$2,$3,$4,$5) as ok', [hashA, decision, 'approved', 'Test Client', '']
    )).rows[0].ok, false);
    assert.equal((await db.query('select * from studio_client_links where project_id=$1', [project])).rows.length, 1);
    assert.ok((await db.query("select 1 from studio_link_access_audit where project_id=$1 and action='link_revoked'", [project])).rows.length === 1);

    // Sourcing decisions write a notice, activity and audit row; a revoked link is refused.
    await db.query(`insert into studio_sourcing_items(id, project_id, room, title, url, quantity, finish, price_pence, status)
      values ($1, $2, 'Living room', 'Linen lamp', 'https://example.com/lamp', 1, 'Linen', 14900, 'proposed')`, [item, project]);
    await db.query('insert into studio_sourcing_links(project_id, token_hash, expires_at) values ($1,$2,now() + interval \'30 days\')', [project, hashB]);
    const board = await db.query<{ project_title: string; items: unknown[] }>('select * from studio_sourcing_board($1)', [hashB]);
    assert.equal(board.rows[0].project_title, 'Harbour View');
    assert.equal(board.rows[0].items.length, 1);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_sourcing_decide($1,$2,$3,$4,$5,$6) as ok', [hashB, item, 'approved', 'Test Client', 'Yes', 1]
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_sourcing_decide($1,$2,$3,$4,$5,$6) as ok', [hashB, item, 'declined', 'Test Client', 'No', 1]
    )).rows[0].ok, false);
    const sourcingNotice = (await db.query<{ payload: { action: string; project_id: string } }>(
      'select payload from studio_notifications where event_key=$1', [`client-sourcing:${item}:1`]
    )).rows[0];
    assert.equal(sourcingNotice.payload.action, 'sourcing_approved');
    assert.equal(sourcingNotice.payload.project_id, project);
    assert.ok((await db.query("select 1 from studio_link_access_audit where project_id=$1 and link_kind='sourcing' and action='sourcing_approved'", [project])).rows.length === 1);
    await db.query('update studio_sourcing_links set revoked_at=now() where project_id=$1', [project]);
    assert.equal((await db.query('select * from studio_sourcing_board($1)', [hashB])).rows.length, 0);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_sourcing_decide($1,$2,$3,$4,$5,$6) as ok', [hashB, item, 'approved', 'Test Client', 'Again', 1]
    )).rows[0].ok, false);

    // Named viewer review response writes one notice and one activity row.
    await db.query(`insert into studio_client_views(project_id, title, summary, next_step, next_actor, published_at)
      values ($1, 'Harbour View', 'Summary', 'Next', 'studio', now()) on conflict (project_id) do update set published_at=now()`, [project]);
    await db.query(`insert into studio_client_memberships(project_id, user_id, email, display_name, expires_at)
      values ($1, $2, 'client@example.com', 'Nadia Hart', now() + interval '30 days')
      on conflict (project_id, user_id) do update set revoked_at=null, expires_at=now() + interval '30 days'`, [project, clientUser]);
    await db.query('insert into studio_client_reviews(id, project_id) values ($1,$2)', [review, project]);
    await db.query(`insert into studio_client_review_revisions
      (review_id, revision, title, scope, drawing_ref, schedule_effect, verification_ref, issued_by)
      values ($1, 1, 'Pendant position', 'Move the pendant left.', 'Drawing 2', 'No delay', 'Client email', $2)`, [review, owner]);
    await as('authenticated', { sub: clientUser, session_id: clientSession, aal: 'aal1' });
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_respond_review($1,$2,$3,$4) as ok', [project, review, 1, 'accepted']
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_respond_review($1,$2,$3,$4) as ok', [project, review, 1, 'declined']
    )).rows[0].ok, false);
    await as('service_role');
    const reviewNotice = (await db.query<{ payload: { action: string; name: string } }>(
      'select payload from studio_notifications where event_key=$1', [`client-review:${review}:1`]
    )).rows[0];
    assert.equal(reviewNotice.payload.action, 'review_accepted');
    assert.equal(reviewNotice.payload.name, 'Nadia Hart');
    assert.ok((await db.query("select 1 from studio_project_activity where project_id=$1 and text like 'Client accepted revision 1%'", [project])).rows.length === 1);

    // Sign-off with a fresh live link writes a notice and the existing activity row.
    await db.query('update studio_client_links set token_hash=$2, revoked_at=null, expires_at=now() + interval \'30 days\' where project_id=$1', [project, hashC]);
    const revision = (await portal(hashC)) as unknown as { project: { signoff_revision: number } };
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_sign($1,$2,$3) as ok', [hashC, 'Test Client', revision.project.signoff_revision]
    )).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_sign($1,$2,$3) as ok', [hashC, 'Test Client', revision.project.signoff_revision]
    )).rows[0].ok, false);
    const signNotice = (await db.query<{ payload: { action: string } }>(
      "select payload from studio_notifications where event_key=$1", [`client-signoff:${project}`]
    )).rows[0];
    assert.equal(signNotice.payload.action, 'signed_off');
    assert.equal((await db.query(
      "select id from studio_project_activity where project_id=$1 and actor='Test Client' and text='Client sign-off via project link.'", [project]
    )).rows.length, 1);
    assert.ok((await db.query("select 1 from studio_link_access_audit where project_id=$1 and action='signed_off'", [project])).rows.length === 1);

    // Retention policy: 24 months for link-access audit rows, and the prune removes only old rows.
    assert.equal((await db.query<{ retention_months: number }>(
      "select retention_months from studio_retention_policy where data_set='link_access_audit'"
    )).rows[0].retention_months, 24);
    await db.query(`insert into studio_link_access_audit(link_kind, project_id, action, created_at)
      values ('client', $1, 'view', now() - interval '25 months')`, [project]);
    const pruned = (await db.query<{ removed: number }>('select studio_prune_link_access_audit() as removed')).rows[0].removed;
    assert.ok(pruned >= 1);
    assert.equal((await db.query("select 1 from studio_link_access_audit where project_id=$1 and created_at < now() - interval '24 months'", [project])).rows.length, 0);
    assert.ok((await db.query('select 1 from studio_link_access_audit where project_id=$1', [project])).rows.length > 1);

    // The new notification kind is accepted; an unknown kind is still refused.
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from studio_notifications where kind='client_decision'")).rows[0].n, 4);
    assert.deepEqual((await db.query<{ event_key: string }>(
      "select event_key from studio_notifications where kind='client_decision' order by event_key"
    )).rows.map((row) => row.event_key), [
      `client-decision:${decision}`, `client-review:${review}:1`, `client-signoff:${project}`, `client-sourcing:${item}:1`
    ]);
    await assert.rejects(
      db.query("insert into studio_notifications(event_key, kind) values ('bad-kind-check','unknown_kind')"),
      /check constraint/
    );
    await as('anon');
    await assert.rejects(db.query('select * from studio_link_access_audit'), /permission denied/);
    await assert.rejects(db.query('select * from studio_retention_policy'), /permission denied/);
  } finally {
    await db.close();
  }
});
