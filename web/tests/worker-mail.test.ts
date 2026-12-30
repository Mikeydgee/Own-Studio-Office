import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { sendApprovedMail, sendApprovedMailStep } = await import('../lib/approved-mail.ts');
const { outboundConfigured, outboundProblem } = await import('../lib/config.ts');
hooks.deregister();

const mail = {
  id: '2b8e22e7-dc91-46ce-82e4-11d9ad9507af',
  task_id: null, question_id: null, followup_id: null,
  quote_document_id: '7d08bfdf-757f-46cd-b491-b6649aa1ebde',
  recipient: 'nadia.hart@example.com',
  subject: 'Your quote from Own. Interior Design (v3 · ENQ-101)',
  body: 'Hello Nadia,\n\nYour quote is attached.',
  approved_by: '2decbb15-c3f5-4ba7-a4ef-006f9dca6d1f',
  status: 'sending', claim_token: 'claim-fixture', attempts: 1,
  claimed_at: '2026-12-12T01:07:55.276161+00:00', approved_at: '2026-12-12T01:07:55.276161+00:00',
  provider_id: null, sent_at: null, mailbox_id: null, in_reply_to: null, thread_references: null,
  template_id: null, template_version: null, failure_reason: null
};

interface QueryResult { data: unknown; error: null }

function chain(result: QueryResult) {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => result,
    then: (resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject)
  };
  return query;
}

const approvedPdf = '%PDF-fixture';
const approvedDigest = createHash('sha256').update(approvedPdf).digest('hex');

function fakeDb(suppression: { reason: string } | null = null, claimed: Record<string, unknown> = mail,
  options: { pdf?: string; quoteVersion?: number; followupStatus?: string; start?: boolean; ack?: boolean; projectTask?: boolean } = {}) {
  const updates: Record<string, unknown>[] = [];
  const rpcCalls: string[] = [];
  return {
    updates, rpcCalls,
    rpc: async (name: string, args?: { p_provider?: string }) => {
      rpcCalls.push(name);
      if (name === 'studio_claim_mail') return { data: [claimed], error: null };
      if (name === 'studio_start_mail_dispatch') return { data: options.start ?? true, error: null };
      if (name === 'studio_ack_mail_dispatch') {
        if (options.ack === false) return { data: false, error: null };
        updates.push({ status: 'sent', provider_id: args?.p_provider, failure_reason: null });
        return { data: true, error: null };
      }
      throw new Error(`Unexpected RPC ${name}`);
    },
    from(table: string) {
      if (table === 'studio_tasks') return chain({ data: {
        approval_revision: 'revision-now', project_id: options.projectTask ? 'project-fixture' : null, draft_sections: null
      }, error: null });
      if (table === 'studio_members') return chain({ data: { user_id: mail.approved_by }, error: null });
      if (table === 'studio_email_suppressions') return chain({ data: suppression, error: null });
      if (table === 'studio_quote_documents') return chain({ data: {
        storage_path: 'quotes/x/y.pdf', version: options.quoteVersion ?? 3, sha256: approvedDigest
      }, error: null });
      if (table === 'studio_followups') return chain({ data: { status: options.followupStatus ?? 'contacted' }, error: null });
      if (table === 'studio_outbox') {
        const query = {
          update(payload: Record<string, unknown>) { updates.push(payload); return query; },
          eq() { return query; },
          select() { return query; },
          maybeSingle: async () => ({ data: { id: mail.id }, error: null }),
          then: (resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve({ data: null, error: null } as QueryResult).then(resolve, reject)
        };
        return query;
      }
      throw new Error(`Unexpected table ${table}`);
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([Buffer.from(options.pdf ?? approvedPdf)]), error: null }) }) }
  };
}

const senderEnv = {
  RESEND_SEND_API_KEY: 're_fixture_client_send',
  RESEND_API_KEY: '',
  STUDIO_FROM_ADDRESS: '',
  STUDIO_SUPABASE_URL: 'https://fixture.supabase.co',
  STUDIO_SUPABASE_SECRET_KEY: 'sb_secret_fixture'
};

