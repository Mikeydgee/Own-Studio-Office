import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ensureTestSession } from './test-session.ts';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000021',
  staff: '10000000-0000-4000-8000-000000000022'
};

async function sourcingDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (id uuid primary key);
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
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query(
    "insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')",
    [ids.owner, ids.staff]
  );
  return db;
}

async function assume(db: PGlite, role: 'anon' | 'service_role' | 'authenticated', sub?: string, aal = 'aal2') {
  if (role === 'authenticated') {
    const sessionId = await ensureTestSession(db, sub);
    await db.exec('set role authenticated');
    await db.query('select set_config($1, $2, false)', ['request.jwt.claims', JSON.stringify({ sub, aal, session_id: sessionId })]);
    return;
  }
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', '{}', false)");
}

test('a linked client decision must be approved before an item can be ordered or delivered', async () => {
  const db = await sourcingDatabase();
  const tokenHash = createHash('sha256').update('guard-token').digest('hex');
  try {
    await assume(db, 'service_role');
    const project = (await db.query<{ id: string }>(
      "insert into studio_projects(title, project_type) values ('Procurement guard', 'Residential') returning id"
    )).rows[0].id;
    const openDecision = (await db.query<{ id: string }>(
      "insert into studio_project_decisions(project_id, title, detail, kind) values ($1, 'Oak finish', 'Choose the oak finish', 'design') returning id",
      [project]
    )).rows[0].id;
    const declinedDecision = (await db.query<{ id: string }>(
      `insert into studio_project_decisions(project_id, title, detail, kind, status, outcome_evidence, outcome_on, resolved_at)
       values ($1, 'Walnut upcharge', 'Add walnut throughout', 'scope_change', 'declined', 'Client declined the upcharge', '2026-12-01', now()) returning id`,
      [project]
    )).rows[0].id;
    const addItem = async (room: string, title: string, url: string, decisionId: string | null) => (await db.query<{ id: string }>(
      `insert into studio_sourcing_items(project_id, room, title, url, supplier, price_pence, status, decision_id)
       values ($1, $2, $3, $4, 'Supplier', 12000, 'proposed', $5) returning id`,
      [project, room, title, url, decisionId]
    )).rows[0].id;
    const linked = await addItem('Living room', 'Oak chair', 'https://example.com/chair', openDecision);
    const declinedLinked = await addItem('Dining room', 'Walnut table', 'https://example.com/table', declinedDecision);
    const free = await addItem('Hall', 'Linen lamp', 'https://example.com/lamp', null);

    await assume(db, 'authenticated', ids.staff);
    // Staff still edit details while the decision is open. A terms change makes a new revision.
    const edited = await db.query<{ terms_revision: number }>(
      "update studio_sourcing_items set finish='Natural oak', quantity=2 where id=$1 returning terms_revision", [linked]
    );
    assert.equal(edited.rows.length, 1);
    const linkedRevision = edited.rows[0].terms_revision;
    const decide = async (item: string, revision: number) => (await db.query<{ ok: boolean }>(
      'select studio_sourcing_studio_decide($1::uuid, $2::uuid, $3, $4) as ok',
      [project, item, revision, 'approved']
    )).rows[0].ok;
    assert.equal(await decide(linked, linkedRevision), true);
    assert.equal(await decide(declinedLinked, 1), true);
    assert.equal(await decide(free, 1), true);

    // Ordering with an open or declined linked client decision is refused by the database.
    await assert.rejects(() => db.query(
      "update studio_sourcing_items set status='ordered', committed_on='2026-12-01', order_ref='PO-1' where id=$1", [linked]
    ), /approving outcome for the linked decision/);
    await assert.rejects(() => db.query(
      "update studio_sourcing_items set status='ordered', committed_on='2026-12-01', order_ref='PO-1' where id=$1", [declinedLinked]
    ), /approving outcome for the linked decision/);
    // An item with no linked decision can be ordered as before.
    assert.equal((await db.query(
      "update studio_sourcing_items set status='ordered', committed_on='2026-12-01', order_ref='PO-2' where id=$1 returning id", [free]
    )).rows.length, 1);

    // Once the owner records the approval, staff can order and deliver the item.
    await assume(db, 'service_role');
    await db.query(
      "update studio_project_decisions set status='approved', outcome_evidence='Client email 1 Dec', outcome_on='2026-12-01', resolved_at=now() where id=$1",
      [openDecision]
    );
    await assume(db, 'authenticated', ids.staff);
    assert.equal((await db.query(
      "update studio_sourcing_items set status='ordered', committed_on='2026-12-01', order_ref='PO-1' where id=$1 returning id", [linked]
    )).rows.length, 1);
    assert.equal((await db.query(
      "update studio_sourcing_items set status='delivered', delivery_confirmed_on='2026-12-10' where id=$1 returning id", [linked]
    )).rows.length, 1);

    // The client board still reveals only quantity and finish for schedule fields.
    await assume(db, 'authenticated', ids.owner);
    await db.query(
      "insert into studio_sourcing_links(project_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')",
      [project, tokenHash]
    );
    await assume(db, 'service_role');
    const board = (await db.query<{ items: unknown }>(
      'select items from studio_sourcing_board($1)', [tokenHash]
    )).rows[0];
    const rows = (typeof board.items === 'string' ? JSON.parse(board.items) : board.items) as {
      id: string; quantity: number; finish: string | null; [key: string]: unknown;
    }[];
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(typeof row.quantity, 'number');
      for (const key of ['needed_on', 'expected_on', 'delivery_confirmed_on', 'committed_on', 'decision_id',
        'voided_at', 'voided_by', 'void_reason', 'order_ref']) {
        assert.equal(Object.hasOwn(row, key), false, `public board omits ${key}`);
      }
    }
  } finally {
    await db.close();
  }
});
