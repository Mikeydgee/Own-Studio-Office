-- Growth: leads, marketing campaigns and lessons from work won or lost.
-- Commercial records remain owner-only. Staff do not see pipeline values.

create table public.studio_opportunities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  channel text not null check (channel in ('website', 'instagram', 'pinterest', 'facebook', 'linkedin',
    'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other')),
  stage text not null default 'new' check (stage in ('new', 'scoping', 'proposal', 'won', 'lost')),
  value_pence integer check (value_pence between 0 and 100000000),
  contact_name text check (char_length(btrim(contact_name)) between 1 and 120),
  source_note text check (char_length(btrim(source_note)) between 1 and 200),
  next_step text check (char_length(btrim(next_step)) between 1 and 300),
  next_on date check (isfinite(next_on)),
  last_contact_on date check (isfinite(last_contact_on)),
  lesson text check (char_length(btrim(lesson)) between 1 and 800),
  outcome_on date check (isfinite(outcome_on)),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.studio_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  goal text not null check (char_length(btrim(goal)) between 1 and 500),
  channel text not null check (channel in ('website', 'instagram', 'pinterest', 'facebook', 'linkedin',
    'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other')),
  status text not null default 'planned' check (status in ('planned', 'live', 'paused', 'done')),
  starts_on date check (isfinite(starts_on)),
  ends_on date check (isfinite(ends_on)),
  budget_pence integer check (budget_pence between 0 and 100000000),
  notes text check (char_length(btrim(notes)) between 1 and 800),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_on is null or ends_on is null or ends_on >= starts_on)
);

create index studio_opportunities_open_idx on public.studio_opportunities (next_on, created_at)
  where stage in ('new', 'scoping', 'proposal');
create index studio_opportunities_channel_idx on public.studio_opportunities (channel, outcome_on desc);
create index studio_campaigns_status_idx on public.studio_campaigns (status, ends_on);

alter table public.studio_opportunities enable row level security;
alter table public.studio_campaigns enable row level security;
revoke all on public.studio_opportunities, public.studio_campaigns from public, anon, authenticated;
grant select on public.studio_opportunities, public.studio_campaigns to authenticated;
grant all on public.studio_opportunities, public.studio_campaigns to service_role;

create policy studio_opportunities_owner on public.studio_opportunities for select to authenticated
using ((select studio_private.project_staff(true)));
create policy studio_campaigns_owner on public.studio_campaigns for select to authenticated
using ((select studio_private.project_staff(true)));