function useSenderEnv(t: { after: (fn: () => void) => void }) {
  const previous = Object.fromEntries(Object.keys(senderEnv).map((key) => [key, process.env[key]]));
  Object.assign(process.env, senderEnv);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('the approved client email posts the verified sender, recipient and quote for Resend', async (t) => {
  useSenderEnv(t);
  const db = fakeDb();
  let request: { url: string; auth: string | null; idempotency: string | null; body: Record<string, unknown> } | undefined;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    request = {
      url: String(input), auth: new Headers(init.headers).get('authorization'),
      idempotency: new Headers(init.headers).get('idempotency-key'),
      body: JSON.parse(String(init.body)) as Record<string, unknown>
    };
    return Response.json({ id: 'provider-email-1' });
  });

  assert.equal(await sendApprovedMail({ db: db as never }), true);
  assert.ok(request);
  assert.equal(request.url, 'https://api.resend.com/emails');
  assert.equal(request.auth, 'Bearer re_fixture_client_send');
  assert.equal(request.idempotency, `studio-mail/${mail.id}`);
  assert.equal(request.body.from, 'Own. Studio Desk <desk@ownsupport.co.uk>');
  assert.deepEqual(request.body.to, ['nadia.hart@example.com']);
  assert.equal(request.body.subject, mail.subject);
  assert.equal(request.body.text, mail.body);
  const attachments = request.body.attachments as { filename: string; content: string }[];
  assert.equal(attachments[0].filename, 'Own-quote-v3.pdf');
  assert.equal(Buffer.from(attachments[0].content, 'base64').toString(), '%PDF-fixture');
  assert.equal(db.updates.length, 1);
  assert.equal(db.updates[0].status, 'sent');
  assert.equal(db.updates[0].provider_id, 'provider-email-1');
  assert.equal(db.updates[0].failure_reason, null);
});

test('a refused client email is recorded and its provider reason is surfaced', async (t) => {
  useSenderEnv(t);
  const db = fakeDb();
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: 'The ownsupport.co.uk domain is not verified' }, { status: 422 }));

  await assert.rejects(sendApprovedMail({ db: db as never }), /Client email delivery needs attention/);
  assert.equal(db.updates.length, 1);
  assert.equal(db.updates[0].status, 'attention');
  assert.equal(db.updates[0].claim_token, null);
  assert.equal(db.updates[0].failure_reason, 'Resend refused the email: The ownsupport.co.uk domain is not verified');
});

const retryRow = {
  ...mail,
  id: '570bd719-146c-4a72-9abd-48ce81a04ce2',
  recipient: 'retry@example.com',
  subject: 'Your quote from Own. Interior Design (retry)',
  body: 'Hello again,\n\nThis is the retried message.',
  claim_token: 'retry-claim-fixture'
};

test('a retried email sends the claimed row with the same provider request', async (t) => {
  useSenderEnv(t);
  const db = fakeDb();
  let request: { idempotency: string | null; body: Record<string, unknown> } | undefined;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    request = {
      idempotency: new Headers(init.headers).get('idempotency-key'),
      body: JSON.parse(String(init.body)) as Record<string, unknown>
    };
    return Response.json({ id: 'provider-retry-1' });
  });

  assert.equal(await sendApprovedMail({ db: db as never, mail: retryRow }), true);
  assert.deepEqual(db.rpcCalls, ['studio_start_mail_dispatch', 'studio_ack_mail_dispatch']);
  assert.ok(request);
  assert.equal(request.idempotency, `studio-mail/${retryRow.id}`);
  assert.equal(request.body.from, 'Own. Studio Desk <desk@ownsupport.co.uk>');
  assert.deepEqual(request.body.to, ['retry@example.com']);
  assert.equal(request.body.subject, retryRow.subject);
  assert.equal(request.body.text, retryRow.body);
  assert.equal(db.updates[0].status, 'sent');
  assert.equal(db.updates[0].provider_id, 'provider-retry-1');
  assert.equal(db.updates[0].failure_reason, null);
});

test('a refused retry keeps the exact provider reason', async (t) => {
  useSenderEnv(t);
  const db = fakeDb();
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: 'The ownsupport.co.uk domain is not verified' }, { status: 422 }));

  await assert.rejects(sendApprovedMail({ db: db as never, mail: retryRow }), /Client email delivery needs attention/);
  assert.equal(db.updates.length, 1);
  assert.equal(db.updates[0].status, 'attention');
  assert.equal(db.updates[0].failure_reason, 'Resend refused the email: The ownsupport.co.uk domain is not verified');
});

