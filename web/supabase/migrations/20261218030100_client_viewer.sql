-- Successor named-client Viewer. Legacy bearer-link portal is deliberately unchanged.
create table public.studio_client_views (
  project_id uuid primary key references public.studio_projects(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  summary text not null default '' check (char_length(summary) <= 1600),
  next_step text not null default '' check (char_length(next_step) <= 600),
  next_actor text not null default 'studio' check (next_actor in ('studio', 'client', 'none')),
  published_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.studio_client_memberships (
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  granted_at timestamptz not null default now(),
  granted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  expires_at timestamptz not null,
  primary key (project_id, user_id)
);
create index studio_client_memberships_active_user on public.studio_client_memberships(user_id, project_id)
  where revoked_at is null;
create index studio_client_memberships_active_email on public.studio_client_memberships(email)
  where revoked_at is null;

create table public.studio_client_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_client_views(project_id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  start_on date not null check (isfinite(start_on)),
  end_on date check (end_on is null or (isfinite(end_on) and end_on >= start_on)),
  certainty text not null check (certainty in ('estimated', 'confirmed')),
  owner_side text not null check (owner_side in ('studio', 'client', 'none')),
  client_note text not null default '' check (char_length(client_note) <= 600),
  created_at timestamptz not null default now()
);
create index studio_client_milestones_project on public.studio_client_milestones(project_id, start_on, id);

alter table public.studio_client_views enable row level security;
alter table public.studio_client_memberships enable row level security;
alter table public.studio_client_milestones enable row level security;
revoke all on public.studio_client_views, public.studio_client_memberships, public.studio_client_milestones
  from public, anon, authenticated;

-- Use the current, verified account on every request. An emailed project URL
-- by itself never grants access. Account email changes, expiry and revocation fail closed.
create function studio_private.client_project_member(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_client_memberships m
    join auth.users u on u.id = m.user_id
    join public.studio_client_views v on v.project_id = m.project_id and v.published_at is not null
    where m.project_id = p_project and m.user_id = (select auth.uid()) and m.revoked_at is null
      and m.expires_at > now() and m.email = lower(btrim(to_jsonb(u)->>'email'))
      and nullif(to_jsonb(u)->>'email_confirmed_at', '') is not null
  )
$$;
revoke all on function studio_private.client_project_member(uuid) from public, anon, authenticated;

-- No enumeration from the browser. The server still uses an ordinary auth
-- client and the provider's existing account only, after the OTP rate guard.
create function public.studio_client_access_request_allowed(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_client_memberships m
    join auth.users u on u.id = m.user_id
    join public.studio_client_views v on v.project_id = m.project_id and v.published_at is not null
    where m.email = lower(btrim(p_email)) and m.revoked_at is null and m.expires_at > now()
      and m.email = lower(btrim(to_jsonb(u)->>'email'))
      and nullif(to_jsonb(u)->>'email_confirmed_at', '') is not null
  )
$$;
revoke all on function public.studio_client_access_request_allowed(text) from public, anon, authenticated;
grant execute on function public.studio_client_access_request_allowed(text) to service_role;

create function public.studio_client_viewer_list()
returns table(project_id uuid, title text) language sql stable security definer set search_path = '' as $$
  select v.project_id, v.title from public.studio_client_memberships m
  join public.studio_client_views v on v.project_id = m.project_id
  where m.user_id = (select auth.uid()) and studio_private.client_project_member(v.project_id)
  order by v.title, v.project_id
$$;

create function public.studio_client_viewer(p_project uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'project_id', v.project_id, 'title', v.title, 'summary', v.summary,
    'next_step', v.next_step, 'next_actor', v.next_actor, 'updated_at', v.updated_at,
    'milestones', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'start_on', m.start_on, 'end_on', m.end_on,
        'certainty', m.certainty, 'owner_side', m.owner_side, 'client_note', m.client_note
      ) order by m.start_on, m.id) from public.studio_client_milestones m where m.project_id = v.project_id
    ), '[]'::jsonb)
  ) from public.studio_client_views v
  where v.project_id = p_project and studio_private.client_project_member(v.project_id)
$$;

create function public.studio_client_viewer_admin(p_project uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'project_id', p.id, 'published', v.published_at is not null,
    'title', v.title, 'summary', v.summary, 'next_step', v.next_step, 'next_actor', v.next_actor,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'name', m.display_name, 'email', m.email, 'expires_at', m.expires_at,
        'active', m.revoked_at is null and m.expires_at > now()
          and m.email = lower(btrim(to_jsonb(u)->>'email'))
          and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null
      ) order by m.granted_at desc) from public.studio_client_memberships m
      join auth.users u on u.id = m.user_id where m.project_id = p.id
    ), '[]'::jsonb),
    'milestones', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'start_on', m.start_on,
        'end_on', m.end_on, 'certainty', m.certainty, 'owner_side', m.owner_side, 'client_note', m.client_note)
          order by m.start_on, m.id) from public.studio_client_milestones m where m.project_id = p.id
    ), '[]'::jsonb)
  ) from public.studio_projects p left join public.studio_client_views v on v.project_id = p.id
  where p.id = p_project and (select studio_private.project_staff(true))
