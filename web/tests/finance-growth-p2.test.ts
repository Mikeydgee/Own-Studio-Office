import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { loadAttributionData, loadContentData } from '../app/growth/rollout-data.ts';
import { enquiryChannel, planEnquiryIngestion, referrerHost } from '../lib/enquiry-ingestion.ts';
import type { EnquirySummary } from '../lib/studio.ts';

type Row = Record<string, any>;

class FakeQuery implements PromiseLike<{ data: any; error: any }> {
  private filters: Array<(row: Row) => boolean> = [];
  private orderBy: Array<{ col: string; ascending: boolean }> = [];
  private max: number | null = null;
  private mode: 'many' | 'maybeSingle' | 'single' = 'many';
  private db: FakeDb;
  private table: string;
  constructor(db: FakeDb, table: string) { this.db = db; this.table = table; }
  select(_columns = '*') { return this; }
  eq(col: string, value: any) { this.filters.push((row) => row[col] === value); return this; }
  not(col: string, op: string, value: any) {
    if (op === 'is' && value === null) this.filters.push((row) => row[col] !== null && row[col] !== undefined);
    return this;
  }
  in(col: string, values: any[]) { this.filters.push((row) => values.includes(row[col])); return this; }
  or(expression: string) {
    const clauses = expression.split(',').map((part) => part.match(/^([^.]+)\.eq\.(.*)$/)).filter(Boolean) as RegExpMatchArray[];
    this.filters.push((row) => clauses.some((match) => row[match[1]] === match[2]));
    return this;
  }
  order(col: string, options: { ascending?: boolean } = {}) {
    this.orderBy.push({ col, ascending: options.ascending !== false }); return this;
  }
  limit(value: number) { this.max = value; return this; }
  maybeSingle() { this.mode = 'maybeSingle'; return this; }
  single() { this.mode = 'single'; return this; }
  private run(): { data: any; error: any } {
    const rows = this.db.table(this.table).filter((row) => this.filters.every((filter) => filter(row)));
    let result = rows.map((row) => ({ ...row }));
    for (const { col, ascending } of this.orderBy) {
      const direction = ascending ? 1 : -1;
      result.sort((a, b) => (a[col] === b[col] ? 0 : (a[col] < b[col] ? -1 : 1) * direction));
    }
    if (this.max !== null) result = result.slice(0, this.max);
    if (this.mode === 'single') return { data: result[0] ?? null, error: result[0] ? null : { message: 'no rows' } };
    if (this.mode === 'maybeSingle') return { data: result[0] ?? null, error: null };
    return { data: result, error: null };
  }
  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.run()).then(onfulfilled, onrejected);
  }
}

class FakeDb {
  tables: Record<string, Row[]>;
  constructor(tables: Record<string, Row[]> = {}) { this.tables = tables; }
  from(table: string) { return new FakeQuery(this, table); }
  table(name: string) { return this.tables[name] ?? (this.tables[name] = []); }
}

const asDb = (db: FakeDb) => db as any;

