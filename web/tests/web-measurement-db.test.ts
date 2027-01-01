import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000021',
  staff: '10000000-0000-4000-8000-000000000022'
};
const session = '61000000-0000-4000-8000-000000000001';

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (
      id uuid primary key, email text, last_sign_in_at timestamptz, email_confirmed_at timestamptz
    );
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
    insert into auth.users (id, email, last_sign_in_at, email_confirmed_at) values
      ('${ids.owner}', 'owner@example.com', now(), now()),
      ('${ids.staff}', 'staff@example.com', now(), now());
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  await db.query("insert into auth.sessions(id, user_id, aal) values ($1, $2, 'aal2')", [session, ids.owner]);
  return db;
}

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string, sessionId?: string) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal, session_id: sessionId })]);
}

test('web measurement stores only allowlisted aggregate fields and prunes after 180 days', async () => {
  const db = await install();
  try {
    const columns = (await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema='public' and table_name='studio_web_events' order by ordinal_position"
    )).rows.map((row) => row.column_name);
    assert.deepEqual(columns, ['id', 'event', 'route_class', 'duration_ms', 'value_bucket', 'device_class', 'created_at']);

    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_web_events'), /permission denied/);
    await assert.rejects(db.query("select studio_web_event_record('page_view','book',null,null,null)"), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2', session);
    await assert.rejects(db.query('select * from studio_web_events'), /permission denied/);
    await assert.rejects(db.query("select studio_web_event_record('page_view','book',null,null,null)"), /permission denied/);

    await assume(db, 'service_role');
    const record = async (event: string, route: string, duration: number | null = null, bucket: string | null = null, device: string | null = null) =>
      (await db.query<{ ok: boolean }>(
        'select studio_web_event_record($1,$2,$3,$4,$5) as ok', [event, route, duration, bucket, device]
      )).rows[0].ok;
    assert.equal(await record('page_view', 'book'), true);
    assert.equal(await record('page_view', 'book', null, null, 'phone'), true);
    assert.equal(await record('booking_form_start', 'book'), true);
    assert.equal(await record('booking_request_success', 'book'), true);
    assert.equal(await record('booking_request_error', 'book'), true);
    assert.equal(await record('booking_linkage_failed', 'book'), true);
    assert.equal(await record('web_vital_lcp', 'answers', 2000, 'good', 'phone'), true);
    assert.equal(await record('web_vital_lcp', 'book', 3000, 'ok', 'desktop'), true);
    assert.equal(await record('web_vital_cls', 'privacy', null, 'good', 'tablet'), true);

    // Invalid values are refused and never stored, including token-shaped routes.
    assert.equal(await record('click', 'book'), false);
    assert.equal(await record('page_view', '/client/secret-token'), false);
    assert.equal(await record('web_vital_lcp', 'book', 700000, 'good'), false);
    assert.equal(await record('web_vital_lcp', 'book', 2000, 'great'), false);
    assert.equal(await record('page_view', 'book', null, null, 'watch'), false);
    const count = async () => (await db.query<{ n: number }>('select count(*)::integer as n from studio_web_events')).rows[0].n;
    assert.equal(await count(), 9);

    // Rows older than 180 days are pruned on the next write.
    await db.query("insert into studio_web_events(event, route_class, created_at) values ('page_view','book', now() - interval '181 days')");
    assert.equal(await count(), 10);
    assert.equal(await record('page_view', 'privacy'), true);
    assert.equal(await count(), 10);

    // Owner aggregate read: staff and session-less owners are refused.
    await assume(db, 'authenticated', ids.staff, 'aal2');
    const staffSummary = (await db.query<{ summary: { error?: string } }>(
      'select studio_web_measurement_summary(28) as summary'
    )).rows[0].summary;
    assert.equal(staffSummary.error, 'owner_required');

    await assume(db, 'authenticated', ids.owner, 'aal2');
    const noSession = (await db.query<{ summary: { error?: string } }>(
      'select studio_web_measurement_summary(28) as summary'
    )).rows[0].summary;
    assert.equal(noSession.error, 'owner_required');

    await assume(db, 'authenticated', ids.owner, 'aal2', session);
    const summary = (await db.query<{ summary: {
      days: number; total: number; events: Record<string, number>;
      routeClasses: Record<string, number>;
      vitals: Array<{ event: string; samples: number; p75Ms: number | null; good: number; ok: number; poor: number }>;
    } }>('select studio_web_measurement_summary(28) as summary')).rows[0].summary;
    assert.equal(summary.days, 28);
    assert.equal(summary.total, 10);
    assert.equal(summary.events.page_view, 3);
    assert.equal(summary.events.booking_request_success, 1);
    assert.equal(summary.routeClasses.book, 7);
    assert.equal(summary.routeClasses.answers, 1);
    assert.equal(summary.routeClasses.privacy, 2);
    const lcp = summary.vitals.find((vital) => vital.event === 'web_vital_lcp');
    assert.deepEqual(lcp, { event: 'web_vital_lcp', samples: 2, p75Ms: 2750, good: 1, ok: 1, poor: 0 });
    const cls = summary.vitals.find((vital) => vital.event === 'web_vital_cls');
    assert.deepEqual(cls, { event: 'web_vital_cls', samples: 1, p75Ms: null, good: 1, ok: 0, poor: 0 });

    // The stored event name never carries a path, email or IP column.
    await assume(db, 'service_role');
    const row = (await db.query<Record<string, unknown>>("select * from studio_web_events where event='web_vital_lcp' order by duration_ms limit 1")).rows[0];
    assert.deepEqual(Object.keys(row).sort(), ['created_at', 'device_class', 'duration_ms', 'event', 'id', 'route_class', 'value_bucket']);
    assert.equal(row.route_class, 'answers');
    assert.equal(row.value_bucket, 'good');
    assert.doesNotMatch(JSON.stringify(row), /secret-token|example\.com|203\.0\.113/);
  } finally {
    await db.close();
  }
});
