-- Social studio: campaign plans, their copy and the prompts for image and video tools.
-- Every plan stays in the archive. Only the owner can read or save one.

create table public.studio_social_plans (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  goal text not null check (char_length(btrim(goal)) between 1 and 300),
  audience text check (char_length(btrim(audience)) between 1 and 200),
  angle text not null check (angle in ('selected_work', 'process', 'edesign', 'commercial', 'ask', 'suitability')),
  channels text[] not null check (
    cardinality(channels) between 1 and 3
    and channels <@ array['instagram', 'pinterest', 'facebook', 'linkedin', 'tiktok']::text[]
  ),
  starts_on date not null check (isfinite(starts_on)),
  ends_on date not null check (isfinite(ends_on)),
  weeks smallint not null check (weeks between 2 and 6),
  post_count smallint not null check (post_count between 1 and 18),
  plan jsonb not null check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) <= 200000),
  site jsonb check (jsonb_typeof(site) = 'object' and octet_length(site::text) <= 60000),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create index studio_social_plans_created_idx on public.studio_social_plans (created_at desc);

alter table public.studio_social_plans enable row level security;
revoke all on public.studio_social_plans from public, anon, authenticated;
grant select on public.studio_social_plans to authenticated;
grant all on public.studio_social_plans to service_role;

create policy studio_social_plans_owner on public.studio_social_plans for select to authenticated
using ((select studio_private.project_staff(true)));

create function public.studio_save_social_plan(
  plan_title text, plan_goal text, plan_audience text, plan_angle text,
  plan_channels text[], plan_starts date, plan_ends date, plan_weeks smallint,
  plan_body jsonb, plan_site jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
  posts integer;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if plan_title is null or char_length(btrim(plan_title)) not between 1 and 120 then return null; end if;
  if plan_goal is null or char_length(btrim(plan_goal)) not between 1 and 300 then return null; end if;
  if plan_audience is not null and char_length(btrim(plan_audience)) not between 1 and 200 then return null; end if;
  if plan_angle is null or plan_angle not in
    ('selected_work', 'process', 'edesign', 'commercial', 'ask', 'suitability') then return null; end if;
  if plan_channels is null or cardinality(plan_channels) not between 1 and 3 then return null; end if;
  if cardinality(plan_channels) <> (select count(distinct value) from unnest(plan_channels) value) then return null; end if;
  if not (plan_channels <@ array['instagram', 'pinterest', 'facebook', 'linkedin', 'tiktok']::text[]) then return null; end if;
  if plan_weeks is null or plan_weeks not between 2 and 6 then return null; end if;
  if plan_starts is null or plan_ends is null or not isfinite(plan_starts) or not isfinite(plan_ends) then return null; end if;
  if plan_ends <> plan_starts + ((plan_weeks * 7) - 1) then return null; end if;
  if plan_body is null or jsonb_typeof(plan_body) <> 'object' or octet_length(plan_body::text) > 200000 then return null; end if;
  if jsonb_typeof(plan_body -> 'posts') <> 'array' then return null; end if;
  posts := jsonb_array_length(plan_body -> 'posts');
  if posts <> plan_weeks * cardinality(plan_channels) then return null; end if;
  if posts > 18 then return null; end if;
  if plan_site is not null and (jsonb_typeof(plan_site) <> 'object' or octet_length(plan_site::text) > 60000) then return null; end if;

  insert into public.studio_social_plans
    (title, goal, audience, angle, channels, starts_on, ends_on, weeks, post_count, plan, site, created_by)
  values (btrim(plan_title), btrim(plan_goal), nullif(btrim(plan_audience), ''), plan_angle,
    plan_channels, plan_starts, plan_ends, plan_weeks, posts::smallint, plan_body, plan_site, (select auth.uid()))
  returning id into created;
  return created;
end;
$$;

revoke all on function public.studio_save_social_plan(text, text, text, text, text[], date, date, smallint, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.studio_save_social_plan(text, text, text, text, text[], date, date, smallint, jsonb, jsonb)
  to authenticated;