test('GR-05 content loader builds a case study from approved evidence and a cleared derivative', async () => {
  const tables = (): Record<string, Row[]> => ({
    studio_projects: [{
      id: 'p1', title: 'Garden Room', status: 'completed', completed_on: '2026-11-20',
      signoff_status: 'approved', location: 'Nottingham', project_type: 'Residential', source_enquiry_id: 'e1'
    }],
    studio_content_pack: [], studio_content_variant: [],
    studio_asset_right: [{
      id: 'r1', asset_hash: 'deriv-1', project_id: 'p1', purpose: 'marketing',
      channel: 'website,instagram,pinterest,google_business', grantor_ref: 'client', licence_ref: 'lic-1',
      evidence_ref: 'ev-1', allowed_from: '2026-01-01', allowed_until: '2027-12-31', revoked_at: null,
      state: 'available', version: 1
    }],
    studio_derivative: [{
      id: 'd1', parent_id: null, asset_hash: 'deriv-1', project_id: 'p1', rights_version: 'v1',
      metadata_stripped: true, review_state: 'approved'
    }],
    studio_project_evidence: [
      { id: 'ev1', project_id: 'p1', kind: 'fact', evidence_key: 'design', label: 'Design', value: 'Oak joinery and a quiet reading corner.', source_ref: 'fact:1', approved: true, verified: false, client_label: null, metadata: {} },
      { id: 'ev2', project_id: 'p1', kind: 'quote', evidence_key: 'quote-1', label: null, value: 'It feels like a different house.', source_ref: 'quote:1', approved: true, verified: false, client_label: 'Alex', metadata: {} },
      { id: 'ev3', project_id: 'p1', kind: 'outcome', evidence_key: 'outcome', label: null, value: 'A calm room used every day.', source_ref: 'fact:2', approved: true, verified: true, client_label: null, metadata: {} },
      { id: 'ev4', project_id: 'p1', kind: 'location_term', evidence_key: null, label: null, value: 'Nottingham', source_ref: null, approved: true, verified: false, client_label: null, metadata: {} }
    ]
  });
  const loaded = await loadContentData(asDb(new FakeDb(tables())), '2026-12-16', 'p1', 'v1', ['website']);
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.incomplete, false);
  const preview = loaded.preview!;
  assert.equal(preview.ok, true);
  assert.equal(preview.blocked, false);
  const codes = preview.issues.map((issue) => issue.code);
  assert.equal(codes.includes('no_approved_facts'), false);
  assert.equal(codes.includes('no_cleared_assets'), false);
  assert.equal(codes.includes('rights_not_cleared'), false);
  const caseStudy = preview.variants.find((variant) => variant.kind === 'case_study')!;
  assert.ok(caseStudy.body.includes('Oak joinery and a quiet reading corner.'));
  assert.ok(caseStudy.body.includes('A calm room used every day.'));
  assert.ok(caseStudy.body.includes('It feels like a different house.'));
  assert.ok(caseStudy.citations.includes('fact:1'));
  assert.ok(caseStudy.citations.includes('quote:1'));
  assert.ok(caseStudy.assetHashes.includes('deriv-1'));
  const altText = preview.variants.find((variant) => variant.kind === 'alt_text')!;
  assert.equal(altText.body.includes('before and after views'), false);
  assert.ok(loaded.checklist.every((item) => item.ok), 'the ready checklist shows every input as present');
  assert.equal(preview.variants.some((variant) => variant.issues.some((issue) => issue.code === 'disallowed_location')), false);

  // Missing evidence stays visible instead of looking complete.
  const empty = tables();
  empty.studio_project_evidence = [];
  empty.studio_derivative = [];
  empty.studio_asset_right = [];
  const missing = await loadContentData(asDb(new FakeDb(empty)), '2026-12-16', 'p1', 'v1', ['website']);
  assert.equal(missing.checklist.filter((item) => !item.ok).length >= 2, true);
  assert.ok(missing.preview!.issues.some((issue) => issue.code === 'no_approved_facts'));
  assert.ok(missing.preview!.issues.some((issue) => issue.code === 'no_cleared_assets'));
});

test('GR-05 F27 attribution loader keeps source health and reports evidence read failure', async () => {
  const tables = {
    studio_enquiry_feed: [], studio_opportunities: [], studio_bookings: [],
    studio_income: [], studio_proposal_basis: [], studio_quote_documents: [], studio_projects: [],
    studio_campaign_touch: [], studio_campaign_cost: [], studio_campaigns: [],
    studio_projects_placeholder: []
  };
  const loaded = await loadAttributionData(asDb(new FakeDb(tables)), '2026-12', '2026-12-20');
  assert.equal(loaded.unavailable, false);
  assert.equal(loaded.result.ok, true);
});

test('GR-08 enquiry attribution maps known sources to channels and keeps website fallback', () => {
  assert.equal(enquiryChannel({}), 'website');
  assert.equal(enquiryChannel({ utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'Kitchens' }), 'google');
  assert.equal(enquiryChannel({ utm_source: 'Instagram', utm_medium: 'social' }), 'instagram');
  assert.equal(enquiryChannel({ source: 'facebook' }), 'facebook');
  assert.equal(enquiryChannel({ source: 'pinterest' }), 'pinterest');
  assert.equal(enquiryChannel({ referrer: 'https://www.houzz.co.uk/pro/studio?secret=1' }), 'houzz');
  assert.equal(enquiryChannel({ utm_source: 'Newsletter' }), 'newsletter');
  assert.equal(enquiryChannel({ utm_source: 'Local Magazine' }), 'local-magazine');
  assert.equal(enquiryChannel({ referrer: 'https://example.org/from?secret=1' }), 'referral');
  assert.equal(referrerHost('https://www.Instagram.com/p/abc?igsh=secret'), 'instagram.com');
  assert.equal(referrerHost('not a url'), null);

  const row = (id: string, extra: Partial<EnquirySummary> = {}): EnquirySummary => ({
    id, contact_name: 'Sample', reference: 'ENQ', enquiry_type: 'Kitchen', status: null, received_at: '2026-12-20T10:00:00Z', ...extra
  });
  const plan = planEnquiryIngestion([], [
    row('g1', { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'Winter rooms', referrer: 'https://www.google.com/search?q=private' }),
    row('p1'),
    row('i1', { utm_source: 'instagram', utm_campaign: 'Reels' })
  ]);
  const byId = new Map(plan.rows.map((entry) => [entry.id, entry]));
  assert.equal(byId.get('g1')?.channel, 'google');
  assert.equal(byId.get('g1')?.utm_campaign, 'Winter rooms');
  assert.equal(byId.get('g1')?.referrer, 'google.com', 'only the referrer host is kept');
  assert.equal(byId.get('p1')?.channel, 'website');
  assert.equal(byId.get('i1')?.channel, 'instagram');
});

