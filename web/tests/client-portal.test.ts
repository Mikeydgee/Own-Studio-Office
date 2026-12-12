import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  canClientSign, isPaymentStatus, isPortalImageUrl, isPortalToken, isPublicAddress, isUuid,
  paymentLabel, portalImagePath, portalNotices, safePortal
} from '../lib/client-portal.ts';

const token = 'a'.repeat(43);

test('only a 43 character project token reaches the portal', () => {
  assert.equal(isPortalToken(token), true);
  assert.equal(isPortalToken('a'.repeat(42)), false);
  assert.equal(isPortalToken('a'.repeat(44)), false);
  assert.equal(isPortalToken('a'.repeat(42) + '!'), false);
  assert.equal(isPortalToken(null), false);
  assert.equal(isUuid('2b8e22e7-dc91-46ce-82e4-11d9ad9507af'), true);
  assert.equal(isUuid('not-an-id'), false);
});

test('payment labels stay plain and safe', () => {
  assert.equal(paymentLabel('not_set'), 'No payment update yet');
  assert.equal(paymentLabel('deposit_due'), 'Deposit due');
  assert.equal(paymentLabel('deposit_paid'), 'Deposit paid');
  assert.equal(paymentLabel('paid_in_full'), 'Paid in full');
  assert.equal(paymentLabel(null), 'No payment update yet');
  assert.equal(paymentLabel('paid_everything'), 'No payment update yet');
  assert.equal(isPaymentStatus('deposit_due'), true);
  assert.equal(isPaymentStatus('unknown'), false);
});

test('sign-off is open only for a pending project with no snags', () => {
  assert.equal(canClientSign({ signoff_status: 'pending', can_sign: true }), true);
  assert.equal(canClientSign({ signoff_status: 'pending', can_sign: false }), false);
  assert.equal(canClientSign({ signoff_status: 'signed', can_sign: true }), false);
  assert.equal(canClientSign({ signoff_status: null, can_sign: true }), false);
});

test('the portal projection keeps only client-safe fields', () => {
  const raw = {
    project: {
      title: 'Harbour View Apartment', current_stage: 3, progress: 58, next_step: 'Review the kitchen samples.',
      payment_status: 'deposit_due', signoff_status: 'pending', can_sign: true,
      budget: '£40,000', description: 'Private', client_name: 'Private name'
    },
    updates: [{
      id: '11111111-1111-4111-8111-111111111111', title: 'Samples', note: 'Oak and brass.',
      image_url: 'https://images.example.com/oak.jpg', created_at: '2026-12-12T09:00:00Z',
      supplier: 'Secret supplier', cost_impact_pence: 12300
    }],
    decisions: [{
      id: '22222222-2222-4222-8222-222222222222', title: 'Pendant position', detail: 'Move it left.',
      needed_by: '2026-12-18', cost_impact_pence: 45000, programme_days: 3, status: 'open'
    }],
    quote: { version: 3, status: 'sent', sent_at: '2026-12-10T09:00:00Z', storage_path: 'quotes/secret.pdf' }
  };
  const portal = safePortal(raw);
  assert.ok(portal);
  assert.deepEqual(Object.keys(portal.project).sort(), [
    'can_sign', 'current_stage', 'next_step', 'payment_status', 'progress', 'signoff_status', 'title'
  ]);
  assert.ok(!('budget' in portal.project));
  assert.equal(portal.updates.length, 1);
  assert.ok(!('supplier' in portal.updates[0]));
  assert.ok(!('cost_impact_pence' in portal.updates[0]));
  assert.equal(portal.decisions.length, 1);
  assert.ok(!('cost_impact_pence' in portal.decisions[0]));
  assert.ok(!('programme_days' in portal.decisions[0]));
  assert.ok(portal.quote && !('storage_path' in portal.quote));
  assert.equal(portal.project.payment_status, 'deposit_due');
});

test('an incomplete portal payload is rejected rather than half rendered', () => {
  assert.equal(safePortal(null), null);
  assert.equal(safePortal({}), null);
  assert.equal(safePortal({ project: { title: '', current_stage: 0, progress: 0, next_step: 'Next' } }), null);
  const portal = safePortal({ project: { title: 'Valid', current_stage: 0, progress: 0, next_step: 'Next' } });
  assert.ok(portal);
  assert.deepEqual(portal.updates, []);
  assert.deepEqual(portal.decisions, []);
  assert.equal(portal.quote, null);
});

test('image links are HTTPS only and use the token route for the browser', () => {
  assert.equal(isPortalImageUrl('https://images.example.com/a.jpg'), true);
  assert.equal(isPortalImageUrl('https://images.example.com:443/a.jpg'), true);
  assert.equal(isPortalImageUrl('http://images.example.com/a.jpg'), false);
  assert.equal(isPortalImageUrl('https://user:pass@images.example.com/a.jpg'), false);
  assert.equal(isPortalImageUrl('https://images.example.com:8443/a.jpg'), false);
  assert.equal(isPortalImageUrl('javascript:alert(1)'), false);
  assert.equal(portalImagePath(token, '11111111-1111-4111-8111-111111111111'),
    `/client/${token}/photo/11111111-1111-4111-8111-111111111111`);
});

