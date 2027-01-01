import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  staff: '10000000-0000-4000-8000-000000000002'
};

// The channels migrations run on the live schema, which has 190 earlier
// migrations. This minimal fixture holds the tables the channels SQL touches,
// so the test can install only these migrations and check its policies and RPCs.
async function install() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create schema studio_private;
    grant usage on schema studio_private to authenticated, service_role;
    create table storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    insert into storage.buckets values ('studio-files', 'studio-files', false, 3145728, array['application/pdf', 'image/png']);
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${ids.owner}'), ('${ids.staff}');
    create table public.studio_members (
      user_id uuid primary key references auth.users(id) on delete cascade,
      role text not null check (role in ('owner', 'staff')),
      enabled boolean not null default true
    );
    create table public.studio_tasks (
      id uuid primary key default gen_random_uuid(),
      title text not null check (char_length(title) between 1 and 160),
      detail text not null check (char_length(detail) between 1 and 8000),
      lane text not null check (lane in ('eDesign', 'Home', 'Commercial', 'Studio')),
      agent text not null check (agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
      status text not null default 'queued' check (status in ('queued', 'running', 'review', 'done', 'failed')),
      result text,
      source_ref text,
      owner_only boolean not null default false,
      created_at timestamptz not null default now()
    );
    create table public.studio_handoffs (
      id uuid primary key default gen_random_uuid(),
      chain_id uuid not null,
      parent_id uuid references public.studio_handoffs(id) on delete set null,
      source_task_id uuid references public.studio_tasks(id) on delete cascade,
      task_id uuid references public.studio_tasks(id) on delete cascade,
      hop smallint not null default 1 check (hop between 1 and 8),
      from_agent text not null check (from_agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
      to_agent text not null check (to_agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
      subject text not null check (char_length(btrim(subject)) between 1 and 160),
      message text not null check (char_length(message) between 1 and 8000),
      payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 12000),
      exception_reason text check (exception_reason is null or char_length(btrim(exception_reason)) between 8 and 400),
      sensitive boolean not null default false,
      status text not null default 'queued' check (status in ('queued', 'accepted', 'completed')),
      created_at timestamptz not null default now(),
      constraint studio_handoffs_route_reason check (
        to_agent = 'michael' or from_agent = 'michael'
        or (exception_reason is not null and char_length(btrim(exception_reason)) >= 8)
      ),
      constraint studio_handoffs_different_agent check (from_agent <> to_agent)
    );
    create table public.studio_files (
      id uuid primary key default gen_random_uuid(),
      task_id uuid references public.studio_tasks(id) on delete set null,
      intake_key text not null,
      path text not null unique check (path ~ '^own/[a-f0-9]{64}/[a-f0-9]{64}$'),
      name text not null check (char_length(name) between 1 and 180),
      media_type text not null constraint studio_files_media_type_check check (media_type in (
        'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/png', 'image/jpeg', 'image/webp')),
      bytes integer not null constraint studio_files_bytes_check check (bytes between 1 and 3145728),
      expires_at timestamptz not null default now()+interval '1 day'
    );
    alter table public.studio_files enable row level security;
    revoke all on public.studio_files from public, anon, authenticated;
    grant select (id,task_id,name,media_type,bytes,expires_at) on public.studio_files to authenticated;
    grant all on public.studio_files to service_role;
    create policy studio_files_visible on public.studio_files for select to authenticated using (
      expires_at > now() and exists (select 1 from public.studio_tasks t where t.id = task_id)
    );
    create table public.studio_events (
      id uuid primary key default gen_random_uuid(),
      task_id uuid not null, actor uuid, action text not null,
      at timestamptz not null default now(), detail text not null default ''
    );
    create table public.studio_runs (
      id uuid primary key default gen_random_uuid(),
      started_at timestamptz not null default now(),
      status text not null default 'running',
      last_error text[] not null default '{}',
      constraint studio_runs_last_error_check check (last_error <@ array[
        'reviews', 'client_mail', 'owner_mail', 'timeout', 'storage', 'webhooks',
        'site_previews', 'weekly_brief', 'followups', 'enquiry_leads',
        'session_retention', 'access_digest', 'rollout'
      ]::text[])
    );
    grant usage on schema public to authenticated, service_role;
    grant select on public.studio_members, public.studio_tasks, public.studio_handoffs, public.studio_events to authenticated, service_role;
    grant all on public.studio_members, public.studio_tasks, public.studio_handoffs, public.studio_events, public.studio_runs to service_role;
  `);
  for (const name of [
    '20261231090000_studio_channels.sql', '20270101090000_slack_dm_group_replies.sql', '20270101100000_slack_followups.sql',
    '20270101110000_memory_sync.sql'
  ]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
  }
  await db.query("insert into studio_members(user_id, role) values ($1,'owner'), ($2,'staff')", [ids.owner, ids.staff]);
  return db;
}

async function assume(db: PGlite, role: 'authenticated' | 'anon' | 'service_role', sub?: string, aal?: string, email?: string) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal, email })]);
}

const filePath = (letter: string) => `own/${letter.repeat(64)}/${letter.repeat(64)}`;

test('internal channels seed one room per agent and keep Oscar owner-only', async () => {
  const db = await install();
  try {
    await assume(db, 'authenticated', ids.owner, 'aal2', 'john@ownsupport.co.uk');
    const ownerRows = (await db.query<{ slug: string; kind: string; agent: string | null; owner_only: boolean; slack_channel_id: string | null }>(
      'select slug,kind,agent,owner_only,slack_channel_id from studio_channels order by position')).rows;
    assert.deepEqual(ownerRows.map((row) => row.slug), ['studio', 'michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela']);
    assert.deepEqual(ownerRows.map((row) => row.kind === 'agent' ? row.agent : null), [null, 'michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela']);
    assert.deepEqual(ownerRows.filter((row) => row.owner_only).map((row) => row.slug), ['oscar']);

    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    const staffRows = (await db.query<{ slug: string }>('select slug from studio_channels order by position')).rows.map((row) => row.slug);
    assert.deepEqual(staffRows, ['studio', 'michael', 'pam', 'meredith', 'nick', 'iris', 'angela']);

    await assume(db, 'authenticated', ids.staff, 'aal1');
    assert.equal((await db.query('select slug from studio_channels')).rows.length, 0);
    await assume(db, 'anon');
    await assert.rejects(db.query('select * from studio_channels'));
  } finally {
    await db.close();
  }
});

test('members post in internal channels and the right agents are queued to reply', async () => {
  const db = await install();
  try {
    const channel = async (slug: string) => (await db.query<{ id: string }>('select id from studio_channels where slug=$1', [slug])).rows[0].id;
    const post = async (id: string, body: string, files: unknown[] = []) =>
      (await db.query<{ id: string | null }>('select studio_post_message($1,$2,$3::jsonb) as id', [id, body, JSON.stringify(files)])).rows[0].id;
    const turns = async (message: string | null) =>
      (await db.query<{ agent: string; status: string }>('select agent,status from studio_chat_turns where message_id=$1 order by agent', [message])).rows;

    await assume(db, 'service_role');
    const oscar = await channel('oscar');
    const team = await channel('studio');
    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    const pam = await channel('pam');

    const direct = await post(pam, 'Pam, can you check the brief for the hallway? @meredith');
    const stored = (await db.query<{ author_kind: string; author_name: string; source: string; slack_sync: string }>(
      'select author_kind,author_name,source,slack_sync from studio_messages where id=$1', [direct])).rows[0];
    assert.deepEqual(stored, { author_kind: 'member', author_name: 'sam@ownsupport.co.uk', source: 'desk', slack_sync: 'none' });
    assert.deepEqual(await turns(direct), [{ agent: 'pam', status: 'queued' }]);

    assert.equal(await post(oscar, 'Finance question from staff'), null);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from studio_messages where channel_id=$1', [oscar])).rows[0].count, 0);

    const mentioned = await post(team, '@Pam and @Oscar please review this');
    assert.deepEqual((await turns(mentioned)).map((row) => row.agent), ['pam']);
    const general = await post(team, 'What should the studio focus on this week?');
    assert.deepEqual((await turns(general)).map((row) => row.agent), ['michael']);
    const many = await post(team, '@Pam @meredith @Oscar @nick @iris @angela thoughts?');
    assert.deepEqual((await turns(many)).map((row) => row.agent), ['meredith', 'nick', 'pam']);

    const withFile = await post(pam, '', [{ path: filePath('a'), name: 'brief.pdf', media_type: 'application/pdf', bytes: 2400 }]);
    assert.ok(withFile);
    const attached = (await db.query<{ name: string; message_id: string; media_type: string }>(
      'select name,message_id,media_type from studio_files where message_id=$1', [withFile])).rows;
    assert.deepEqual(attached, [{ name: 'brief.pdf', message_id: withFile, media_type: 'application/pdf' }]);
    assert.equal(await post(pam, 'Empty without files', []).then((id) => id !== null), true);
    assert.equal(await post(pam, 'Bad\u0007text'), null);
    assert.equal(await post(pam, 'x'.repeat(8001)), null);
    assert.equal(await post(pam, 'Too many files', Array.from({ length: 6 }, (_, index) => ({
      path: filePath(String.fromCharCode(97 + index)), name: `f${index}.pdf`, media_type: 'application/pdf', bytes: 10
    }))), null);
    assert.equal(await post(pam, 'Bad media', [{ path: filePath('c'), name: 'archive.zip', media_type: 'application/zip', bytes: 10 }]), null);

    await assert.rejects(db.query('select * from studio_claim_chat_turn()'), /permission denied/);
    await assert.rejects(db.query("select studio_chat_handoff('pam','michael','x','y','{}'::jsonb,null)"), /permission denied/);

    await assume(db, 'authenticated', ids.owner, 'aal2', 'john@ownsupport.co.uk');
    const finance = await post(oscar, 'Oscar, what is the supplier total?');
    assert.ok(finance);
    assert.deepEqual(await turns(finance), [{ agent: 'oscar', status: 'queued' }]);
    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    assert.equal((await db.query('select id from studio_messages where id=$1', [finance])).rows.length, 0);
    assert.equal((await db.query('select id from studio_chat_turns where message_id=$1', [finance])).rows.length, 0);
  } finally {
    await db.close();
  }
});

test('agents reply in their own channel and hand work to each other as tasks', async () => {
  const db = await install();
  try {
    const channel = async (slug: string) => (await db.query<{ id: string; slack_channel_id: string | null }>(
      'select id,slack_channel_id from studio_channels where slug=$1', [slug])).rows[0];
    const post = async (id: string, body: string) =>
      (await db.query<{ id: string | null }>("select studio_post_message($1,$2,'[]'::jsonb) as id", [id, body])).rows[0].id;

    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    const pam = await channel('pam');
    const michael = await channel('michael');
    const first = await post(pam.id, 'Pam, where is the hallway brief?');
    assert.ok(first);

    await assume(db, 'service_role');
    const claimed = (await db.query<{ id: string; agent: string; status: string; attempts: number; claim_token: string }>(
      'select id,agent,status,attempts,claim_token from studio_claim_chat_turn()')).rows[0];
    assert.equal(claimed.agent, 'pam');
    assert.equal(claimed.status, 'running');
    assert.equal(claimed.attempts, 1);
    assert.equal((await db.query<{ id: string | null }>('select studio_finish_chat_turn($1,$2,$3) as id',
      [claimed.id, '00000000-0000-4000-8000-000000000000', 'Wrong claim'])).rows[0].id, null);
    const reply = (await db.query<{ id: string }>('select studio_finish_chat_turn($1,$2,$3) as id',
      [claimed.id, claimed.claim_token, 'The brief is in the intake folder. I asked Michael to confirm the measurements.'])).rows[0].id;
    const replyRow = (await db.query<{
      author_kind: string; author_agent: string; author_name: string; reply_to: string; channel_id: string; slack_sync: string;
    }>('select author_kind,author_agent,author_name,reply_to,channel_id,slack_sync from studio_messages where id=$1', [reply])).rows[0];
    assert.deepEqual(replyRow, {
      author_kind: 'agent', author_agent: 'pam', author_name: 'Pam', reply_to: first, channel_id: pam.id, slack_sync: 'none'
    });
    assert.equal((await db.query<{ status: string; reply_message_id: string }>('select status,reply_message_id from studio_chat_turns where id=$1', [claimed.id])).rows[0].status, 'done');
    assert.equal((await db.query<{ id: string | null }>('select studio_finish_chat_turn($1,$2,$3) as id', [claimed.id, claimed.claim_token, 'Again'])).rows[0].id, null);

    // Retry handling refunds a budget stop and fails after three attempts.
    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    const second = await post(pam.id, 'Pam, one more question.');
    assert.ok(second);
    await assume(db, 'service_role');
    const turn2 = (await db.query<{ id: string; claim_token: string }>('select id,claim_token from studio_claim_chat_turn()')).rows[0];
    assert.equal((await db.query<{ ok: boolean }>("select studio_retry_chat_turn($1,$2,'Budget reached',true) as ok", [turn2.id, turn2.claim_token])).rows[0].ok, true);
    const afterRefund = (await db.query<{ status: string; attempts: number }>('select status,attempts from studio_chat_turns where id=$1', [turn2.id])).rows[0];
    assert.deepEqual(afterRefund, { status: 'queued', attempts: 0 });
    for (const expected of ['queued', 'queued', 'failed']) {
      const turn = (await db.query<{ claim_token: string }>('select claim_token from studio_claim_chat_turn()')).rows[0];
      await db.query("select studio_retry_chat_turn($1,$2,'Model unavailable',false)", [turn2.id, turn.claim_token]);
      assert.equal((await db.query<{ status: string }>('select status from studio_chat_turns where id=$1', [turn2.id])).rows[0].status, expected);
    }

    // A chat handoff creates a queued task for the next agent and a message in that agent's channel.
    const task = (await db.query<{ id: string | null }>(
      "select studio_chat_handoff('pam','michael','Confirm hallway measurements','Please confirm the hallway widths with John.', '{\"room\":\"Hallway\"}'::jsonb, null) as id")).rows[0].id;
    assert.match(task ?? '', /^[0-9a-f-]{36}$/);
    const created = (await db.query<{ title: string; agent: string; status: string; source_ref: string; owner_only: boolean; detail: string }>(
      'select title,agent,status,source_ref,owner_only,detail from studio_tasks where id=$1', [task])).rows[0];
    assert.equal(created.title, 'Confirm hallway measurements');
    assert.equal(created.agent, 'michael');
    assert.equal(created.status, 'queued');
    assert.equal(created.source_ref, 'chat');
    assert.equal(created.owner_only, false);
    assert.match(created.detail, /Handoff from Pam to Michael from an internal channel/);
    assert.match(created.detail, /Please confirm the hallway widths with John\./);
    const handoff = (await db.query<{ chain_id: string; hop: number; from_agent: string; to_agent: string; task_id: string }>(
      'select chain_id,hop,from_agent,to_agent,task_id from studio_handoffs where task_id=$1', [task])).rows[0];
    assert.deepEqual({ hop: handoff.hop, from: handoff.from_agent, to: handoff.to_agent, task: handoff.task_id }, {
      hop: 1, from: 'pam', to: 'michael', task
    });
    const notice = (await db.query<{ channel_id: string; author_agent: string; body: string; handoff_id: string; slack_sync: string }>(
      'select channel_id,author_agent,body,handoff_id,slack_sync from studio_messages where handoff_id=$1', [handoff.chain_id])).rows;
    assert.equal(notice.length, 1);
    assert.equal(notice[0].channel_id, michael.id);
    assert.equal(notice[0].author_agent, 'pam');
    assert.equal(notice[0].slack_sync, 'none');
    assert.match(notice[0].body, /Please confirm the hallway widths with John\./);

    assert.equal((await db.query<{ id: string | null }>(
      "select studio_chat_handoff('pam','meredith','Price the joinery','Please price the joinery.', '{}'::jsonb, null) as id")).rows[0].id, null);
    assert.ok((await db.query<{ id: string | null }>(
      "select studio_chat_handoff('pam','meredith','Price the joinery','Please price the joinery.', '{}'::jsonb, 'Meredith owns the measured plan and supplier quotes.') as id")).rows[0].id);
    assert.equal((await db.query<{ id: string | null }>(
      "select studio_chat_handoff('pam','oscar','Supplier invoice','Check the supplier invoice.', '{}'::jsonb, 'Finance stays with the owner.') as id")).rows[0].id, null);
    assert.equal((await db.query<{ id: string | null }>(
      "select studio_chat_handoff('pam','pam','Self','Check it myself.', '{}'::jsonb, 'Not allowed to self route.') as id")).rows[0].id, null);

    // A finance handoff posts only a generic notice to the recipient channel.
    const financeHandoff = (await db.query<{ id: string }>(
      "insert into studio_handoffs(chain_id,hop,from_agent,to_agent,subject,message,payload,sensitive,status) values (gen_random_uuid(),1,'oscar','michael','Finance review','Michael, check the supplier invoice of 48000 pence.','{}'::jsonb,true,'queued') returning id")).rows[0].id;
    const financeNotice = (await db.query<{ body: string }>('select body from studio_messages where handoff_id=$1', [financeHandoff])).rows[0];
    assert.equal(financeNotice.body, 'Finance handoff shared privately. Open Handoffs to review.');
  } finally {
    await db.close();
  }
});

test('linked Slack channels queue outbound messages, retry failures and keep file visibility', async () => {
  const db = await install();
  try {
    const channel = async (slug: string) => (await db.query<{ id: string }>('select id from studio_channels where slug=$1', [slug])).rows[0].id;
    const michael = await channel('michael');
    const pam = await channel('pam');
    const oscar = await channel('oscar');

    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    assert.equal((await db.query<{ ok: boolean }>("select studio_set_channel_slack($1,'C0D0X1CHAN') as ok", [michael])).rows[0].ok, false);
    await assume(db, 'authenticated', ids.owner, 'aal2', 'john@ownsupport.co.uk');
    assert.equal((await db.query<{ ok: boolean }>("select studio_set_channel_slack($1,'C0D0X1CHAN') as ok", [michael])).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>("select studio_set_channel_slack($1,'C0D0X1PAM') as ok", [pam])).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>("select studio_set_channel_slack($1,'C0D0X1PAM') as ok", [oscar])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>("select studio_set_channel_slack($1,'not-slack') as ok", [oscar])).rows[0].ok, false);

    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    const queued = (await db.query<{ id: string }>("select studio_post_message($1,'Please call the client about the hallway.','[]'::jsonb) as id", [michael])).rows[0].id;
    assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [queued])).rows[0].slack_sync, 'queued');
    const unlinked = (await db.query<{ id: string }>("select studio_post_message($1,'Studio only for now.','[]'::jsonb) as id", [await channel('nick')])).rows[0].id;
    assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [unlinked])).rows[0].slack_sync, 'none');

    await assume(db, 'service_role');
    const outbound = (await db.query<{ id: string; slack_claim_token: string; slack_attempts: number }>(
      'select id,slack_claim_token,slack_attempts from studio_claim_slack_message()')).rows[0];
    assert.equal(outbound.id, queued);
    assert.equal(outbound.slack_attempts, 1);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_finish_slack_message($1,$2,false,'','Slack is unavailable') as ok", [outbound.id, '00000000-0000-4000-8000-000000000000'])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_finish_slack_message($1,$2,true,'1796766300.000100',null) as ok", [outbound.id, outbound.slack_claim_token])).rows[0].ok, true);
    const sent = (await db.query<{ slack_sync: string; slack_ts: string; slack_channel_id: string; slack_error: string | null }>(
      'select slack_sync,slack_ts,slack_channel_id,slack_error from studio_messages where id=$1', [queued])).rows[0];
    assert.deepEqual(sent, { slack_sync: 'sent', slack_ts: '1796766300.000100', slack_channel_id: 'C0D0X1CHAN', slack_error: null });

    // The agent reply is queued for Slack too. Three failed attempts park it.
    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    const retryMessage = (await db.query<{ id: string }>("select studio_post_message($1,'One more note.','[]'::jsonb) as id", [michael])).rows[0].id;
    assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [retryMessage])).rows[0].slack_sync, 'queued');
    await assume(db, 'service_role');
    // The first queued reply is Michael's answer to the hallway message.
    const claimedTurn = (await db.query<{ id: string; claim_token: string }>('select id,claim_token from studio_claim_chat_turn()')).rows[0];
    const reply = (await db.query<{ id: string | null }>(
      'select studio_finish_chat_turn($1,$2,$3) as id',
      [claimedTurn.id, claimedTurn.claim_token, 'Michael is reviewing the hallway and Nick will check the site.'])).rows[0].id;
    assert.ok(reply);
    assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [reply])).rows[0].slack_sync, 'queued');
    for (const expected of ['queued', 'queued', 'failed']) {
      const row = (await db.query<{ id: string; slack_claim_token: string }>('select id,slack_claim_token from studio_claim_slack_message()')).rows[0];
      await db.query("select studio_finish_slack_message($1,$2,false,'','Slack refused the message')", [row.id, row.slack_claim_token]);
      assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [retryMessage])).rows[0].slack_sync, expected);
    }

    // Inbound Slack messages are stored once and their files stay inside visible channels.
    const slackMessage = (await db.query<{ id: string }>(
      "insert into studio_messages(channel_id,author_kind,author_slack_user,author_name,body,source,slack_channel_id,slack_ts,slack_sync) values ($1,'slack','U0D0XQ12FDH','John','Here is the hallway photo.', 'slack','C0D0X1PAM','1796766400.000200','received') returning id",
      [pam])).rows[0].id;
    await assert.rejects(db.query(
      "insert into studio_messages(channel_id,author_kind,author_slack_user,author_name,body,source,slack_channel_id,slack_ts,slack_sync) values ($1,'slack','U0D0X12FDH','John','Duplicate', 'slack','C0D0X1PAM','1796766400.000200','received')",
      [pam]), /duplicate key|unique/i);
    const pamFile = (await db.query<{ id: string }>(
      "insert into studio_files(message_id,intake_key,path,name,media_type,bytes,expires_at) values ($1,'slack',$2,'hallway.jpg','image/jpeg',2400,now()+interval '10 days') returning id",
      [slackMessage, filePath('1')])).rows[0].id;
    const oscarMessage = (await db.query<{ id: string }>(
      "insert into studio_messages(channel_id,author_kind,author_slack_user,author_name,body,source,slack_channel_id,slack_ts,slack_sync) values ($1,'slack','U0D0XQ12FDH','John','Finance photo', 'slack','C0D0X1FIN','1796766500.000300','received') returning id",
      [oscar])).rows[0].id;
    const oscarFile = (await db.query<{ id: string }>(
      "insert into studio_files(message_id,intake_key,path,name,media_type,bytes,expires_at) values ($1,'slack',$2,'invoice.png','image/png',1200,now()+interval '10 days') returning id",
      [oscarMessage, filePath('2')])).rows[0].id;
    const video = (await db.query<{ id: string }>(
      "insert into studio_files(message_id,intake_key,path,name,media_type,bytes,expires_at) values ($1,'slack',$2,'walkthrough.mp4','video/mp4',26214400,now()+interval '10 days') returning id",
      [slackMessage, filePath('3')])).rows[0].id;
    assert.ok(video);
    await assert.rejects(db.query(
      "insert into studio_files(message_id,intake_key,path,name,media_type,bytes,expires_at) values ($1,'slack',$2,'archive.zip','application/zip',10,now()+interval '10 days')",
      [slackMessage, filePath('4')]), /check constraint/i);

    await assume(db, 'authenticated', ids.staff, 'aal2', 'sam@ownsupport.co.uk');
    assert.equal((await db.query('select id from studio_messages where id=$1', [slackMessage])).rows.length, 1);
    assert.deepEqual((await db.query<{ name: string; media_type: string }>('select name,media_type from studio_files where message_id=$1 order by name', [slackMessage])).rows,
      [{ name: 'hallway.jpg', media_type: 'image/jpeg' }, { name: 'walkthrough.mp4', media_type: 'video/mp4' }]);
    assert.equal((await db.query('select id from studio_files where id=$1', [pamFile])).rows.length, 1);
    assert.equal((await db.query('select id from studio_messages where id=$1', [oscarMessage])).rows.length, 0);
    assert.equal((await db.query('select id from studio_files where id=$1', [oscarFile])).rows.length, 0);

    await assume(db, 'authenticated', ids.owner, 'aal2', 'john@ownsupport.co.uk');
    assert.equal((await db.query('select id from studio_files where id=$1', [oscarFile])).rows.length, 1);

    await assume(db, 'service_role');
    await db.query("insert into studio_runs(last_error) values (array['chat','slack','alerts','memory']::text[])");
    await assert.rejects(db.query("insert into studio_runs(last_error) values (array['unknown']::text[])"), /check constraint/i);
    await db.exec('reset role');
    const bucket = (await db.query<{ file_size_limit: string; allowed_mime_types: string[] }>(
      "select file_size_limit,allowed_mime_types from storage.buckets where id='studio-files'")).rows[0];
    assert.equal(Number(bucket.file_size_limit), 26214400);
    assert.ok(bucket.allowed_mime_types.includes('video/mp4'));
  } finally {
    await db.close();
  }
});

test('Slack DM and group DM replies return to the same Slack conversation', async () => {
  const db = await install();
  try {
    const studio = (await db.query<{ id: string }>("select id from studio_channels where slug='studio'")).rows[0].id;
    const inbound = async (slackChannel: string, ts: string, body: string) => {
      const id = (await db.query<{ id: string }>(
        "insert into studio_messages(channel_id,author_kind,author_slack_user,author_name,body,source,slack_channel_id,slack_ts,slack_sync) values ($1,'slack','U0D0XQ12FDH','Sam',$3,'slack',$2,$4,'received') returning id",
        [studio, slackChannel, body, ts])).rows[0].id;
      // The events route queues the reply turn as well as storing the message.
      await db.query("insert into studio_chat_turns(message_id,channel_id,agent) values ($1,$2,'michael')", [id, studio]);
      return id;
    };
    const replyTo = async (text: string) => {
      await assume(db, 'service_role');
      const turn = (await db.query<{ id: string; claim_token: string; agent: string }>('select id,claim_token,agent from studio_claim_chat_turn()')).rows[0];
      assert.equal(turn.agent, 'michael');
      return (await db.query<{ id: string }>('select studio_finish_chat_turn($1,$2,$3) as id', [turn.id, turn.claim_token, text])).rows[0].id;
    };

    // A direct message to the Desk bot arrives in the Studio team room, which is not linked to Slack.
    await inbound('D0D0XQ12FDH', '1796766600.000400', 'Can you check the hallway?');
    const dmReply = await replyTo('Yes, I will check the hallway.');
    assert.deepEqual((await db.query<{ slack_sync: string; slack_channel_id: string; slack_thread_ts: string }>(
      'select slack_sync,slack_channel_id,slack_thread_ts from studio_messages where id=$1', [dmReply])).rows[0],
      { slack_sync: 'queued', slack_channel_id: 'D0D0XQ12FDH', slack_thread_ts: '1796766600.000400' });
    const claimed = (await db.query<{ id: string; slack_claim_token: string; slack_channel_id: string }>(
      'select id,slack_claim_token,slack_channel_id from studio_claim_slack_message()')).rows[0];
    assert.equal(claimed.id, dmReply);
    assert.equal(claimed.slack_channel_id, 'D0D0XQ12FDH');
    assert.equal((await db.query<{ ok: boolean }>(
      "select studio_finish_slack_message($1,$2,true,'1796766610.000500',null) as ok", [claimed.id, claimed.slack_claim_token])).rows[0].ok, true);
    assert.deepEqual((await db.query<{ slack_sync: string; slack_channel_id: string; slack_ts: string }>(
      'select slack_sync,slack_channel_id,slack_ts from studio_messages where id=$1', [dmReply])).rows[0],
      { slack_sync: 'sent', slack_channel_id: 'D0D0XQ12FDH', slack_ts: '1796766610.000500' });

    // A group DM (message.mpim) arrives in the Studio team room too. Its reply returns to the group DM.
    await inbound('C0D0X1GRP01', '1796766700.000600', 'Group question about the tiles.');
    const groupReply = await replyTo('I will send the tile samples.');
    assert.deepEqual((await db.query<{ slack_sync: string; slack_channel_id: string; slack_thread_ts: string }>(
      'select slack_sync,slack_channel_id,slack_thread_ts from studio_messages where id=$1', [groupReply])).rows[0],
      { slack_sync: 'queued', slack_channel_id: 'C0D0X1GRP01', slack_thread_ts: '1796766700.000600' });
    const groupClaim = (await db.query<{ id: string; slack_channel_id: string }>(
      'select id,slack_channel_id from studio_claim_slack_message()')).rows[0];
    assert.equal(groupClaim.id, groupReply);
    assert.equal(groupClaim.slack_channel_id, 'C0D0X1GRP01');

    // A Desk message in the unlinked Studio room still stays off Slack.
    await assume(db, 'authenticated', ids.owner, 'aal2', 'john@ownsupport.co.uk');
    const deskMessage = (await db.query<{ id: string }>(
      "select studio_post_message($1,'Studio only for now.','[]'::jsonb) as id", [studio])).rows[0].id;
    assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [deskMessage])).rows[0].slack_sync, 'none');
  } finally {
    await db.close();
  }
});

test('Slack bursts and multi-agent mentions get one threaded reply each', async () => {
  const db = await install();
  try {
    const studio = (await db.query<{ id: string }>("select id from studio_channels where slug='studio'")).rows[0].id;
    await assume(db, 'authenticated', ids.owner, 'aal2', 'john@ownsupport.co.uk');
    assert.equal((await db.query<{ ok: boolean }>("select studio_set_channel_slack($1,'C0D0X1TEAM') as ok", [studio])).rows[0].ok, true);

    await assume(db, 'service_role');
    const inbound = async (slackChannel: string, ts: string, body: string, agents: string[]) => {
      const id = (await db.query<{ id: string }>(
        "insert into studio_messages(channel_id,author_kind,author_slack_user,author_name,body,source,slack_channel_id,slack_ts,slack_sync) values ($1,'slack','U0D0XQ12FDH','John',$3,'slack',$2,$4,'received') returning id",
        [studio, slackChannel, body, ts])).rows[0].id;
      for (const agent of agents) {
        await db.query('insert into studio_chat_turns(message_id,channel_id,agent) values ($1,$2,$3)', [id, studio, agent]);
      }
      return id;
    };
    const first = await inbound('C0D0X1TEAM', '1796767000.000700', '@pam @meredith @nick please check', ['pam', 'meredith', 'nick']);
    const direct = await inbound('D0D0XQ12FDH', '1796767001.000800', 'Quick question by direct message', ['michael']);
    const second = await inbound('C0D0X1TEAM', '1796767002.000900', 'What is next for the studio?', ['michael']);

    // A repeated turn for the same message and agent is refused, so no reply doubles.
    await assert.rejects(db.query(
      "insert into studio_chat_turns(message_id,channel_id,agent) values ($1,$2,'pam')", [first, studio]), /duplicate key|unique/i);

    const expected = new Map<string, { channel: string; ts: string }>([
      [first, { channel: 'C0D0X1TEAM', ts: '1796767000.000700' }],
      [direct, { channel: 'D0D0XQ12FDH', ts: '1796767001.000800' }],
      [second, { channel: 'C0D0X1TEAM', ts: '1796767002.000900' }]
    ]);
    const replies: { id: string; message: string }[] = [];
    for (let index = 0; index < 5; index += 1) {
      const turn = (await db.query<{ id: string; claim_token: string; agent: string; message_id: string }>(
        'select id,claim_token,agent,message_id from studio_claim_chat_turn()')).rows[0];
      assert.ok(turn, 'a queued turn is claimed');
      const replyId = (await db.query<{ id: string }>('select studio_finish_chat_turn($1,$2,$3) as id',
        [turn.id, turn.claim_token, `Reply from ${turn.agent}`])).rows[0].id;
      assert.ok(replyId);
      replies.push({ id: replyId, message: turn.message_id });
    }
    assert.equal((await db.query('select id from studio_claim_chat_turn()')).rows.length, 0);
    assert.equal(replies.length, 5);

    const destinations = new Map<string, { channel: string | null; thread: string | null }>();
    for (const reply of replies) {
      const row = (await db.query<{ slack_sync: string; slack_channel_id: string | null; slack_thread_ts: string | null }>(
        'select slack_sync,slack_channel_id,slack_thread_ts from studio_messages where id=$1', [reply.id])).rows[0];
      const target = expected.get(reply.message)!;
      assert.equal(row.slack_channel_id, target.channel);
      assert.equal(row.slack_thread_ts, target.ts);
      assert.equal(row.slack_sync, 'queued');
      destinations.set(reply.id, { channel: row.slack_channel_id, thread: row.slack_thread_ts });
    }

    const sent = new Map<string, string>();
    for (let index = 0; index < 5; index += 1) {
      const claimed = (await db.query<{ id: string; slack_claim_token: string; slack_channel_id: string | null; slack_thread_ts: string | null }>(
        'select id,slack_claim_token,slack_channel_id,slack_thread_ts from studio_claim_slack_message()')).rows[0];
      assert.ok(claimed, 'a queued Slack reply is claimed');
      assert.equal(sent.has(claimed.id), false, 'no reply is sent twice');
      assert.deepEqual({ channel: claimed.slack_channel_id, thread: claimed.slack_thread_ts }, destinations.get(claimed.id));
      const ts = `1796767100.000${index + 1}`;
      await db.query('select studio_finish_slack_message($1,$2,true,$3,null)', [claimed.id, claimed.slack_claim_token, ts]);
      sent.set(claimed.id, ts);
    }
    assert.equal((await db.query('select id from studio_claim_slack_message()')).rows.length, 0);
    for (const reply of replies) {
      assert.equal((await db.query<{ slack_sync: string }>('select slack_sync from studio_messages where id=$1', [reply.id])).rows[0].slack_sync, 'sent');
    }

    // Failed sends and failed turns can be marked once for the owner alert email.
    await db.query("update studio_messages set slack_sync='failed', slack_error='Slack refused' where id=$1", [replies[0].id]);
    await db.query("update studio_chat_turns set status='failed', error='Model failed' where message_id=$1 and agent='nick'", [first]);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from studio_messages where slack_sync='failed' and slack_alerted_at is null")).rows[0].count, 1);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::int as count from studio_chat_turns where status='failed' and alerted_at is null")).rows[0].count, 1);
  } finally {
    await db.close();
  }
});
