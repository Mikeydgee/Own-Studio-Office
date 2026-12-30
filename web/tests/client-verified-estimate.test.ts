import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { toBasisPoints } from '../lib/client-estimate.ts';
import { PGlite } from '@electric-sql/pglite';

const owner='10000000-0000-4000-8000-000000000001';
const client='10000000-0000-4000-8000-000000000002';
const fellow='10000000-0000-4000-8000-000000000003';
const project='20000000-0000-4000-8000-000000000001';
const otherProject='20000000-0000-4000-8000-000000000002';
const review='30000000-0000-4000-8000-000000000001';
const request='40000000-0000-4000-8000-000000000001';
const item='50000000-0000-4000-8000-000000000001';

test('typed policy percentages convert to exact basis points without a default or guessed precision', () => {
  assert.equal(toBasisPoints('12.50'),1250);
  assert.equal(toBasisPoints('0'),0);
  assert.equal(toBasisPoints(''),null);
  assert.equal(toBasisPoints('12,5'),null);
  assert.equal(toBasisPoints('12.005'),null);
  assert.equal(toBasisPoints('-5'),null);
});

test('optional estimate requires the current exact design, sourcing, VAT and policy evidence without exposing inputs', async () => {
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema studio_private;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('test.actor',true),'')::uuid
      $$;
      create table public.studio_client_views(project_id uuid primary key);
      create table public.studio_client_reviews(id uuid primary key, project_id uuid, current_revision integer);
      create table public.studio_client_variations(id uuid primary key, project_id uuid, source_review_id uuid,
        source_revision integer, requested_by uuid, status text);
      create table public.studio_sourcing_items(id uuid primary key, project_id uuid, title text, status text,
        terms_revision integer, decision_revision integer, price_pence integer, quantity integer, voided_at timestamptz);
      create table public.studio_sourcing_decisions(item_id uuid, revision integer, outcome text, shown_terms jsonb,
        primary key(item_id,revision));
      create function studio_private.sourcing_terms(i public.studio_sourcing_items)
        returns jsonb language sql stable as $$
          select jsonb_build_object('price_pence',i.price_pence,'quantity',i.quantity,'currency','GBP')
      $$;
      create function studio_private.project_staff(want_owner boolean) returns boolean language sql stable as $$
        select auth.uid()='${owner}'::uuid
      $$;
      create function studio_private.client_project_member(p_project uuid) returns boolean language sql stable as $$
        select auth.uid() in ('${client}','${fellow}') and p_project='${project}'
      $$;
      insert into auth.users values ('${owner}'),('${client}'),('${fellow}');
      insert into studio_client_views values ('${project}'),('${otherProject}');
      insert into studio_client_reviews values ('${review}','${project}',2);
      insert into studio_client_variations values ('${request}','${project}','${review}',2,'${client}','requested');
      insert into studio_sourcing_items values ('${item}','${project}','Shared display-price fixture','approved',3,3,12500,2,null);
      insert into studio_sourcing_decisions select id,terms_revision,'approved',studio_private.sourcing_terms(i)
        from studio_sourcing_items i;
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261218082000_client_verified_estimate_ranges.sql', import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261218082100_client_estimate_private_basis.sql', import.meta.url),'utf8'));
    const sql=async <T=unknown>(expression:string) =>
      (await db.query<{ value:T }>(`select ${expression} as value`)).rows[0].value;
    const actor=async (id:string) => db.exec(`set role authenticated; set test.actor='${id}'`);
    const ranges=async (key=project) =>
      (await db.query<Record<string,unknown>>('select * from studio_client_variation_estimates($1)',[key])).rows;
    const policy=(version:number, treatment='included', vat=2000) =>
      `studio_approve_variation_estimate_policy('${project}',${version},1000,2500,'${treatment}',${vat},
          current_date-2,current_date+30,'PRIVATE owner pricing policy')`;
    const snapshot=(rev:number,ver:number,proof='PRIVATE supplier evidence',net:number|null=8000) =>
      `studio_verify_variation_estimate_inputs('${project}','${request}','${item}',${rev},${ver},
          ${net ?? 'null'},current_date-1,current_date+10,'${proof}')`;

    await actor(client);
    assert.equal(await sql(policy(0)),null);
    assert.deepEqual(await ranges(otherProject),[]);
    assert.equal((await ranges())[0].reason,'need_policy');
    await actor(owner);
    assert.equal(await sql(`studio_client_record_estimate('${project}','${request}',8000,'OLD MODE')`),false);
    assert.equal(await sql(policy(0,'not_applicable',2000)),null);
    assert.equal(await sql(policy(0)),1);
    assert.equal(await sql(snapshot(2,1)),null);
    assert.equal(await sql(snapshot(3,2)),null);
    assert.equal(await sql(snapshot(3,1,'')),null);
    assert.equal(await sql(snapshot(3,1,'Attested private evidence',null)),null,'no implicit list-price basis');
    await assert.rejects(db.query(`select studio_verify_variation_estimate_inputs('${project}','${request}','${item}',
      3,1,current_date-1,current_date+10,'OLD MODE')`),/permission denied/);
    await actor(client);
    assert.equal((await ranges())[0].reason,'need_inputs');
    // Preserve a historical display-price annotation, without running any
    // historical workflow. A row lacking private attestation cannot publish.
    await db.exec(`reset role; insert into studio_client_estimate_inputs
      (variation_id,revision,project_id,design_revision,sourcing_item,sourcing_revision,policy_version,
       quantity,net_unit_pence,cost_checked_on,cost_valid_until,private_evidence,verified_by)
      values ('${request}',1,'${project}',2,'${item}',3,1,2,12500,current_date-1,current_date+10,
        'legacy basis not verified','${owner}')`);
    await actor(client);
    assert.equal((await ranges())[0].reason,'need_private_basis');
    assert.equal((await ranges())[0].low_pence,null);
    await actor(owner);
    assert.equal(await sql(snapshot(3,1)),2);
    assert.equal(await sql(snapshot(3,1)),2,'same evidence replay keeps one durable input');

    await actor(client);
    const [available]=await ranges();
    assert.equal(available.state,'ready');
    assert.equal(available.low_pence,21120);
    assert.equal(available.high_pence,24000);
    assert.equal(available.vat_treatment,'included');
    assert.equal(available.currency,'GBP');
    assert.ok(available.checked_on);
    assert.ok(available.valid_until);
    assert.deepEqual(Object.keys(available).sort(),
      ['variation_id','state','reason','low_pence','high_pence','currency','vat_treatment','checked_on','valid_until'].sort());
    assert.doesNotMatch(JSON.stringify(available),/PRIVATE|:8000[,}]|:12500[,}]|markup|supplier/);
    await assert.rejects(db.query('select private_evidence from studio_client_estimate_inputs'),/permission denied/);
    await assert.rejects(db.query('select low_uplift_bps from studio_client_estimate_policies'),/permission denied/);
    await actor(fellow);
    assert.deepEqual(await ranges(),[],'another project member cannot read the requester’s estimate');
    await actor(owner);
    assert.equal(await sql(policy(1)),2);
    await actor(client);
    const changed=(await ranges())[0];
    assert.equal(changed.reason,'policy_changed');
    assert.equal(changed.low_pence,null);
    await actor(owner);
    assert.equal(await sql(snapshot(3,2)),3);
    await db.exec(`reset role; update studio_sourcing_items set terms_revision=4, decision_revision=null where id='${item}'`);
    await actor(client);
    const stale=(await ranges())[0];
    assert.equal(stale.reason,'inputs_changed');
    assert.equal(stale.high_pence,null);
    await db.exec(`reset role; update studio_sourcing_items set terms_revision=3,decision_revision=3 where id='${item}';
      update studio_client_estimate_inputs set cost_valid_until=current_date-1 where variation_id='${request}'`);
    await actor(client);
    assert.equal((await ranges())[0].reason,'inputs_expired');
    await db.exec(`reset role; update studio_client_reviews set current_revision=3 where id='${review}'`);
    await actor(client);
    assert.equal((await ranges())[0].reason,'design_changed');
    await db.exec('reset role');
    assert.equal(await sql(`(select status from studio_client_variations where id='${request}')`),'requested');
    assert.equal(await sql(`(select price_pence from studio_sourcing_items where id='${item}')`),12500,
      'the existing display price and board storage never change');
    assert.deepEqual((await db.query(`select revision,net_unit_pence,private_basis_kind from studio_client_estimate_inputs
      where variation_id='${request}' order by revision`)).rows,[
      {revision:1,net_unit_pence:12500,private_basis_kind:null},
      {revision:2,net_unit_pence:8000,private_basis_kind:'owner_attested_net'},
      {revision:3,net_unit_pence:8000,private_basis_kind:'owner_attested_net'}
    ]);
  } finally { await db.close(); }
});
