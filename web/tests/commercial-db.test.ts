import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const project = '10000000-0000-4000-8000-000000000010';
const quote = '10000000-0000-4000-8000-000000000011';
const enquiry = '10000000-0000-4000-8000-000000000012';
const owner = '10000000-0000-4000-8000-000000000013';
const migration = (file: string) => readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');

test('quote, receipt replay, refund and named client projection agree without sharing evidence', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema studio_private;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql as $$
        select '${owner}'::uuid
      $$;
      create function studio_private.project_staff(owner_required boolean default false) returns boolean language sql as $$
        select current_setting('test.role', true) = 'owner'
      $$;
      create function studio_private.client_project_member(p_project uuid) returns boolean language sql as $$
        select current_setting('test.role', true) = 'client' and p_project = '${project}'::uuid
      $$;
      create table public.studio_projects (id uuid primary key, source_enquiry_id uuid);
      create table public.studio_quote_documents (
        id uuid primary key, enquiry_id uuid, version integer, client_name text, total_pence integer,
        sent_on date, valid_until date, status text, sent_at timestamptz
      );
      insert into auth.users values ('${owner}');
      insert into studio_projects values ('${project}', '${enquiry}');
      insert into studio_quote_documents values
        ('${quote}', '${enquiry}', 3, 'Synthetic client', 100000, '2026-01-01', '2026-02-01', 'sent', '2026-01-01');
      set test.role = 'owner';
    `);
    for (const file of ['20261213170000_income_ledger.sql', '20261217010100_income_movements.sql']) {
      await db.exec(await migration(file));
    }
    const historical = '10000000-0000-4000-8000-000000000099';
    await db.query(`insert into studio_income
      (id,customer,amount_pence,paid_pence,issued_on,paid_on,status,undated_pence) values
      ($1,'Historic customer',100000,30000,'2026-01-01','2026-01-02','part_paid',30000)`, [historical]);
    await db.exec(await migration('20261218040100_commercial_cash.sql'));
    await db.exec(await migration('20261218040300_commercial_historical_receipt_identity.sql'));
    const invoke = async (sql: string, args: unknown[] = []) =>
      (await db.query<{ result: string | null }>('select ' + sql + ' as result', args)).rows[0].result;
    const invoiced = await invoke('studio_invoice_accepted_quote($1,$2, $3,$4,$5,$6)', [project, quote, '2026-01-05', 'Acceptance evidence', 'INV-100', null]);
    assert.ok(invoiced);
    assert.equal(await invoke('studio_invoice_accepted_quote($1,$2, $3,$4,$5,$6)', [project, quote, '2026-01-05', 'Acceptance evidence', 'INV-100', null]), invoiced);
    assert.equal(await invoke('studio_invoice_accepted_quote($1,$2, $3,$4,$5,$6)', [project, quote, '2026-01-05', 'different', 'INV-100', null]), null);
    await db.query("update studio_income set issued_on = date '2026-01-05' where id=$1", [invoiced]);
    const book = (version: number, amount: number, evidence: string, original?: string) =>
      invoke('studio_record_invoice_cash($1,$2,$3,$4,$5,$6)', [invoiced, version, amount, '2026-02-02', evidence, original ?? null]);
    const reconcile = (version: number, amount: number, evidence: string) =>
      invoke('studio_income_reconcile_payment($1,$2,$3,$4,$5)', [historical, version, amount, '2026-02-02', evidence]);
    assert.equal(await reconcile(1, 15000, 'Historic transfer #99'), true);
    assert.equal(await reconcile(1, 15000, 'Historic transfer #99'), true, 'exact legacy replay creates no second movement');
    assert.equal(await reconcile(2, 12000, 'Historic transfer #99'), false);
    assert.equal(await book(1, 15000, 'Historic transfer #99'), null, 'a legacy receipt cannot become new cash on another invoice');
    const payment = await book(1, 60000, 'Transfer #100');
    assert.ok(payment);
    assert.equal(await reconcile(2, 12000, 'Transfer #100'), false);
    assert.equal(await book(1, 60000, 'Transfer #100'), payment);
    assert.equal(await book(2, 50000, 'Transfer #100'), null);
    assert.equal(await invoke('studio_record_invoice_cash($1,$2,$3,$4,$5,$6)', [invoiced, 2, 20000, '2026-02-01', 'Refund #100', payment]), null);
    await db.exec("set test.role = 'client'");
    const summary = await db.query('select invoice_id, settled_pence, outstanding_pence, status from studio_client_invoice_summary($1)', [project]);
    assert.deepEqual(summary.rows, [{ invoice_id: invoiced, settled_pence: 60000, outstanding_pence: 40000, status: 'part_paid' }]);
    await assert.rejects(db.query('select * from studio_client_invoice_summary($1)', [owner]), /invoice projection unavailable/);
    await db.exec("set test.role = 'staff'");
    await assert.rejects(db.query('select * from studio_client_invoice_summary($1)', [project]), /invoice projection unavailable/);
    await db.exec("set test.role = 'owner'");
    const refund = await invoke('studio_record_invoice_cash($1,$2,$3,$4,$5,$6)', [invoiced, 2, 20000, '2026-02-03', 'Refund #100', payment]);
    assert.ok(refund);
    assert.equal(await invoke('studio_record_invoice_cash($1,$2,$3,$4,$5,$6)', [invoiced, 3, 50000, '2026-02-04', 'Refund #101', payment]), null);
    assert.ok(await invoke('studio_record_invoice_cash($1,$2,$3,$4,$5,$6)', [invoiced, 3, 40000, '2026-02-04', 'Refund #102', payment]));
    assert.equal(await invoke('studio_income_void($1,$2,$3)', [invoiced, 4, 'Would hide cash history']), false);
    assert.deepEqual((await db.query('select status,paid_pence from studio_income where id=$1',[invoiced])).rows, [{status:'due',paid_pence:0}]);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from studio_client_invoice_summary($1)', [project]), /permission denied/);
  } finally {
    await db.close();
  }
});
