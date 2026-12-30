import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const uuid = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const load = (file: string) => readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');

test('supplier trace preserves approved terms, replaces outstanding commitments, and counts a linked invoice once', async () => {
  const db = new PGlite();
  const [project, prior, next, expense, booking, task, mail, other] = [1,2,3,4,5,6,7,8].map(uuid);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema studio_private;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql as $$ select '${other}'::uuid $$;
      insert into auth.users values ('${other}');
      create function studio_private.project_staff(owner_required boolean default false) returns boolean language sql as
        $$ select current_setting('test.role', true) = 'owner' $$;
      set test.role = 'owner';
      create table studio_projects(id uuid primary key);
      create table studio_sourcing_items(id uuid primary key,project_id uuid, title text, supplier text,
        decision_revision integer, terms_revision integer, order_ref text, committed_on date, status text,
        delivery_confirmed_on date, voided_at timestamptz);
      create table studio_sourcing_decisions(item_id uuid,revision integer, outcome text, shown_terms jsonb, decided_at timestamptz);
      create table studio_expenses(id uuid primary key,project_id uuid,sourcing_item_id uuid,reference text,
        document_date date, amount_pence integer, status text, voided_at timestamptz);
      create table studio_bookings(id uuid primary key);
      create table studio_tasks(id uuid primary key, source_event text);
      create table studio_outbox(id uuid primary key, task_id uuid, status text, provider_id text, sent_at timestamptz,
        delivery_status text, delivery_event_at timestamptz, approved_at timestamptz);
      insert into studio_projects values ('${project}');
      insert into studio_sourcing_items values
        ('${prior}','${project}','Original','Supplier',1,1,'ORD-1','2026-02-01','ordered',null,now()),
        ('${next}','${project}','Replacement','Supplier',2,2,'ORD-2','2026-02-02','delivered','2026-02-05',null);
      insert into studio_sourcing_decisions values
        ('${prior}',1,'approved','{"price_pence":10000,"quantity":2}','2026-01-01'),
        ('${next}',2,'approved','{"price_pence":13000,"quantity":2}','2026-01-02');
      insert into studio_expenses values ('${expense}','${project}','${next}','SUP-8','2026-02-05',15000,'invoiced',null);
      insert into studio_bookings values ('${booking}');
      insert into studio_tasks values ('${task}','booking-mail:${booking}:confirmed');
      insert into studio_outbox values ('${mail}','${task}','sent','provider-fixture','2026-01-01','delivered','2026-01-02','2026-01-01');
    `);
    await db.exec(await load('20261218040200_commercial_procurement_receipts.sql'));
    const substitute = () => db.query('select studio_record_sourcing_substitution($1,$2,$3,$4) as result', [project, prior, next, 'Confirmed cancellation']);
    assert.deepEqual((await substitute()).rows, [{result: true}]);
    assert.deepEqual((await substitute()).rows, [{result: true}]);
    const trace = await db.query(`select item_id,order_ref,delivery_on::text,ordered_pence::int,invoiced_pence::int,
      remaining_pence::int,replaces,replaced_by from studio_commercial_supplier_trace($1) order by item_id`, [project]);
    assert.deepEqual(trace.rows, [
      {item_id: prior, order_ref: 'ORD-1', delivery_on: null, ordered_pence: 20000, invoiced_pence: 0, remaining_pence: 0, replaces: null, replaced_by: next},
      {item_id: next, order_ref: 'ORD-2', delivery_on: '2026-02-05', ordered_pence: 26000, invoiced_pence: 15000, remaining_pence: 11000, replaces: prior, replaced_by: null}
    ]);
    assert.deepEqual((await db.query('select booking_id,mail_kind,delivery_status from studio_booking_mail_receipts($1)', [[booking]])).rows,
      [{booking_id: booking,mail_kind: 'confirmed',delivery_status: 'delivered'}]);
    await db.exec("set test.role = 'staff'");
    assert.equal((await db.query('select * from studio_commercial_supplier_trace($1)', [project])).rows.length, 0);
    assert.equal((await db.query('select * from studio_booking_mail_receipts($1)', [[booking]])).rows.length, 0);
  } finally {
    await db.close();
  }
});
