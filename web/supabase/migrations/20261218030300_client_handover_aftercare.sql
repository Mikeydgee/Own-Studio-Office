-- Client-safe handover and local aftercare drafts. No old portal mutation and
-- no trigger/API to send mail, place orders, or mark delivery.
create table public.studio_client_snags (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_client_views(project_id) on delete cascade,
  area text not null check (char_length(btrim(area)) between 1 and 120),
  description text not null check (char_length(btrim(description)) between 1 and 600),
  next_owner text not null check (next_owner in ('studio','client','none')),
  due_on date check (due_on is null or isfinite(due_on)),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references auth.users(id),
  closure text check (char_length(btrim(closure)) between 1 and 500)
);

create table public.studio_client_handover (
  project_id uuid not null references public.studio_client_views(project_id) on delete cascade,
  revision integer not null check (revision>0),
  final_schedule text not null check (char_length(btrim(final_schedule)) between 1 and 2000),
  care text not null check (char_length(btrim(care)) between 1 and 2000),
  guarantees text not null check (char_length(btrim(guarantees)) between 1 and 1500),
  snag_snapshot jsonb not null check (jsonb_typeof(snag_snapshot)='array'),
  contact_user uuid not null references auth.users(id),
  issued_at timestamptz not null default now(),
  issued_by uuid not null references auth.users(id),
  primary key(project_id,revision)
);

create table public.studio_client_handover_receipts (
  project_id uuid primary key,
  revision integer not null,
  client_user uuid not null references auth.users(id),
  client_name text not null check (char_length(btrim(client_name)) between 1 and 120),
  signed_at timestamptz not null default now(),
  completed_on date not null check (isfinite(completed_on)),
  foreign key(project_id,revision) references public.studio_client_handover(project_id,revision)
);

create table public.studio_client_aftercare_drafts (
  project_id uuid not null references public.studio_client_handover_receipts(project_id) on delete cascade,
  purpose text not null check (purpose in ('check_in','review_request')),
  due_on date not null check (isfinite(due_on)),
  contact_user uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key(project_id,purpose)
);

create index studio_client_snags_by_project on public.studio_client_snags(project_id,created_at);
alter table public.studio_client_snags enable row level security;
alter table public.studio_client_handover enable row level security;
alter table public.studio_client_handover_receipts enable row level security;
alter table public.studio_client_aftercare_drafts enable row level security;
revoke all on public.studio_client_snags,public.studio_client_handover,public.studio_client_handover_receipts,
  public.studio_client_aftercare_drafts from public,anon,authenticated;

create function public.studio_client_record_snag(
  p_project uuid,p_area text,p_description text,p_actor text,p_due date
) returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid;
begin
  if not coalesce(studio_private.project_staff(true),false)
    or char_length(btrim(coalesce(p_area,''))) not between 1 and 120
    or char_length(btrim(coalesce(p_description,''))) not between 1 and 600
    or p_actor is null or p_actor not in ('studio','client','none')
    or (p_due is not null and not isfinite(p_due)) then return null; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return null; end if;
  insert into public.studio_client_snags(project_id,area,description,next_owner,due_on)
    values(p_project,btrim(p_area),btrim(p_description),p_actor,p_due) returning id into created;
  return created;
end;
$$;

create function public.studio_client_close_snag(p_project uuid,p_snag uuid,p_closure text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true),false)
    or char_length(btrim(coalesce(p_closure,''))) not between 1 and 500 then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return false; end if;
  update public.studio_client_snags set closure=btrim(p_closure),closed_by=(select auth.uid()),closed_at=now()
    where project_id=p_project and id=p_snag and closed_at is null;
  return found;
end;
$$;

create function studio_private.client_handover_ready(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.studio_client_snags s where s.project_id=p_project and s.closed_at is null)
    and not exists (select 1 from public.studio_client_variations x where x.project_id=p_project
      and x.status in ('requested','quoted','accepted'))
    and not exists (
      select 1 from public.studio_client_reviews r left join public.studio_client_review_receipts e
        on e.review_id=r.id and e.revision=r.current_revision
      where r.project_id=p_project and e.review_id is null
    )
