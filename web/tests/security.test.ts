import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { studioDate } from '../lib/studio.ts';
import { verifyBriefSignature } from '../lib/signed-event.ts';

test('brief signatures authenticate the exact input and expire', () => {
  const secret = 'a'.repeat(42);
  const now = 1796766300000;
  const timestamp = String(now / 1000);
  const body = '{"eventId":"ed_12"}';
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  assert.equal(verifyBriefSignature(secret, timestamp, body, signature, now), true);
  assert.equal(verifyBriefSignature(secret, timestamp, body + ' ', signature, now), false);
  assert.equal(verifyBriefSignature(secret, timestamp, body, signature, now + 300001), false);
  assert.equal(verifyBriefSignature(secret, timestamp, body, 'invalid', now), false);
  assert.equal(verifyBriefSignature('short', timestamp, body, signature, now), false);
});

test('review dates stay on the studio calendar day across BST', () => {
  assert.equal(studioDate('2026-07-07'), '2026-07-07T12:00:00.000Z');
  assert.equal(studioDate('2026-12-08'), '2026-12-08T12:00:00.000Z');
  assert.equal(studioDate('2026-02-31'), null);
});

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002',
  customer: '10000000-0000-4000-8000-000000000003'
};

async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}'), ('${ids.customer}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).sort()) {
    if (file.endsWith('.sql')) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  return db;
}

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal })]);
}

test('studio data requires current membership and MFA, and finance and sending require the owner', async () => {
  const db = await install();
  try {
    const { rows: [task] } = await db.query<{ id: string }>(`insert into studio_tasks(title, detail, lane, agent, status)
      values ('Brief','Missing height','eDesign','pam','review') returning id`);
    await db.exec("insert into studio_tasks(title, detail, lane, agent) values ('Receipts','Private finance','Studio','oscar')");
    await assume(db, 'anon');
    await assert.rejects(db.exec('select * from studio_tasks'), /permission denied/);

    await assume(db, 'authenticated', ids.customer, 'aal2');
    assert.deepEqual((await db.query('select * from studio_tasks')).rows, []);

    await assume(db, 'authenticated', ids.owner, 'aal1');
    assert.equal((await db.query('select role from studio_members')).rows.length, 1);
    assert.deepEqual((await db.query('select * from studio_tasks')).rows, []);
    await assert.rejects(db.exec("insert into studio_tasks(title, detail, lane, agent) values ('x','x','Home','pam')"), /row-level security/);
    assert.deepEqual((await db.query('select studio_review_task($1, $2)', [task.id, 'close'])).rows, [{ studio_review_task: false }]);

    await assume(db, 'authenticated', ids.staff, 'aal2');
    assert.deepEqual((await db.query('select title from studio_tasks')).rows, [{ title: 'Brief' }]);
    await assert.rejects(db.exec("insert into studio_tasks(title, detail, lane, agent) values ('x','x','Studio','oscar')"), /row-level security/);
    const mail = "insert into studio_outbox(task_id,recipient,subject,body) values ($1,'a@example.com','Check','Approved words')";
    await assert.rejects(db.query(mail, [task.id]), /row-level security/);
    await assert.rejects(db.exec('select studio_claim_task()'), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.equal((await db.query('select * from studio_tasks')).rows.length, 2);
    await db.query(mail, [task.id]);
    assert.deepEqual((await db.query('select studio_review_task($1, $2)', [task.id, 'close'])).rows, [{ studio_review_task: false }]);
    await assert.rejects(db.query(mail, [task.id]), /duplicate key/);
    await assert.rejects(db.exec("update studio_outbox set body='Changed'"), /permission denied/);
    await assume(db, 'service_role');
    const { rows: [claimed] } = await db.query<{ recipient: string; subject: string; body: string }>(
      'select recipient, subject, body from studio_claim_mail()'
    );
    assert.deepEqual(claimed, { recipient: 'a@example.com', subject: 'Check', body: 'Approved words' });
    assert.deepEqual((await db.query('select * from studio_claim_mail()')).rows, []);
    await db.exec("update studio_outbox set claimed_at = now() - interval '5 minutes'");

    await db.exec('reset role');
    await db.query('update studio_members set enabled = false where user_id=$1', [ids.owner]);
    await assume(db, 'authenticated', ids.owner, 'aal2');
    assert.deepEqual((await db.query('select * from studio_outbox')).rows, []);
    await assume(db, 'service_role');
    assert.deepEqual((await db.query('select * from studio_claim_mail()')).rows, []);
    assert.deepEqual((await db.query('select status from studio_outbox')).rows, [{ status: 'attention' }]);
  } finally {
    await db.close();
  }
});

test('the task worker leases work and replaces expired claims', async () => {
  const db = await install();
  try {
    await db.exec("insert into studio_tasks(title, detail, lane, agent) values ('Brief','Check scope','eDesign','pam')");
    await assume(db, 'service_role');
    const first = (await db.query<{ id: string; claim_token: string; attempts: number }>('select * from studio_claim_task()')).rows[0];
    assert.equal(first.attempts, 1);
    assert.deepEqual((await db.query('select * from studio_claim_task()')).rows, []);
    await db.exec("update studio_tasks set claimed_at = now() - interval '5 minutes'");
    const second = (await db.query<{ id: string; claim_token: string; attempts: number }>('select * from studio_claim_task()')).rows[0];
    assert.equal(second.id, first.id);
    assert.equal(second.attempts, 2);
    assert.notEqual(second.claim_token, first.claim_token);
    assert.deepEqual((await db.query("update studio_tasks set result = 'stale' where id=$1 and claim_token=$2 returning id",
      [first.id, first.claim_token])).rows, []);
  } finally {
    await db.close();
  }
});

test('the external project reader gets the projection and cannot edit it or read private source data', async () => {
  const db = await install();
  try {
    await db.exec(await readFile(new URL('../integrations/source-bridge.sql', import.meta.url), 'utf8'));
    await db.exec(`
      create table public.private_clients (email text);
      insert into public.private_clients values ('private@example.com');
      insert into own_studio_bridge.project_feed values ('ED-007','eDesign','Brief review',now());
      set role own_studio_reader;
    `);
    assert.deepEqual((await db.query('select reference, lane, stage from own_studio_bridge.project_feed')).rows,
      [{ reference: 'ED-007', lane: 'eDesign', stage: 'Brief review' }]);
    await assert.rejects(db.exec("update own_studio_bridge.project_feed set stage = 'Changed'"), /permission denied/);
    await assert.rejects(db.exec('select * from public.private_clients'), /permission denied/);
  } finally {
    await db.close();
  }
});