test('the image proxy refuses private and loopback addresses', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.5', '169.254.1.1',
    '0.0.0.0', '100.64.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2001:4860:4860::8888']) {
    assert.equal(isPublicAddress(address), true, address);
  }
  assert.equal(isPublicAddress('not-an-address'), false);
});

test('portal notices are available for every public action', () => {
  for (const code of ['approved', 'declined', 'signed', 'invalid']) {
    assert.equal(typeof portalNotices[code], 'string');
  }
});

const owner = '10000000-0000-4000-8000-000000000001';
const linkHash = 'a'.repeat(64);

async function portalDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${owner}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory))
    .filter((file) => file.endsWith('.sql') && file.slice(0, 14) <= '20261212230000')
    .sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1, 'owner')", [owner]);
  return db;
}

async function asOwner(db: PGlite) {
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: owner, aal: 'aal2' })]);
}

async function asService(db: PGlite) {
  await db.exec('set role service_role');
}

test('the portal RPC returns safe data, records a client decision and signs off', async () => {
  const db = await portalDatabase();
  try {
    const { rows: [project] } = await db.query<{ id: string }>(`insert into studio_projects
      (title, project_type, client_name, current_stage, progress, open_snags, signoff_status)
      values ('Portal test','Residential','Test Client',4,80,0,'pending') returning id`);

    await asOwner(db);
    await db.query(`insert into studio_client_links(project_id, token_hash, next_step, expires_at)
      values ($1,$2,'Review the final samples.',now()+interval '30 days')`, [project.id, linkHash]);
    await db.query(`insert into studio_project_updates(project_id, title, note, image_url)
      values ($1,'Samples','Oak and brass arrived.','https://images.example.com/samples.jpg')`, [project.id]);
    const { rows: [decision] } = await db.query<{ id: string }>(`insert into studio_project_decisions
      (project_id, title, detail, kind, needed_by) values ($1,'Pendant position','Move the pendant left.','design','2026-12-18') returning id`,
      [project.id]);
    await db.query('update studio_project_decisions set client_visible = true where id = $1', [decision.id]);

    await asService(db);
    const { rows } = await db.query<{ portal: {
      project: { title: string; payment_status: string; can_sign: boolean };
      updates: unknown[]; decisions: unknown[]; quote: unknown;
    } }>('select * from studio_client_portal($1)', [linkHash]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].portal.project.title, 'Portal test');
    assert.equal(rows[0].portal.project.payment_status, 'not_set');
    assert.equal(rows[0].portal.project.can_sign, true);
    assert.equal(rows[0].portal.updates.length, 1);
    assert.equal(rows[0].portal.decisions.length, 1);
    assert.equal(rows[0].portal.quote, null);

    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_decide($1,$2,$3,$4,$5) as ok', [linkHash, decision.id, 'approved', 'Test Client', 'Looks good']
    )).rows[0].ok, true);
    assert.deepEqual((await db.query('select status, outcome_evidence from studio_project_decisions where id=$1', [decision.id])).rows,
      [{ status: 'approved', outcome_evidence: 'Client approved via project link — Test Client. Looks good' }]);
    assert.equal((await db.query<{ ok: boolean }>(
      'select studio_client_decide($1,$2,$3,$4,$5) as ok', [linkHash, decision.id, 'declined', 'Test Client', '']
    )).rows[0].ok, false);

    assert.equal((await db.query<{ ok: boolean }>('select studio_client_sign($1,$2) as ok', [linkHash, 'Test Client'])).rows[0].ok, true);
    assert.deepEqual((await db.query(`select signoff_status, status, progress, current_stage, signoff_note
      from studio_projects where id=$1`, [project.id])).rows, [{
      signoff_status: 'signed', status: 'completed', progress: 100, current_stage: 6,
      signoff_note: 'Client sign-off via project link — Test Client'
    }]);
    assert.ok((await db.query('select actor, text from studio_project_activity where project_id=$1', [project.id])).rows
      .some((row) => (row as { actor: string; text: string }).actor === 'Test Client'
        && (row as { text: string }).text === 'Client sign-off via project link.'));

    assert.deepEqual((await db.query('select * from studio_client_portal($1)', ['b'.repeat(64)])).rows, []);
    assert.equal((await db.query<{ ok: boolean }>('select studio_client_sign($1,$2) as ok', ['b'.repeat(64), 'Test Client'])).rows[0].ok, false);

    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from studio_client_portal($1)', [linkHash]), /permission denied/);
    await assert.rejects(db.query('select studio_client_sign($1,$2)', [linkHash, 'Test Client']), /permission denied/);
  } finally {
    await db.close();
  }
});