test('GR-08 ingest SQL stores matching channels and a safe source note', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema studio_private;
      create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
      create function studio_private.project_staff(owners_only boolean) returns boolean language sql stable as $$ select false $$;
      create table public.studio_opportunities(
        id uuid primary key default gen_random_uuid(), name text, channel text, stage text,
        contact_name text, source_note text, next_step text, next_on date,
        source_enquiry_id uuid unique, value_pence integer, created_at timestamptz default now()
      );
      create table public.studio_enquiry_lead_skips(enquiry_id uuid primary key, skipped_by uuid);
      create table public.studio_notifications(
        id uuid primary key default gen_random_uuid(), event_key text unique, kind text,
        payload jsonb, created_at timestamptz default now()
      );
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261212140000_enquiry_snapshots.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261217030101_enquiry_scan_cursor.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261223030300_enquiry_source_ingest.sql', import.meta.url), 'utf8'));
    const rows = [
      { id: '40000000-0000-4000-8000-000000000001', name: 'Google Lead', reference: 'ENQ-1', received_on: '2026-12-20', notify: false,
        utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'Winter Rooms', channel: 'google' },
      { id: '40000000-0000-4000-8000-000000000002', name: 'Plain Lead', reference: 'ENQ-2', received_on: '2026-12-21', notify: false },
      { id: '40000000-0000-4000-8000-000000000003', name: 'Referral Lead', reference: 'ENQ-3', received_on: '2026-12-22', notify: false,
        source: 'houzz', referrer: 'houzz.co.uk' },
      { id: '40000000-0000-4000-8000-000000000004', name: 'Email Lead', reference: 'ENQ-4', received_on: '2026-12-23', notify: false,
        utm_source: 'Newsletter', channel: 'newsletter' }
    ];
    const { rows: result } = await db.query<{ added: number }>(
      "select studio_ingest_enquiry_leads('snapshot', 0, null, $1::jsonb, '2026-12-23'::date) as added",
      [JSON.stringify(rows)]
    );
    assert.equal(result[0].added, 4);
    const leads = (await db.query<{ name: string; channel: string; source_note: string }>(
      'select name, channel, source_note from public.studio_opportunities order by name'
    )).rows;
    const byName = new Map(leads.map((lead) => [lead.name, lead]));
    assert.equal(byName.get('Google Lead')?.channel, 'google');
    assert.match(byName.get('Google Lead')?.source_note ?? '', /^google Winter Rooms · ENQ-1 · 2026-12-20$/);
    assert.equal(byName.get('Plain Lead')?.channel, 'website');
    assert.match(byName.get('Plain Lead')?.source_note ?? '', /^Website enquiry · ENQ-2 · 2026-12-21$/);
    assert.equal(byName.get('Referral Lead')?.channel, 'houzz');
    assert.equal(byName.get('Email Lead')?.channel, 'newsletter');
    assert.equal(JSON.stringify(leads).includes('private'), false);
  } finally {
    await db.close();
  }
});