$$;
revoke all on function studio_private.client_handover_ready(uuid) from public,anon,authenticated;

-- A later revision, response or snag change makes a pending pack stale even
-- if the register has since become clear again.
create function studio_private.client_handover_snapshot_current(p_project uuid,p_issued_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.studio_client_snags s where s.project_id=p_project
     and (s.created_at>p_issued_at or s.closed_at>p_issued_at))
    and not exists (select 1 from public.studio_client_reviews r
      join public.studio_client_review_revisions e on e.review_id=r.id
      left join public.studio_client_review_receipts q on q.review_id=e.review_id and q.revision=e.revision
      where r.project_id=p_project and (e.issued_at>p_issued_at or q.responded_at>p_issued_at))
    and not exists (select 1 from public.studio_client_variations x where x.project_id=p_project
      and (x.requested_at>p_issued_at or x.committed_at>p_issued_at))
$$;
revoke all on function studio_private.client_handover_snapshot_current(uuid,timestamptz) from public,anon,authenticated;

-- Optional later operations migration. Only an owner DTO sees a Boolean
-- pause, never the feedback text. If the signal is unavailable, hold the review draft.
create function studio_private.client_aftercare_feedback_hold(p_project uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare hold boolean;
begin
  if to_regclass('public.studio_client_feedback') is null then return true; end if;
  execute 'select exists(select 1 from public.studio_client_feedback f where f.project_id=$1 and f.resolved_at is null)'
    into hold using p_project;
  return coalesce(hold,true);
exception when undefined_table or undefined_column then return true;
end;
$$;
revoke all on function studio_private.client_aftercare_feedback_hold(uuid) from public,anon,authenticated;

create function public.studio_client_publish_handover(
  p_project uuid,p_prior integer,p_schedule text,p_care text,p_guarantees text,p_contact uuid,p_snags_checked boolean
) returns integer language plpgsql security definer set search_path = '' as $$
declare latest integer;
begin
  if not coalesce(studio_private.project_staff(true),false) or p_snags_checked is not true
    or char_length(btrim(coalesce(p_schedule,''))) not between 1 and 2000
    or char_length(btrim(coalesce(p_care,''))) not between 1 and 2000
    or char_length(btrim(coalesce(p_guarantees,''))) not between 1 and 1500 then return null; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project and v.published_at is not null for update;
  if not found or not studio_private.client_handover_ready(p_project) then return null; end if;
  if exists (select 1 from public.studio_client_handover_receipts x where x.project_id=p_project) then return null; end if;
  if not exists (
    select 1 from public.studio_client_memberships m join auth.users u on u.id=m.user_id
    where m.project_id=p_project and m.user_id=p_contact and m.revoked_at is null and m.expires_at>now()
      and m.email=lower(btrim(to_jsonb(u)->>'email')) and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null
  ) then return null; end if;
  select max(h.revision) into latest from public.studio_client_handover h where h.project_id=p_project;
  if latest is distinct from p_prior then return null; end if;
  insert into public.studio_client_handover
    (project_id,revision,final_schedule,care,guarantees,snag_snapshot,contact_user,issued_by)
  values(p_project,coalesce(latest,0)+1,btrim(p_schedule),btrim(p_care),btrim(p_guarantees),
    coalesce((select jsonb_agg(jsonb_build_object('area',s.area,'description',s.description,
      'closure',s.closure,'closed_at',s.closed_at) order by s.created_at,s.id)
      from public.studio_client_snags s where s.project_id=p_project),'[]'::jsonb),p_contact,(select auth.uid()));
  return coalesce(latest,0)+1;
end;
$$;

create function public.studio_client_accept_handover(p_project uuid,p_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  handover public.studio_client_handover%rowtype;
  sign_name text;
  completed date := (now() at time zone 'Europe/London')::date;
begin
  if not studio_private.client_project_member(p_project) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project and v.published_at is not null for update;
  if not found or not studio_private.client_handover_ready(p_project) then return false; end if;
  select * into handover from public.studio_client_handover h where h.project_id=p_project order by revision desc limit 1;
  if not found or handover.revision is distinct from p_revision
    or handover.contact_user is distinct from (select auth.uid())
    or not studio_private.client_handover_snapshot_current(p_project,handover.issued_at) then return false; end if;
  select m.display_name into sign_name from public.studio_client_memberships m
    where m.project_id=p_project and m.user_id=(select auth.uid()) and m.revoked_at is null and m.expires_at>now() for share;
  if sign_name is null then return false; end if;
  insert into public.studio_client_handover_receipts(project_id,revision,client_user,client_name,completed_on)
    values(p_project,p_revision,(select auth.uid()),sign_name,completed) on conflict (project_id) do nothing;
  if not found then return false; end if;
  insert into public.studio_client_aftercare_drafts(project_id,purpose,due_on,contact_user)
    values (p_project,'check_in',completed+42,handover.contact_user),(p_project,'review_request',completed+56,handover.contact_user)
    on conflict (project_id,purpose) do nothing;
  return true;
end;
$$;

create function public.studio_client_handover_bundle(p_project uuid,p_owner boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if p_owner is true then
    if not coalesce(studio_private.project_staff(true),false) then return null; end if;
  elsif not studio_private.client_project_member(p_project) then return null; end if;
  select jsonb_build_object(
    'snags',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'area',s.area,'description',s.description,
       'next_owner',s.next_owner,'due_on',s.due_on,'closed',s.closed_at is not null,'closure',s.closure)
       order by s.created_at,s.id) from public.studio_client_snags s where s.project_id=p_project),'[]'::jsonb),
    'handover',(select jsonb_build_object('revision',h.revision,'issued_at',h.issued_at,'final_schedule',h.final_schedule,
      'care',h.care,'guarantees',h.guarantees,'snag_snapshot',h.snag_snapshot,
      'can_accept',q.project_id is null and h.contact_user=(select auth.uid()) and studio_private.client_handover_ready(p_project)
        and studio_private.client_handover_snapshot_current(p_project,h.issued_at),
      'signed_at',q.signed_at,'completed_on',q.completed_on,'client_name',q.client_name)
      from public.studio_client_handover h left join public.studio_client_handover_receipts q
        on q.project_id=h.project_id and q.revision=h.revision
      where h.project_id=p_project order by h.revision desc limit 1),
    'aftercare',case when p_owner is true then coalesce((
      select jsonb_agg(jsonb_build_object('purpose',d.purpose,'due_on',d.due_on,
        'contact_available',m.revoked_at is null and coalesce(m.expires_at>now(),false)
          and coalesce(m.email=lower(btrim(to_jsonb(u)->>'email')),false)
          and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null,
        'hold_for_snag',exists(select 1 from public.studio_client_snags s where s.project_id=p_project and s.closed_at is null),
        'hold_for_feedback',d.purpose='review_request' and studio_private.client_aftercare_feedback_hold(p_project)
      ) order by d.due_on)
      from public.studio_client_aftercare_drafts d left join public.studio_client_memberships m
        on m.project_id=d.project_id and m.user_id=d.contact_user left join auth.users u on u.id=d.contact_user
      where d.project_id=p_project
    ),'[]'::jsonb) else '[]'::jsonb end
  ) into payload;
  return payload;
end;
$$;

revoke all on function public.studio_client_record_snag(uuid,text,text,text,date),
  public.studio_client_close_snag(uuid,uuid,text), public.studio_client_publish_handover(uuid,integer,text,text,text,uuid,boolean),
  public.studio_client_accept_handover(uuid,integer), public.studio_client_handover_bundle(uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.studio_client_record_snag(uuid,text,text,text,date),
  public.studio_client_close_snag(uuid,uuid,text), public.studio_client_publish_handover(uuid,integer,text,text,text,uuid,boolean),
  public.studio_client_accept_handover(uuid,integer), public.studio_client_handover_bundle(uuid,boolean)
  to authenticated;
