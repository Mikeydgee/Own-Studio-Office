import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const sql = (file: string) => readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');

test('a dated milestone schedule is atomic, immutable, closes exactly to the accepted quote, and does not issue or double bill', async () => {
  const [project, quote, enquiry, viewer, full] = [1,2,3,4,5].map(id);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema studio_private;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${viewer}');
      create function auth.uid() returns uuid language sql as $$ select '${viewer}'::uuid $$;
      create function studio_private.project_staff(owner_required boolean default false) returns boolean language sql as
        $$ select current_setting('test.role', true) = 'owner' $$;
      create function studio_private.client_project_member(p_project uuid) returns boolean language sql as
        $$ select current_setting('test.role', true) = 'client' and p_project = '${project}'::uuid $$;
      create table studio_projects(id uuid primary key, source_enquiry_id uuid);
      create table studio_quote_documents(id uuid primary key,enquiry_id uuid,version integer,client_name text,total_pence integer,
        sent_on date, valid_until date,status text,sent_at timestamptz);
      insert into studio_projects values ('${project}','${enquiry}');
      insert into studio_quote_documents values ('${quote}','${enquiry}',3,'Sample client',100000,'2026-01-01','2026-03-01','sent','2026-01-01'),
        ('${full}','${enquiry}',4,'Sample client',100000,'2026-01-01','2026-03-01','sent','2026-01-01');
      set test.role='owner';
    `);
    for (const file of ['20261213170000_income_ledger.sql','20261217010100_income_movements.sql',
      '20261218040100_commercial_cash.sql','20261218040400_commercial_milestone_schedule.sql']) await db.exec(await sql(file));
    const select = async (query: string, args: unknown[]) =>
      (await db.query<{ result: string | null }>('select ' + query + ' as result', args)).rows[0].result;
    const milestone = (label: string, amount: number, due: string) => ({ label, amount_pence: amount, due_on: due });
    const plan = [milestone('Deposit',25000,'2026-02-08'),milestone('Completion',75000,'2026-05-01')];
    const schedule = (target: string, rows: object[]) => select('studio_record_quote_milestones($1,$2,$3,$4,$5::jsonb)',
      [project,target,'2026-01-04','Signed scope reference',JSON.stringify(rows)]);
    assert.equal(await schedule(quote, [milestone('Incorrect',20000,'2026-02-08'),plan[1]]), null);
    assert.equal(await schedule(quote, [milestone('Incorrect',25000,'2026-05-02'),plan[1]]), null);
    assert.equal(await schedule(quote, plan), quote);
    assert.equal(await schedule(quote, plan), quote, 'exact replay succeeds');
    assert.equal(await schedule(quote, [milestone('Different terms',25000,'2026-02-08'),plan[1]]), null);
    assert.equal((await db.query('select * from studio_income')).rows.length, 0);
    const issueWhole = (target: string) => select('studio_invoice_accepted_quote($1,$2,$3,$4,$5,$6)',
      [project,target,'2026-01-04','Evidence','WHOLE',null]);
    assert.equal(await issueWhole(quote), null, 'milestone allocation and full invoice cannot mix');
    assert.ok(await issueWhole(full));
    assert.equal(await schedule(full, plan), null);
    const issue = (seq: number, ref: string, date: string) => select('studio_record_milestone_invoice($1,$2,$3,$4,$5)',
      [project,quote,seq,ref,date]);
    const recorded = await issue(1,'M-001','2026-02-01');
    assert.ok(recorded);
    assert.equal(await issue(1,'M-001','2026-02-01'), recorded);
    assert.equal(await issue(1,'M-002','2026-02-01'), null);
    assert.equal(await issue(2,'M-001','2026-03-01'), null, 'invoice ref belongs to one invoice');
    assert.equal(await issue(2,'M-002','2026-05-02'), null, 'actual invoice issue cannot post-date agreed due date');
    await db.exec("set test.role='client'");
    assert.deepEqual((await db.query('select reference,total_pence from studio_client_invoice_summary($1) order by reference',[project])).rows,
      [{reference:'M-001',total_pence:25000},{reference:'WHOLE',total_pence:100000}]);
    assert.equal(await issue(2,'M-002','2026-03-01'), null);
  } finally {
    await db.close();
  }
});