create function public.studio_create_opportunity(
  op_name text, op_channel text, op_stage text, op_value_pence integer,
  op_contact text, op_next_step text, op_next_on date, op_source text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if op_name is null or char_length(btrim(op_name)) not between 1 and 120 then return null; end if;
  if op_channel is null or op_channel not in ('website', 'instagram', 'pinterest', 'facebook', 'linkedin',
    'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other') then return null; end if;
  if coalesce(op_stage, 'new') not in ('new', 'scoping', 'proposal', 'won', 'lost') then return null; end if;
  if op_value_pence is not null and op_value_pence not between 0 and 100000000 then return null; end if;
  if op_contact is not null and char_length(btrim(op_contact)) not between 1 and 120 then return null; end if;
  if op_next_step is not null and char_length(btrim(op_next_step)) not between 1 and 300 then return null; end if;
  if op_source is not null and char_length(btrim(op_source)) not between 1 and 200 then return null; end if;
  if op_next_on is not null and not isfinite(op_next_on) then return null; end if;

  insert into public.studio_opportunities
    (name, channel, stage, value_pence, contact_name, next_step, next_on, source_note, created_by)
  values (btrim(op_name), op_channel, coalesce(op_stage, 'new'), op_value_pence,
    nullif(btrim(op_contact), ''), nullif(btrim(op_next_step), ''), op_next_on,
    nullif(btrim(op_source), ''), (select auth.uid()))
  returning id into created;
  return created;
end;
$$;

create function public.studio_update_opportunity(
  op uuid, op_stage text, op_value_pence integer, op_next_step text,
  op_next_on date, op_last_contact date, op_lesson text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if op_stage is null or op_stage not in ('new', 'scoping', 'proposal', 'won', 'lost') then return false; end if;
  if op_value_pence is not null and op_value_pence not between 0 and 100000000 then return false; end if;
  if op_next_step is not null and char_length(btrim(op_next_step)) not between 1 and 300 then return false; end if;
  if op_lesson is not null and char_length(btrim(op_lesson)) not between 1 and 800 then return false; end if;
  if op_next_on is not null and not isfinite(op_next_on) then return false; end if;
  if op_last_contact is not null and not isfinite(op_last_contact) then return false; end if;

  perform 1 from public.studio_opportunities o where o.id = op for update;
  if not found then return false; end if;

  update public.studio_opportunities o
  set stage = op_stage,
      value_pence = op_value_pence,
      next_step = nullif(btrim(op_next_step), ''),
      next_on = op_next_on,
      last_contact_on = op_last_contact,
      lesson = nullif(btrim(op_lesson), ''),
      outcome_on = case when op_stage in ('won', 'lost')
        then coalesce(o.outcome_on, (now() at time zone 'Europe/London')::date) else null end,
      updated_at = now()
  where o.id = op;
  return found;
end;
$$;

create function public.studio_create_campaign(
  c_name text, c_goal text, c_channel text, c_status text,
  c_starts date, c_ends date, c_budget_pence integer, c_notes text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if c_name is null or char_length(btrim(c_name)) not between 1 and 120 then return null; end if;
  if c_goal is null or char_length(btrim(c_goal)) not between 1 and 500 then return null; end if;
  if c_channel is null or c_channel not in ('website', 'instagram', 'pinterest', 'facebook', 'linkedin',
    'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other') then return null; end if;
  if coalesce(c_status, 'planned') not in ('planned', 'live', 'paused', 'done') then return null; end if;
  if c_budget_pence is not null and c_budget_pence not between 0 and 100000000 then return null; end if;
  if c_notes is not null and char_length(btrim(c_notes)) not between 1 and 800 then return null; end if;
  if c_starts is not null and not isfinite(c_starts) then return null; end if;
  if c_ends is not null and not isfinite(c_ends) then return null; end if;
  if c_starts is not null and c_ends is not null and c_ends < c_starts then return null; end if;

  insert into public.studio_campaigns
    (name, goal, channel, status, starts_on, ends_on, budget_pence, notes, created_by)
  values (btrim(c_name), btrim(c_goal), c_channel, coalesce(c_status, 'planned'),
    c_starts, c_ends, c_budget_pence, nullif(btrim(c_notes), ''), (select auth.uid()))
  returning id into created;
  return created;
end;
$$;

create function public.studio_update_campaign(camp uuid, c_status text, c_notes text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if c_status is null or c_status not in ('planned', 'live', 'paused', 'done') then return false; end if;
  if c_notes is not null and char_length(btrim(c_notes)) not between 1 and 800 then return false; end if;

  update public.studio_campaigns c
  set status = c_status, notes = nullif(btrim(c_notes), ''), updated_at = now()
  where c.id = camp;
  return found;
end;
$$;

alter table public.studio_tasks drop constraint studio_tasks_agent_check;
alter table public.studio_tasks add constraint studio_tasks_agent_check
  check (agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela'));

revoke all on function public.studio_create_opportunity(text, text, text, integer, text, text, date, text),
  public.studio_update_opportunity(uuid, text, integer, text, date, date, text),
  public.studio_create_campaign(text, text, text, text, date, date, integer, text),
  public.studio_update_campaign(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_create_opportunity(text, text, text, integer, text, text, date, text),
  public.studio_update_opportunity(uuid, text, integer, text, date, date, text),
  public.studio_create_campaign(text, text, text, text, date, date, integer, text),
  public.studio_update_campaign(uuid, text, text)
  to authenticated;