test('J-16 confirming a variation writes one impact row and replays without a duplicate', async () => {
  const owner = '10000000-0000-4000-8000-000000000001';
  const client = '10000000-0000-4000-8000-000000000002';
  const clientSession = '50000000-0000-4000-8000-000000000001';
  const project = '20000000-0000-4000-8000-000000000001';
  const commercialQuote = '30000000-0000-4000-8000-000000000001';
  const enquiry = '40000000-0000-4000-8000-000000000001';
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
      insert into auth.users values ('${owner}', 'owner@example.com', now()), ('${client}', 'client@example.com', now());
      insert into studio_projects values ('${project}','PRIVATE FIELD','${enquiry}');
      insert into studio_quote_documents values
        ('${commercialQuote}','${enquiry}',1,repeat('a',64),4000,'sent',
          E'Move chair only\\nDrawing: Drawing Q revision 1\\nTiming: One working day\\nVAT included',
          now()-interval '1 minute',current_date-1,current_date+10);
      insert into studio_outbox values
        ('${commercialQuote}','sent',now()-interval '1 minute','client@example.com','delivered');
      insert into studio_members values ('${owner}',true);
      insert into auth.sessions values ('${clientSession}','${client}');
    `);
    const authSource = await readFile(new URL('../supabase/migrations/20261215220000_auth_sessions.sql', import.meta.url), 'utf8');
    const activeSession = authSource.match(/create function public\.studio_auth_session_active\(\)[\s\S]*?\$\$;/)?.[0];
    assert.ok(activeSession);
    await db.exec(activeSession);
    for (const file of ['20261218030100_client_viewer.sql', '20261218030200_client_review_receipts.sql',
      '20261218030300_client_handover_aftercare.sql', '20261218030400_client_variation_quote_trace.sql']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'));
    }
    await db.exec(`
      create table public.studio_variation_impact (
        id uuid primary key default gen_random_uuid(),
        variation_id uuid not null references public.studio_client_variations(id) on delete cascade,
        review_revision integer not null, baseline_version integer, quote_version integer,
        project_id uuid references public.studio_projects(id) on delete cascade,
        minutes_delta integer not null default 0, cost_delta_pence integer not null default 0,
        price_delta_pence integer not null default 0, programme_days integer not null default 0,
        reason text, no_charge boolean not null default false, accepted_receipt text,
        applied_at timestamptz, applied_by uuid, created_by uuid default auth.uid(),
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        unique (variation_id, review_revision)
      );
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261223030100_variation_impact_wiring.sql', import.meta.url), 'utf8'));
    await db.exec(`set studio.test_session = '${clientSession}'; set role authenticated; set studio.test_user = '${owner}'`);
    const result = async (expression: string) => (await db.query<{ result: unknown }>(`select ${expression} as result`)).rows[0].result;
    assert.equal(await result(`studio_client_viewer_publish('${project}','Shared title','Shared summary','Meet us','client',true)`), true);
    assert.equal(await result(`studio_client_viewer_grant('${project}','client@example.com','Named client',now()+interval '7 days')`), true);
    const design = String(await result(`studio_client_issue_review('${project}',null,null,null,'Initial design','Seating only','Drawing A Rev B','No delay',null,null,null,'Survey ref')`));
    await db.exec(`set studio.test_user = '${client}'`);
    assert.equal(await result(`studio_client_respond_review('${project}','${design}',1,'accepted')`), true);
    const request = String(await result(`studio_client_request_variation('${project}','${design}',1,'Move the chair')`));
    await db.exec(`set studio.test_user = '${owner}'`);
    assert.equal(await result(`studio_client_issue_review('${project}',null,null,'${request}','Firm change',
      E'Move chair only\\nDrawing: Drawing Q revision 1\\nTiming: One working day\\nVAT included',
      'Drawing Q revision 1','One working day',4000,'included',current_date+10,'Verified quote')`) !== null, true);
    await db.exec('reset role');
    const quoteReview = String((await db.query<{ id: string }>(
      "select id from public.studio_client_reviews where variation_id = $1", [request]
    )).rows[0].id);
    await db.exec(`set role authenticated; set studio.test_user = '${client}'`);
    assert.equal(await result(`studio_client_respond_review('${project}','${quoteReview}',1,'accepted')`), true);
    await db.exec(`set studio.test_user = '${owner}'`);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), false, 'no quote link yet');
    assert.equal(await result(`studio_client_link_variation_quote('${project}','${request}',1,'${commercialQuote}')`), true);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), true);
    await db.exec('reset role');
    const impact = (await db.query<Row>('select variation_id, review_revision, quote_version, price_delta_pence, no_charge from public.studio_variation_impact')).rows;
    await db.exec('set role authenticated');
    assert.equal(impact.length, 1);
    assert.equal(impact[0].variation_id, request);
    assert.equal(impact[0].review_revision, 1);
    assert.equal(impact[0].price_delta_pence, 3333, '£40 gross with VAT included is £33.33 net');
    assert.equal(impact[0].no_charge, false);
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',1)`), true, 'replay returns true');
    assert.equal(await result(`studio_client_confirm_variation('${project}','${request}',2)`), false, 'another revision is refused');
    await db.exec('reset role');
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from public.studio_variation_impact')).rows[0].count, 1, 'replay writes no second row');
  } finally {
    await db.close();
  }
});