$$;

create function public.studio_client_viewer_publish(
  p_project uuid, p_title text, p_summary text, p_next_step text, p_actor text, p_published boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(btrim(coalesce(p_title, ''))) not between 1 and 160
    or char_length(coalesce(p_summary, '')) > 1600 or char_length(coalesce(p_next_step, '')) > 600
    or p_actor is null or p_actor not in ('studio', 'client', 'none') or p_published is null
    or not exists (select 1 from public.studio_projects p where p.id = p_project) then return false; end if;
  insert into public.studio_client_views (project_id, title, summary, next_step, next_actor, published_at)
  values (p_project, btrim(p_title), btrim(coalesce(p_summary, '')), btrim(coalesce(p_next_step, '')), p_actor,
    case when p_published then now() else null end)
  on conflict (project_id) do update set title = excluded.title, summary = excluded.summary,
    next_step = excluded.next_step, next_actor = excluded.next_actor,
    published_at = case when excluded.published_at is null then null
      else coalesce(studio_client_views.published_at, excluded.published_at) end,
    updated_at = now();
  return true;
end;
$$;

create function public.studio_client_viewer_grant(p_project uuid, p_email text, p_name text, p_expires timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
  address text := lower(btrim(coalesce(p_email, '')));
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(address) not between 3 and 254
    or char_length(btrim(coalesce(p_name, ''))) not between 1 and 120
    or p_expires is null or not isfinite(p_expires) or p_expires <= now() or p_expires > now() + interval '370 days'
    or not exists (select 1 from public.studio_client_views v where v.project_id = p_project) then return false; end if;
  select u.id into who from auth.users u where lower(btrim(to_jsonb(u)->>'email')) = address
    and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null
    and not exists (select 1 from public.studio_members s where s.user_id = u.id and s.enabled);
  if who is null then return false; end if;
  insert into public.studio_client_memberships (project_id, user_id, email, display_name, expires_at, granted_by)
  values (p_project, who, address, btrim(p_name), p_expires, (select auth.uid()))
  on conflict (project_id, user_id) do update set email = excluded.email, display_name = excluded.display_name,
    expires_at = excluded.expires_at, revoked_at = null, granted_at = now(), granted_by = excluded.granted_by;
  return true;
end;
$$;

create function public.studio_client_viewer_revoke(p_project uuid, p_user uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  update public.studio_client_memberships set revoked_at = now()
    where project_id = p_project and user_id = p_user and revoked_at is null;
  return found;
end;
$$;

create function public.studio_client_viewer_milestone(
  p_project uuid, p_milestone uuid, p_title text, p_start date, p_end date, p_certainty text, p_actor text, p_note text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(btrim(coalesce(p_title, ''))) not between 1 and 160 or char_length(coalesce(p_note, '')) > 600
    or p_start is null or not isfinite(p_start) or (p_end is not null and (not isfinite(p_end) or p_end < p_start))
    or p_certainty is null or p_certainty not in ('estimated', 'confirmed')
    or p_actor is null or p_actor not in ('studio', 'client', 'none')
    or not exists (select 1 from public.studio_client_views v where v.project_id = p_project) then return false; end if;
  if p_milestone is null then
    insert into public.studio_client_milestones (project_id,title,start_on,end_on,certainty,owner_side,client_note)
    values (p_project,btrim(p_title),p_start,p_end,p_certainty,p_actor,btrim(coalesce(p_note,'')));
  else
    update public.studio_client_milestones set title=btrim(p_title), start_on=p_start, end_on=p_end,
      certainty=p_certainty, owner_side=p_actor, client_note=btrim(coalesce(p_note,''))
      where id=p_milestone and project_id=p_project;
    if not found then return false; end if;
  end if;
  return true;
end;
$$;

revoke all on function public.studio_client_viewer_list(), public.studio_client_viewer(uuid),
  public.studio_client_viewer_admin(uuid), public.studio_client_viewer_publish(uuid,text,text,text,text,boolean),
  public.studio_client_viewer_grant(uuid,text,text,timestamptz), public.studio_client_viewer_revoke(uuid,uuid),
  public.studio_client_viewer_milestone(uuid,uuid,text,date,date,text,text,text)
  from public, anon, authenticated;
grant execute on function public.studio_client_viewer_list(), public.studio_client_viewer(uuid),
  public.studio_client_viewer_admin(uuid), public.studio_client_viewer_publish(uuid,text,text,text,text,boolean),
  public.studio_client_viewer_grant(uuid,text,text,timestamptz), public.studio_client_viewer_revoke(uuid,uuid),
  public.studio_client_viewer_milestone(uuid,uuid,text,date,date,text,text,text)
  to authenticated;