const mailboxConfig = JSON.stringify({ version: 1, mailboxes: [
  { id: 'team', label: 'Own. Team', address: 'team@example.com', purpose: 'team',
    receive_agent: 'michael', send_agents: ['michael', 'pam'], enabled: true }
] });

test('a reply from a mailbox uses that address and a disabled inbox is held', async (t) => {
  useSenderEnv(t);
  process.env.STUDIO_MAILBOX_CONFIG = mailboxConfig;
  t.after(() => { delete process.env.STUDIO_MAILBOX_CONFIG; });
  const claimed = { ...mail, mailbox_id: 'team' };
  const db = fakeDb(null, claimed);
  let request: { body: Record<string, unknown> } | undefined;
  t.mock.method(globalThis, 'fetch', async (_input: URL | string, init: RequestInit) => {
    request = { body: JSON.parse(String(init.body)) as Record<string, unknown> };
    return Response.json({ id: 'provider-team-1' });
  });

  assert.equal(await sendApprovedMail({ db: db as never }), true);
  assert.equal(request?.body.from, 'Own. Team <team@example.com>');

  process.env.STUDIO_MAILBOX_CONFIG = JSON.stringify({ version: 1, mailboxes: [
    { id: 'team', label: 'Own. Team', address: 'team@example.com', purpose: 'team',
      receive_agent: 'michael', send_agents: ['michael'], enabled: false }
  ] });
  const held = fakeDb(null, claimed);
  let called = false;
  t.mock.method(globalThis, 'fetch', async () => { called = true; return Response.json({ id: 'unused' }); });
  assert.equal(await sendApprovedMail({ db: held as never }), false);
  assert.equal(called, false);
  assert.equal(held.updates[0].status, 'attention');
  assert.match(String(held.updates[0].failure_reason), /no longer enabled/);
});

test('a suppressed address is held before any provider request', async (t) => {
  useSenderEnv(t);
  const db = fakeDb({ reason: 'bounced' });
  let called = false;
  t.mock.method(globalThis, 'fetch', async () => { called = true; return Response.json({ id: 'unused' }); });

  assert.equal(await sendApprovedMail({ db: db as never, mail: retryRow }), false);
  assert.equal(called, false);
  assert.equal(db.updates.length, 1);
  assert.equal(db.updates[0].status, 'attention');
  assert.equal(db.updates[0].claim_token, null);
  assert.match(String(db.updates[0].failure_reason), /suppressed after a bounce/);
});

test('a missing sending key is reported instead of a silent send', async (t) => {
  useSenderEnv(t);
  const db = fakeDb();
  let called = false;
  t.mock.method(globalThis, 'fetch', async () => { called = true; return Response.json({ id: 'unused' }); });

  delete process.env.RESEND_SEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  assert.equal(outboundConfigured(), false);
  assert.match(outboundProblem() ?? '', /sending key/);
  assert.equal(await sendApprovedMail({ db: db as never }), false);
  assert.equal(called, false);
  assert.equal(db.updates.length, 0);
});


test('a blocked recipient does not delay the next eligible approved email', async (t) => {
  useSenderEnv(t);
  const { drainWorker } = await import('../lib/worker-run.ts');
  const blocked = fakeDb({ reason: 'bounced' });
  const eligible = fakeDb();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ id: 'eligible-provider-id' });
  });
  const work = [blocked, eligible];
  const result = await drainWorker(() => {
    const next = work.shift();
    return next ? sendApprovedMailStep({ db: next as never }) : Promise.resolve('idle');
  }, 'client_mail');
  assert.deepEqual(result, { count: 1, deferred: 1 });
  assert.equal(blocked.updates[0].status, 'attention');
  assert.equal(eligible.updates[0].provider_id, 'eligible-provider-id');
  assert.equal(requests, 1);
});


test('an approved message whose task or sender revision changed is held before any provider call', async (t) => {
  useSenderEnv(t);
  const approval = { revision: 'revision-before', recipient: mail.recipient, subject: mail.subject, body: mail.body,
    mailbox: null, sender: 'Own. Studio Desk <desk@ownsupport.co.uk>' };
  const db = fakeDb(null, { ...mail, task_id: 'task-fixture', approval_snapshot: approval });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; return Response.json({ id: 'unexpected' }); });
  assert.equal(await sendApprovedMailStep({ db: db as never }), 'deferred');
  assert.equal(db.updates[0].status, 'attention');
  assert.equal(requests, 0);
});


