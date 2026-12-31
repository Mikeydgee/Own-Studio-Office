import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const invoice = '10000000-0000-4000-8000-000000000001';
const credit = '10000000-0000-4000-8000-000000000002';
const legacyInvoice = '10000000-0000-4000-8000-000000000003';
const anotherCustomer = '10000000-0000-4000-8000-000000000004';

test('dated cash, legacy reconciliation, credit application and access are atomic', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema studio_private;
      create table auth.users (id uuid primary key);
      create table public.studio_projects (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
      create function studio_private.project_staff(owners_only boolean)
        returns boolean language sql stable as $$
          select current_setting('own.test_owner', true) = 'yes'
        $$;
      grant usage on schema studio_private to authenticated;
    `);
    const migration = (file: string) => readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
    await db.exec(await migration('20261213170000_income_ledger.sql'));
    await db.exec(`
      insert into public.studio_income(id, kind, customer, amount_pence, paid_pence, issued_on, paid_on, status, version)
      values ('${legacyInvoice}', 'invoice', 'Studio client', 70000, 50000, '2024-11-01', '2024-12-02', 'part_paid', 3);
    `);
    await db.exec(await migration('20261217010100_income_movements.sql'));
    await db.exec(`
      insert into public.studio_income(id, kind, customer, amount_pence, issued_on) values
        ('${invoice}', 'invoice', 'Studio client', 70000, '2024-11-01'),
        ('${credit}', 'credit_note', 'Studio client', 20000, '2024-12-01'),
        ('${anotherCustomer}', 'invoice', 'Different client', 70000, '2024-11-01');
      set role authenticated;
      set own.test_owner = 'no';
    `);
    const result = async (sql: string) => (await db.query<{ success: boolean }>(`select ${sql} as success`)).rows[0].success;
    assert.equal(await result(`studio_income_record_payment('${invoice}', 1, 20000, '2024-11-20')`), false);
    assert.equal((await db.query('select id from studio_income_movements')).rows.length, 0);
    await db.exec("set own.test_owner = 'yes'");

    const legacy = (await db.query('select paid_pence, undated_pence, paid_on::text from studio_income where id = $1', [legacyInvoice])).rows;
    assert.deepEqual(legacy, [{ paid_pence: 50000, undated_pence: 50000, paid_on: '2024-12-02' }]);
    assert.equal(await result(`studio_income_reconcile_payment('${legacyInvoice}', 3, 20000, '2024-11-18', '')`), false);
    assert.equal(await result(`studio_income_reconcile_payment('${legacyInvoice}', 3, 20000, '2024-11-18', 'Receipt 124')`), true);
    assert.equal(await result(`studio_income_reconcile_payment('${legacyInvoice}', 3, 20000, '2024-11-18', 'Receipt 124')`), false);
    assert.deepEqual((await db.query('select paid_pence, undated_pence from studio_income where id = $1', [legacyInvoice])).rows,
      [{ paid_pence: 50000, undated_pence: 30000 }]);

    assert.equal(await result(`studio_income_record_payment('${invoice}', 1, 30000, '2024-12-12')`), true);
    assert.equal(await result(`studio_income_record_payment('${invoice}', 1, 20000, '2024-11-20')`), false);
    assert.equal(await result(`studio_income_record_payment('${invoice}', 2, 20000, '2024-11-20')`), true);
    assert.equal(await result(`studio_income_record_payment('${credit}', 1, 20000, '2024-12-10')`), false);
    assert.equal(await result(`studio_income_apply_credit('${credit}', 1, '${anotherCustomer}', 20000, '2024-12-10')`), false);
    assert.equal(await result(`studio_income_apply_credit('${credit}', 1, '${invoice}', 20001, '2024-12-10')`), false);
    assert.equal(await result(`studio_income_apply_credit('${credit}', 1, '${invoice}', 20000, '2024-12-10')`), true);
    assert.equal(await result(`studio_income_void('${invoice}', 4, 'Would hide receipts')`), false);
    assert.deepEqual((await db.query(
      'select status, paid_pence, credit_pence, paid_on::text from studio_income where id = $1', [invoice]
    )).rows, [{ status: 'paid', paid_pence: 70000, credit_pence: 20000, paid_on: '2024-12-12' }]);
    assert.deepEqual((await db.query(
      'select kind, effective_on::text, amount_pence from studio_income_movements where income_id = $1 order by effective_on', [invoice]
    )).rows, [
      { kind: 'payment', effective_on: '2024-11-20', amount_pence: 20000 },
      { kind: 'credit', effective_on: '2024-12-10', amount_pence: 20000 },
      { kind: 'payment', effective_on: '2024-12-12', amount_pence: 30000 }
    ]);
    await db.exec("set own.test_owner = 'no'");
    assert.equal((await db.query('select id from studio_income_movements')).rows.length, 0);
  } finally {
    await db.close();
  }
});
