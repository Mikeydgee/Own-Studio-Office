-- Internal channels connect the studio team with the Desk agents. Each agent has
-- its own channel (one agent per bot in Slack) and the studio channel is the
-- shared team room. Messages can come from the Desk or from Slack, agents reply
-- to people through the shared model, and a reply can hand work to another agent
-- as a queued task. Files shared in a channel are stored with the Desk site.

create table public.studio_channels (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug in ('studio', 'michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  kind text not null check (kind in ('team', 'agent')),
  agent text check (agent is null or agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  owner_only boolean not null default false,
  slack_channel_id text unique check (slack_channel_id is null or slack_channel_id ~ '^[CG][A-Z0-9]{6,}$'),
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  constraint studio_channels_agent check (
    (kind = 'agent' and agent = slug) or (kind = 'team' and agent is null)
  )
);

insert into public.studio_channels (slug, name, kind, agent, owner_only, position) values
  ('studio', 'Studio team', 'team', null, false, 0),
  ('michael', 'Michael', 'agent', 'michael', false, 1),
  ('pam', 'Pam', 'agent', 'pam', false, 2),
  ('meredith', 'Meredith', 'agent', 'meredith', false, 3),
  ('oscar', 'Oscar', 'agent', 'oscar', true, 4),
  ('nick', 'Nick', 'agent', 'nick', false, 5),
  ('iris', 'Iris', 'agent', 'iris', false, 6),
  ('angela', 'Angela', 'agent', 'angela', false, 7);

create table public.studio_messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.studio_channels(id) on delete cascade,
  author_kind text not null check (author_kind in ('member', 'agent', 'slack', 'system')),
  author_user uuid references auth.users(id) on delete set null,
  author_agent text check (author_agent is null or author_agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  author_slack_user text check (author_slack_user is null or author_slack_user ~ '^[UW][A-Z0-9]{4,}$'),
  author_name text not null check (char_length(btrim(author_name)) between 1 and 80),
  body text not null default '' check (char_length(body) <= 8000),
  reply_to uuid references public.studio_messages(id) on delete set null,
  handoff_id uuid references public.studio_handoffs(id) on delete set null,
  task_id uuid references public.studio_tasks(id) on delete set null,
  source text not null default 'desk' check (source in ('desk', 'slack')),
  slack_channel_id text,
  slack_ts text,
  slack_thread_ts text,
  slack_sync text not null default 'none' check (slack_sync in ('none', 'queued', 'sending', 'sent', 'failed', 'received')),
  slack_attempts integer not null default 0 check (slack_attempts between 0 and 8),
  slack_claim_token uuid,
  slack_claimed_at timestamptz,
  slack_error text check (slack_error is null or char_length(slack_error) between 1 and 400),
  created_at timestamptz not null default now(),
  constraint studio_messages_author check (
    (author_kind = 'member' and author_user is not null and author_agent is null and author_slack_user is null) or
    (author_kind = 'agent' and author_agent is not null and author_user is null and author_slack_user is null) or
    (author_kind = 'system' and author_agent is null and author_user is null and author_slack_user is null) or
    (author_kind = 'slack' and author_slack_user is not null and author_user is null and author_agent is null)
  )
);

create index studio_messages_channel on public.studio_messages (channel_id, created_at desc);
create unique index studio_messages_slack_unique on public.studio_messages (slack_channel_id, slack_ts)
  where slack_ts is not null;
create index studio_messages_slack_queue on public.studio_messages (created_at)
  where slack_sync in ('queued', 'sending');

create table public.studio_chat_turns (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.studio_messages(id) on delete cascade,
  channel_id uuid not null references public.studio_channels(id) on delete cascade,
  agent text not null check (agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  claim_token uuid,
  claimed_at timestamptz,
  reply_message_id uuid references public.studio_messages(id) on delete set null,
  error text check (error is null or char_length(error) between 1 and 400),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (message_id, agent)
);
create index studio_chat_turns_queue on public.studio_chat_turns (status, created_at);
create index studio_chat_turns_channel on public.studio_chat_turns (channel_id, status);

alter table public.studio_channels enable row level security;
alter table public.studio_messages enable row level security;
alter table public.studio_chat_turns enable row level security;

revoke all on public.studio_channels, public.studio_messages, public.studio_chat_turns from public, anon, authenticated;
grant select on public.studio_channels, public.studio_messages, public.studio_chat_turns to authenticated;
grant all on public.studio_channels, public.studio_messages, public.studio_chat_turns to service_role;

-- Channel files live beside task attachments. Images, documents and videos are
-- accepted up to 25 MB each.
alter table public.studio_files add column message_id uuid references public.studio_messages(id) on delete cascade;
alter table public.studio_files drop constraint studio_files_media_type_check;
alter table public.studio_files add constraint studio_files_media_type_check check (media_type in (
  'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain',
  'video/mp4', 'video/webm', 'video/quicktime'
));
alter table public.studio_files drop constraint studio_files_bytes_check;
alter table public.studio_files add constraint studio_files_bytes_check check (bytes between 1 and 26214400);
create index studio_files_message on public.studio_files (message_id);
grant select (message_id) on public.studio_files to authenticated;

-- The studio-files bucket already allows many of these types from
-- 20261213220000_chat_review_fixes.sql. Raise its size and add the channel
-- types without removing the other types the bucket accepts.
update storage.buckets
set file_size_limit = greatest(coalesce(file_size_limit, 0), 26214400),
    allowed_mime_types = case when allowed_mime_types is null then null else (
      select array_agg(distinct mime order by mime)
      from unnest(allowed_mime_types || array['application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain',
        'video/mp4', 'video/webm', 'video/quicktime']) as mime
    ) end
where id = 'studio-files';

-- One membership check reads the channel visibility rule for messages, turns
-- and channel files. Finance stays owner-only.
create function studio_private.channel_readable(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_channels c
    join public.studio_members m on m.user_id = (select auth.uid()) and m.enabled
    where c.id = target
      and (select auth.jwt() ->> 'aal') = 'aal2'
      and (not c.owner_only or m.role = 'owner')
  );
$$;
revoke all on function studio_private.channel_readable(uuid) from public, anon;
grant execute on function studio_private.channel_readable(uuid) to authenticated, service_role;

create policy studio_channels_read on public.studio_channels for select to authenticated
using (studio_private.channel_readable(id));
create policy studio_messages_read on public.studio_messages for select to authenticated
using (studio_private.channel_readable(channel_id));
create policy studio_chat_turns_read on public.studio_chat_turns for select to authenticated
using (studio_private.channel_readable(channel_id));
create policy studio_files_message_visible on public.studio_files for select to authenticated
using (
  message_id is not null
  and exists (
    select 1 from public.studio_messages msg
    where msg.id = studio_files.message_id and studio_private.channel_readable(msg.channel_id)
  )
);

-- A handoff also appears in the receiving agent's own channel. Sensitive
-- finance handoffs keep only a generic notice outside the owner-only view.
create function studio_private.share_handoff_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  target_channel uuid;
  target_slack text;
  notice_text text;
begin
  select c.id, c.slack_channel_id into target_channel, target_slack
  from public.studio_channels c where c.kind = 'agent' and c.agent = new.to_agent;
  if target_channel is null then return new; end if;
  notice_text := case when new.sensitive
    then 'Finance handoff shared privately. Open Handoffs to review.'
    else left(new.subject || E'\n\n' || new.message, 8000) end;
  insert into public.studio_messages
    (channel_id, author_kind, author_agent, author_name, body, handoff_id, source, slack_sync)
  values
    (target_channel, 'agent', new.from_agent, initcap(new.from_agent), notice_text, new.id, 'desk',
      case when target_slack is not null then 'queued' else 'none' end);
  return new;
end;
$$;
revoke all on function studio_private.share_handoff_message() from public, anon, authenticated;
create trigger studio_handoff_channel_message after insert on public.studio_handoffs
  for each row execute function studio_private.share_handoff_message();

-- A signed-in member posts to a visible channel. In an agent channel the agent
-- is queued to reply. In the studio channel @mentions choose the replying
-- agents and Michael answers by default. Oscar never answers in the shared
-- channel and his channel stays owner-only.
create function public.studio_post_message(p_channel uuid, p_body text, p_files jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  member_role text;
  target public.studio_channels%rowtype;
  clean_body text := btrim(coalesce(p_body, ''));
  file_count integer := coalesce(jsonb_array_length(p_files), -1);
  new_message uuid;
  replying text[] := '{}';
  item jsonb;
  mention text[];
  candidate text;
  file_path text;
  file_name text;
  file_media text;
  file_bytes integer;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  select m.role into member_role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled;
  if member_role is null or member_role not in ('owner', 'staff') then return null; end if;
  select * into target from public.studio_channels where id = p_channel;
  if not found then return null; end if;
  if target.owner_only and member_role <> 'owner' then return null; end if;
  if char_length(clean_body) > 8000 then return null; end if;
  if translate(clean_body, E'\n\t', '') ~ '[[:cntrl:]]' then return null; end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' or file_count not between 0 and 5 then return null; end if;
  if clean_body = '' and file_count = 0 then return null; end if;

  for item in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(item) <> 'object' then return null; end if;
    file_path := item->>'path';
    file_name := btrim(coalesce(item->>'name', ''));
    file_media := item->>'media_type';
    begin
      file_bytes := (item->>'bytes')::integer;
    exception when others then
      return null;
    end;
    if file_path is null or file_path !~ '^own/[a-f0-9]{64}/[a-f0-9]{64}$' then return null; end if;
    if char_length(file_name) not between 1 and 180 or file_name ~ '[/\\]' or file_name ~ '[[:cntrl:]]' then return null; end if;
    if file_media not in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain',
      'video/mp4', 'video/webm', 'video/quicktime') then return null; end if;
    if file_bytes is null or file_bytes not between 1 and 26214400 then return null; end if;
  end loop;

  insert into public.studio_messages
    (channel_id, author_kind, author_user, author_name, body, source, slack_sync)
  values (
    p_channel, 'member', (select auth.uid()),
    left(coalesce(nullif(btrim((select auth.jwt() ->> 'email')), ''), 'Studio member'), 80),
    clean_body, 'desk', case when target.slack_channel_id is not null then 'queued' else 'none' end
  ) returning id into new_message;

  for item in select value from jsonb_array_elements(p_files) loop
    insert into public.studio_files (message_id, intake_key, path, name, media_type, bytes, expires_at)
    values (new_message, 'channel', item->>'path', btrim(item->>'name'), item->>'media_type', (item->>'bytes')::integer,
      now() + interval '10 years');
  end loop;

  if target.kind = 'agent' then
    replying := array[target.agent];
  else
    for mention in
      select regexp_matches(clean_body, '(^|[^a-z0-9_])@(michael|pam|meredith|oscar|nick|iris|angela)\y', 'gi')
    loop
      candidate := lower(mention[2]);
      if candidate <> 'oscar' and not (candidate = any(replying)) and cardinality(replying) < 3 then
        replying := array_append(replying, candidate);
      end if;
    end loop;
    if cardinality(replying) = 0 then replying := array['michael']; end if;
  end if;

  insert into public.studio_chat_turns (message_id, channel_id, agent)
  select new_message, p_channel, a from unnest(replying) a
  on conflict (message_id, agent) do nothing;
  return new_message;
exception when unique_violation then
  return null;
end;
$$;
revoke all on function public.studio_post_message(uuid, text, jsonb) from public, anon;
grant execute on function public.studio_post_message(uuid, text, jsonb) to authenticated, service_role;

-- Owner-only Slack channel mapping from the Integrations page.
create function public.studio_set_channel_slack(p_channel uuid, p_slack text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  clean text := nullif(btrim(coalesce(p_slack, '')), '');
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return false; end if;
  if not exists (select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner') then return false; end if;
  if clean is not null and clean !~ '^[CG][A-Z0-9]{6,}$' then return false; end if;
  update public.studio_channels set slack_channel_id = clean where id = p_channel;
  return found;
exception when unique_violation then
  return false;
end;
$$;
revoke all on function public.studio_set_channel_slack(uuid, text) from public, anon;
grant execute on function public.studio_set_channel_slack(uuid, text) to authenticated;

-- The worker claims one queued agent reply with a lease.
create function public.studio_claim_chat_turn()
returns setof public.studio_chat_turns language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_chat_turns set status = 'failed', claim_token = null, claimed_at = null,
    error = coalesce(error, 'The reply attempt was interrupted.')
  where status = 'running' and claimed_at < now() - interval '4 minutes' and attempts >= 3;

  return query with next_turn as (
    select id from public.studio_chat_turns
    where attempts < 3 and (status = 'queued' or (status = 'running' and claimed_at < now() - interval '4 minutes'))
    order by created_at limit 1 for update skip locked
  )
  update public.studio_chat_turns t
  set status = 'running', attempts = t.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_turn where t.id = next_turn.id returning t.*;
end;
$$;

create function public.studio_finish_chat_turn(p_turn uuid, p_claim uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  turn public.studio_chat_turns%rowtype;
  trigger_message public.studio_messages%rowtype;
  target public.studio_channels%rowtype;
  clean text := btrim(coalesce(p_body, ''));
  new_message uuid;
begin
  select * into turn from public.studio_chat_turns
    where id = p_turn and claim_token = p_claim and status = 'running' for update;
  if not found then return null; end if;
  if char_length(clean) not between 1 and 6000 then return null; end if;
  if translate(clean, E'\n\t', '') ~ '[[:cntrl:]]' then return null; end if;
  select * into trigger_message from public.studio_messages where id = turn.message_id;
  select * into target from public.studio_channels where id = turn.channel_id;
  insert into public.studio_messages
    (channel_id, author_kind, author_agent, author_name, body, reply_to, slack_thread_ts, source, slack_sync)
  values (
    turn.channel_id, 'agent', turn.agent, initcap(turn.agent), clean, turn.message_id,
    case when trigger_message.source = 'slack' then trigger_message.slack_ts else null end,
    'desk', case when target.slack_channel_id is not null then 'queued' else 'none' end
  ) returning id into new_message;
  update public.studio_chat_turns set status = 'done', reply_message_id = new_message,
    completed_at = now(), claim_token = null, claimed_at = null, error = null
  where id = turn.id;
  return new_message;
end;
$$;

create function public.studio_retry_chat_turn(p_turn uuid, p_claim uuid, p_error text, p_refund boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_chat_turns set
    attempts = case when p_refund then greatest(attempts - 1, 0) else attempts end,
    status = case when not p_refund and attempts >= 3 then 'failed' else 'queued' end,
    error = case when p_refund then null
      else left(coalesce(nullif(btrim(p_error), ''), 'The reply attempt failed.'), 400) end,
    claim_token = null, claimed_at = null
  where id = p_turn and claim_token = p_claim and status = 'running';
  return found;
end;
$$;

-- An agent reply can hand work to another agent. The handoff creates a queued
-- task for the receiver and a message in the receiver's channel. Finance stays
-- with the owner, so automatic chat handoffs never route to Oscar.
create function public.studio_chat_handoff(
  p_from text, p_to text, p_subject text, p_message text, p_payload jsonb, p_reason text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  clean_subject text := btrim(coalesce(p_subject, ''));
  clean_message text := btrim(coalesce(p_message, ''));
  clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  new_handoff uuid := gen_random_uuid();
  new_task uuid;
  sensitive boolean;
begin
  if p_from is null or p_from not in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela') then return null; end if;
  if p_to is null or p_to not in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela') then return null; end if;
  if p_from = p_to or p_to = 'oscar' then return null; end if;
  if char_length(clean_subject) not between 1 and 160 or clean_subject ~ '[[:cntrl:]]' then return null; end if;
  if char_length(clean_message) not between 1 and 8000 then return null; end if;
  if translate(clean_message, E'\n\t', '') ~ '[[:cntrl:]]' then return null; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 12000 then return null; end if;
  if clean_reason is not null and (char_length(clean_reason) not between 8 and 400 or clean_reason ~ '[[:cntrl:]]') then return null; end if;
  if p_to <> 'michael' and p_from <> 'michael' and clean_reason is null then return null; end if;

  sensitive := p_from = 'oscar';
  insert into public.studio_handoffs
    (id, chain_id, hop, from_agent, to_agent, subject, message, payload, exception_reason, sensitive, status)
  values
    (new_handoff, new_handoff, 1, p_from, p_to, clean_subject, clean_message, p_payload, clean_reason, sensitive, 'queued');

  insert into public.studio_tasks (title, detail, lane, agent, source_ref, owner_only)
  values (
    clean_subject,
    left(
      'Handoff from ' || initcap(p_from) || ' to ' || initcap(p_to) || ' from an internal channel.' ||
      E'\n\n' || clean_message ||
      E'\n\nShared data:\n' || p_payload::text,
      8000
    ),
    'Studio', p_to, 'chat', sensitive
  ) returning id into new_task;

  update public.studio_handoffs set task_id = new_task where id = new_handoff;
  insert into public.studio_events (task_id, actor, action, detail)
  values (new_task, null, 'Chat handoff received', clean_subject);
  return new_task;
end;
$$;

-- Outbound Slack delivery is queued on the message and claimed with a lease.
create function public.studio_claim_slack_message()
returns setof public.studio_messages language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_messages m set slack_sync = 'failed', slack_claim_token = null, slack_claimed_at = null,
    slack_error = coalesce(m.slack_error, 'The Slack delivery lease expired after the final attempt.')
  where m.slack_sync = 'sending' and m.slack_claimed_at < now() - interval '4 minutes' and m.slack_attempts >= 3;

  return query with next_message as (
    select m.id from public.studio_messages m
    join public.studio_channels c on c.id = m.channel_id and c.slack_channel_id is not null
    where m.slack_attempts < 3
      and (m.slack_sync = 'queued' or (m.slack_sync = 'sending' and m.slack_claimed_at < now() - interval '4 minutes'))
    order by m.created_at limit 1 for update of m skip locked
  )
  update public.studio_messages m
  set slack_sync = 'sending', slack_attempts = m.slack_attempts + 1, slack_claimed_at = now(), slack_claim_token = gen_random_uuid()
  from next_message where m.id = next_message.id returning m.*;
end;
$$;

create function public.studio_finish_slack_message(p_message uuid, p_claim uuid, p_ok boolean, p_ts text, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_messages m set
    slack_sync = case when p_ok then 'sent' when m.slack_attempts >= 3 then 'failed' else 'queued' end,
    slack_ts = case when p_ok and p_ts is not null and p_ts ~ '^\d{10,16}\.\d{1,9}$' then p_ts else m.slack_ts end,
    slack_channel_id = case when p_ok
      then (select c.slack_channel_id from public.studio_channels c where c.id = m.channel_id)
      else m.slack_channel_id end,
    slack_error = case when p_ok then null
      else left(coalesce(nullif(btrim(p_error), ''), 'Slack did not accept the message.'), 400) end,
    slack_claim_token = null, slack_claimed_at = null
  where m.id = p_message and m.slack_claim_token = p_claim and m.slack_sync = 'sending';
  return found;
end;
$$;

revoke all on function public.studio_claim_chat_turn(), public.studio_finish_chat_turn(uuid, uuid, text),
  public.studio_retry_chat_turn(uuid, uuid, text, boolean),
  public.studio_chat_handoff(text, text, text, text, jsonb, text),
  public.studio_claim_slack_message(), public.studio_finish_slack_message(uuid, uuid, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_claim_chat_turn(), public.studio_finish_chat_turn(uuid, uuid, text),
  public.studio_retry_chat_turn(uuid, uuid, text, boolean),
  public.studio_chat_handoff(text, text, text, text, jsonb, text),
  public.studio_claim_slack_message(), public.studio_finish_slack_message(uuid, uuid, boolean, text, text)
  to service_role;

alter table public.studio_runs drop constraint studio_runs_last_error_check;
alter table public.studio_runs add constraint studio_runs_last_error_check
  check (last_error <@ array[
    'reviews', 'client_mail', 'owner_mail', 'timeout', 'storage', 'webhooks',
    'site_previews', 'weekly_brief', 'followups', 'enquiry_leads',
    'session_retention', 'access_digest', 'rollout', 'chat', 'slack'
  ]::text[]);