test('a project brief review email carries a Reply-To token for direct replies', async (t) => {
  useSenderEnv(t);
  process.env.STUDIO_MAILBOX_CONFIG = mailboxConfig;
  t.after(() => { delete process.env.STUDIO_MAILBOX_CONFIG; });
  const taskMail = { ...mail, quote_document_id: null, task_id: 'task-fixture', mailbox_id: 'team',
    recipient: 'jordan@example.com', subject: 'A few details for 30 Clumber court', body: 'Hi Jordan,\n\nA question.' };
  const approval = { revision: 'revision-now', recipient: taskMail.recipient, subject: taskMail.subject,
    body: taskMail.body, mailbox: 'team', sender: 'Own. Team <team@example.com>' };
  const bodies: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: URL | string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Response.json({ id: 'provider-task-id' });
  });

  const brief = fakeDb(null, { ...taskMail, approval_snapshot: approval }, { projectTask: true });
  assert.equal(await sendApprovedMail({ db: brief as never }), true);
  assert.equal(bodies[0].reply_to, `team+r-${taskMail.id}@example.com`);

  const other = fakeDb(null, { ...taskMail, approval_snapshot: approval }, { projectTask: false });
  assert.equal(await sendApprovedMail({ db: other as never }), true);
  assert.equal('reply_to' in bodies[1], false);
});


test('firm quote dispatch sends the approved PDF and refuses changed bytes or revision', async (t) => {
  useSenderEnv(t);
  const approval = { kind: 'quote', sourceId: mail.quote_document_id, version: 3, artifactSha256: approvedDigest,
    recipient: mail.recipient, subject: mail.subject, body: mail.body, mailbox: null };
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_input: URL | string, init: RequestInit) => {
    requests++;
    const body = JSON.parse(String(init.body));
    assert.equal(Buffer.from(body.attachments[0].content, 'base64').toString(), approvedPdf);
    return Response.json({ id: 'approved-provider-id' });
  });
  for (const changed of [{ pdf: '%PDF-unapproved-content' }, { quoteVersion: 4 }]) {
    const held = fakeDb(null, { ...mail, approval_snapshot: approval }, changed);
    assert.equal(await sendApprovedMailStep({ db: held as never }), 'deferred');
    assert.equal(held.updates[0].status, 'attention');
  }
  assert.equal(requests, 0);
  const valid = fakeDb(null, { ...mail, approval_snapshot: approval });
  assert.equal(await sendApprovedMailStep({ db: valid as never }), 'done');
  assert.equal(requests, 1);
});

test('closing a reviewed aftercare follow-up holds it before dispatch', async (t) => {
  useSenderEnv(t);
  const followupId = '7d08bfdf-757f-46cd-b491-b6649aa1ebde';
  const approval = { kind: 'followup', sourceId: followupId,
    recipient: mail.recipient, subject: mail.subject, body: mail.body, mailbox: null };
  const db = fakeDb(null, { ...mail, quote_document_id: null, followup_id: followupId, approval_snapshot: approval },
    { followupStatus: 'closed' });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; return Response.json({ id: 'unexpected' }); });
  assert.equal(await sendApprovedMailStep({ db: db as never }), 'deferred');
  assert.match(String(db.updates[0].failure_reason), /follow-up is closed/i);
  assert.equal(requests, 0);
});


test('provider acceptance without an exact persisted acknowledgement is not counted as sent', async (t) => {
  useSenderEnv(t);
  let attempted = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempted++;
    return Response.json({ id: 'maybe-accepted' });
  });
  const claimed = fakeDb(null, mail, { ack: false });
  await assert.rejects(sendApprovedMailStep({ db: claimed as never }), /acceptance could not be verified/);
  assert.equal(attempted, 1);
  assert.deepEqual(claimed.updates, []);
  const stale = fakeDb(null, mail, { start: false });
  assert.equal(await sendApprovedMailStep({ db: stale as never }), 'deferred');
  assert.equal(attempted, 1);
});

test('an ambiguous transport does not write a false refusal or receipt', async (t) => {
  useSenderEnv(t);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('fixture timeout'); });
  const db = fakeDb();
  await assert.rejects(sendApprovedMailStep({ db: db as never }), /outcome unknown/);
  assert.deepEqual(db.rpcCalls, ['studio_claim_mail', 'studio_start_mail_dispatch']);
  assert.deepEqual(db.updates, []);
});
