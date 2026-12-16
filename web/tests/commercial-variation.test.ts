import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('exact accepted variation, quote and existing owner-recorded supplier order are linked without ordering or changing money', async () => {
  const [p, differentProject, req, review, quote, supply, otherSupply, actor] = [1,2,3,4,5,6,7,8].map(id);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema studio_private;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${actor}');
      create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
      create function studio_private.project_staff(owner_required boolean default false) returns boolean language sql as
        $$ select current_setting('test.role', true) = 'owner' $$;
      create table studio_projects(id uuid primary key);
      create table studio_client_views(project_id uuid primary key);
      create table studio_client_variations(id uuid primary key,project_id uuid,requested_by uuid,status text,committed_at timestamptz);
      create table studio_client_reviews(id uuid primary key,project_id uuid,variation_id uuid,current_revision integer);
      create table studio_client_review_revisions(review_id uuid,revision integer,title text,amount_pence integer,vat_basis text,primary key(review_id,revision));
      create table studio_client_review_receipts(review_id uuid,revision integer,outcome text,client_user uuid,responded_at timestamptz,
        primary key(review_id,revision));
      create table studio_client_variation_quote_links(variation_id uuid primary key,project_id uuid,review_id uuid,
        accepted_revision integer,quote_id uuid,quote_version integer,quote_sha256 text);
      create table studio_quote_documents(id uuid primary key);
      create table studio_sourcing_items(id uuid primary key,project_id uuid,decision_revision integer,terms_revision integer,
        status text,order_ref text,committed_on date,voided_at timestamptz);
      create table studio_sourcing_decisions(item_id uuid,revision integer,outcome text,primary key(item_id,revision));
      insert into studio_projects values ('${p}'),('${differentProject}');
      insert into studio_client_views values ('${p}');
      insert into studio_client_variations values ('${req}','${p}','${actor}','accepted',null);
      insert into studio_client_reviews values ('${review}','${p}','${req}',2);
      insert into studio_client_review_revisions values ('${review}',2,'Synthetic tile revision',20000,'included');
      insert into studio_client_review_receipts values ('${review}',2,'accepted','${actor}','2026-02-01T10:00:00Z');
      insert into studio_client_variation_quote_links values ('${req}','${p}','${review}',2,'${quote}',5,repeat('a',64));
      insert into studio_quote_documents values ('${quote}');
      insert into studio_sourcing_items values
        ('${supply}','${p}',3,3,'ordered','ORDER-01','2026-02-04',null),
        ('${otherSupply}','${differentProject}',1,1,'ordered','ORDER-99','2026-02-05',null);
      insert into studio_sourcing_decisions values ('${supply}',3,'approved'),('${otherSupply}',1,'approved');
      set test.role='owner';
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261218040500_commercial_variation_order_edges.sql', import.meta.url),'utf8'));
    const link = async (item: string, revision = 2, evidence = 'Order confirmation 123') =>
      (await db.query<{ result: boolean }>('select studio_link_variation_supplier_order($1,$2,$3,$4,$5) as result',
        [p,review,revision,item,evidence])).rows[0].result;
    assert.equal(await link(supply), false, 'client acceptance alone is not permission to proceed');
    await db.exec("update studio_client_variations set status='committed', committed_at='2026-02-03T11:00:00Z'");
    assert.equal(await link(otherSupply), false, 'isolated project');
    assert.equal(await link(supply, 1), false, 'exact current accepted revision only');
    await db.exec("update studio_sourcing_items set committed_on='2026-02-01' where order_ref='ORDER-01'");
    assert.equal(await link(supply), false, 'order predates owner permission');
    await db.exec("update studio_sourcing_items set committed_on='2026-02-04' where order_ref='ORDER-01'");
    assert.equal(await link(supply), true);
    assert.equal(await link(supply), true, 'exact replay returns same relationship');
    assert.equal(await link(supply,2,'Rewritten evidence'), false, 'evidence is immutable');
    assert.deepEqual((await db.query('select item_id,quote_version,order_ref from studio_commercial_variation_orders')).rows,
      [{item_id:supply, quote_version:5, order_ref:'ORDER-01'}]);
    assert.deepEqual((await db.query('select status from studio_sourcing_items where id=$1',[supply])).rows,[{status:'ordered'}]);
    await db.exec("set test.role='client'; set role authenticated");
    assert.equal(await link(supply), false, 'client cannot attach supplier evidence');
    assert.deepEqual((await db.query('select * from studio_commercial_variation_orders')).rows,[]);
  } finally {
    await db.close();
  }
});
