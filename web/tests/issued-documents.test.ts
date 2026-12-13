import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { safePortal } from '../lib/client-portal.ts';
import { fillPdf } from '../lib/fill-pdf.ts';
import { issuedFileName, issuedNumberPattern, issuedStatusLabel } from '../lib/issued-documents.ts';
import { mailAttachment } from '../lib/mail-attachment.ts';
import type { DocumentLayout } from '../lib/template-fields.ts';

const owner = '10000000-0000-4000-8000-000000000001';
const staff = '10000000-0000-4000-8000-000000000002';
const linkHash = 'a'.repeat(64);
const otherHash = 'b'.repeat(64);

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const pathFor = (project: string, id: string) => `documents/${project}/${id}.pdf`;

async function documentDatabase() {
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
    insert into auth.users values ('${owner}'), ('${staff}');
  `);
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(directory))
    .filter((file) => file.endsWith('.sql') && file.slice(0, 14) <= '20261213180000')
    .sort();
  for (const file of migrations) await db.exec(await readFile(new URL(file, directory), 'utf8'));
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [owner, staff]);
  return db;
}

async function as(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal: 'aal2' })]);
}

const issue = `select studio_issue_document($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as result`;

function args(project: string, id: string, overrides: Partial<Record<string, unknown>> = {}) {
  const base = {
    doc: id, project, key: 'studio_letter', title: 'Studio letter', client: 'Test Client',
    recipient: 'Client@Example.com', issued: '2026-12-01', path: pathFor(project, id),
    digest: 'a'.repeat(64), bytes: 1024, subject: 'Your studio letter', body: 'Hello from the studio.'
  };
  return { ...base, ...overrides };
}

async function callIssue(db: PGlite, input: ReturnType<typeof args>) {
  return (await db.query<{ result: { number: string; version: number } | null }>(issue, [
    input.doc, input.project, input.key, input.title, input.client, input.recipient,
    input.issued, input.path, input.digest, input.bytes, input.subject, input.body
  ])).rows[0].result;
}

test('register helpers keep numbers and labels plain', () => {
  assert.equal(issuedNumberPattern.test('OWN-DOC-2026-00001'), true);
  assert.equal(issuedNumberPattern.test('OWN-DOC-26-1'), false);
  assert.equal(issuedFileName('OWN-DOC-2026-00007'), 'OWN-DOC-2026-00007.pdf');
  assert.equal(issuedStatusLabel('sent'), 'Sent');
  assert.equal(issuedStatusLabel('unknown'), 'Queued to send');
});

test('a sent document is filed once with its queue row and reaches only its own portal', async () => {
  const db = await documentDatabase();
  try {
    const { rows: [project] } = await db.query<{ id: string }>(`insert into studio_projects
      (title, project_type, client_name, current_stage, progress) values ('Letter project','Residential','Test Client',1,10) returning id`);
    const { rows: [other] } = await db.query<{ id: string }>(`insert into studio_projects
      (title, project_type, client_name, current_stage, progress) values ('Other project','Residential','Other Client',1,10) returning id`);
    await db.query(`insert into studio_client_links(project_id, token_hash, next_step, expires_at)
      values ($1,$2,'Wait for the letter.',now()+interval '30 days')`, [project.id, linkHash]);
    await db.query(`insert into studio_client_links(project_id, token_hash, next_step, expires_at)
      values ($1,$2,'Other.',now()+interval '30 days')`, [other.id, otherHash]);

    await as(db, 'authenticated', owner);
    const firstId = '11111111-1111-4111-8111-111111111111';
    const first = await callIssue(db, args(project.id, firstId));
    assert.ok(first);
    assert.equal(first.version, 1);
    assert.match(first.number, /^OWN-DOC-2026-\d{5}$/);

    const second = await callIssue(db, args(project.id, '22222222-2222-4222-8222-222222222222'));
    assert.ok(second);
    assert.equal(second.version, 2);
    assert.notEqual(second.number, first.number);

    const otherProject = await callIssue(db, args(other.id, '33333333-3333-4333-8333-333333333333'));
    assert.ok(otherProject);
    assert.equal(otherProject.version, 1);

    const { rows: [queue] } = await db.query<{
      recipient: string; subject: string; status: string; approved_by: string; document_id: string;
    }>('select recipient, subject, status, approved_by, document_id from studio_outbox where document_id=$1', [firstId]);
    assert.equal(queue.recipient, 'client@example.com');
    assert.equal(queue.subject, 'Your studio letter');
    assert.equal(queue.status, 'queued');
    assert.equal(queue.approved_by, owner);
    assert.equal(queue.document_id, firstId);

    // A bad recipient and a bad path are refused, and no extra document or
    // queue row appears.
    assert.equal(await callIssue(db, args(project.id, '44444444-4444-4444-8444-444444444444', { recipient: 'not-an-email' })), null);
    assert.equal(await callIssue(db, args(project.id, '55555555-5555-4555-8555-555555555555', { path: 'documents/elsewhere.pdf' })), null);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_issued_documents')).rows[0].count, 3);

    await db.exec('reset role');
    const staffId = '66666666-6666-4666-8666-666666666666';
    await as(db, 'authenticated', staff);
    assert.equal(await callIssue(db, args(project.id, staffId, { key: 'welcome' })), null);
    await db.exec('reset role');

    // The provider result flows back to the document, and only sent copies
    // reach the portal.
    await as(db, 'service_role');
    const { rows: [before] } = await db.query<{ portal: { documents: unknown[] } }>(
      'select * from studio_client_portal($1)', [linkHash]);
    assert.deepEqual(before.portal.documents, []);

    await db.query(`update studio_outbox set status='sent', provider_id='msg_test_1', sent_at=now() where document_id=$1`, [firstId]);
    const { rows: [document] } = await db.query<{ status: string; sent_at: string | null }>(
      'select status, sent_at from studio_issued_documents where id=$1', [firstId]);
    assert.equal(document.status, 'sent');
    assert.ok(document.sent_at);

    const { rows: [portal] } = await db.query<{ portal: { documents: { id: string; number: string; title: string }[] } }>(
      'select * from studio_client_portal($1)', [linkHash]);
    assert.equal(portal.portal.documents.length, 1);
    assert.equal(portal.portal.documents[0].id, firstId);
    assert.equal(portal.portal.documents[0].number, first.number);
    assert.equal(portal.portal.documents[0].title, 'Studio letter');
    assert.ok(!('storage_path' in portal.portal.documents[0]));

    const { rows: [ownDoc] } = await db.query<{ result: { storage_path: string; number: string } | null }>(
      'select studio_client_document($1,$2) as result', [linkHash, firstId]);
    assert.equal(ownDoc.result?.storage_path, pathFor(project.id, firstId));
    assert.equal(ownDoc.result?.number, first.number);
    assert.equal((await db.query<{ result: unknown }>(
      'select studio_client_document($1,$2) as result', [linkHash, '33333333-3333-4333-8333-333333333333'])).rows[0].result, null);
    assert.equal((await db.query<{ result: unknown }>(
      'select studio_client_document($1,$2) as result', [otherHash, firstId])).rows[0].result, null);
    // Version 2 is filed but not sent, so the client cannot open it.
    assert.equal((await db.query<{ result: unknown }>(
      'select studio_client_document($1,$2) as result', [linkHash, '22222222-2222-4222-8222-222222222222'])).rows[0].result, null);

    await as(db, 'authenticated', owner);
    await assert.rejects(db.query('select studio_client_document($1,$2)', [linkHash, firstId]), /permission denied/);
    await db.exec('reset role');
    await as(db, 'anon');
    await assert.rejects(db.query(issue, Object.values(args(project.id, '77777777-7777-4777-8777-777777777777'))), /permission denied/);
  } finally {
    await db.close();
  }
});

test('the attachment carries the exact filed bytes and a missing file stops the send', async () => {
  const layouts = JSON.parse(await readFile(join(process.cwd(), 'brand/documents/Desk/catalogue.json'), 'utf8'));
  const layout = layouts.studio_letter as DocumentLayout;
  const notes = {
    to: 'Test Client', date: '13 December 2026', reference: 'OWN-1', subject: 'Studio letter',
    letter: 'Hello from the studio.', sender: 'Own Studio', role: 'Director'
  };
  const [master, font] = await Promise.all([
    readFile(join(process.cwd(), 'brand/documents/PDF/01-studio_letter.pdf')),
    readFile(join(process.cwd(), 'brand/documents/Desk/R.ttf'))
  ]);
  const pdf = await fillPdf(layout, new Uint8Array(master), new Uint8Array(font), notes);
  const stored = new Map<string, Uint8Array>();
  const path = pathFor('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-1111-4111-8111-111111111111');
  const number = 'OWN-DOC-2026-00042';
  stored.set(path, pdf);

  const attached = await mailAttachment({ document_id: 'aaaaaaaa-1111-4111-8111-111111111111' }, {
    document: async (id) => id === 'aaaaaaaa-1111-4111-8111-111111111111' ? { storage_path: path, number } : null,
    quote: async () => null,
    download: async (key) => {
      const bytes = stored.get(key);
      return bytes ? bytes.slice().buffer as ArrayBuffer : null;
    }
  });
  assert.ok(attached);
  assert.equal(attached[0].filename, `${number}.pdf`);
  const sent = Buffer.from(attached[0].content, 'base64');
  assert.equal(digest(new Uint8Array(sent)), digest(pdf));
  assert.equal(sent.length, pdf.length);
  assert.ok(sent.equals(Buffer.from(pdf)));

  const quote = await mailAttachment({ quote_document_id: 'quote-id' }, {
    document: async () => null,
    quote: async () => ({ storage_path: 'quotes/x/y.pdf', version: 3 }),
    download: async () => new Uint8Array([37, 80, 68, 70]).buffer
  });
  assert.equal(quote?.[0].filename, 'Own-quote-v3.pdf');

  await assert.rejects(mailAttachment({ document_id: 'missing' }, {
    document: async () => null, quote: async () => null, download: async () => null
  }), /Issued document unavailable/);
  await assert.rejects(mailAttachment({ document_id: 'empty' }, {
    document: async () => ({ storage_path: path, number }), quote: async () => null, download: async () => null
  }), /could not be read/);
  assert.equal(await mailAttachment({}, { document: async () => null, quote: async () => null, download: async () => null }), undefined);
});

test('the portal projection keeps only client-safe document fields', () => {
  const portal = safePortal({
    project: { title: 'Letter project', current_stage: 1, progress: 10, next_step: 'Wait.' },
    documents: [{
      id: '11111111-1111-4111-8111-111111111111', number: 'OWN-DOC-2026-00001',
      title: 'Studio letter', version: 2, issued_on: '2026-12-01', sent_at: '2026-12-02T10:00:00Z',
      storage_path: 'documents/secret.pdf', client_email: 'private@example.com'
    }, {
      id: 'not-an-id', number: 'OWN-DOC-2026-00002', title: 'Bad row', version: 1, issued_on: '2026-12-01'
    }, {
      id: '22222222-2222-4222-8222-222222222222', number: 'NOT-A-NUMBER',
      title: 'Bad number', version: 1, issued_on: '2026-12-01'
    }]
  });
  assert.ok(portal);
  assert.equal(portal.documents.length, 1);
  assert.deepEqual(Object.keys(portal.documents[0]).sort(),
    ['id', 'issued_on', 'number', 'sent_at', 'title', 'version']);
});
