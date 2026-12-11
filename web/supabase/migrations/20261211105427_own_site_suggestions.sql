create table public.studio_site_scan (
  id boolean primary key default true check (id),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  outcome text check (outcome in ('running', 'complete', 'unavailable')),
  claim uuid
);
insert into public.studio_site_scan default values;

create table public.studio_site_suggestions (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{0,63}$'),
  evidence text not null check (char_length(evidence) between 1 and 500),
  present boolean not null default true,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  state text not null default 'new' check (state in ('new','held','dismissed','requested','previewing','ready','approved')),
  requested_by uuid references auth.users(id) on delete set null,
  work_id uuid unique,
  task_id uuid references public.studio_tasks(id) on delete set null,
  pull_number integer check (pull_number > 0),
  preview_repo text,
  preview_base text,
  preview_project text,
  preview_branch text check (preview_branch ~ '^own-site/[a-z0-9-]{1,90}$'),
  preview_sha text check (preview_sha ~ '^[a-f0-9]{40}$'),
  preview_url text check (preview_url ~ '^https://[a-z0-9-]+\.vercel\.app$'),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null
);
alter table public.studio_site_scan enable row level security;
alter table public.studio_site_suggestions enable row level security;
revoke all on public.studio_site_scan, public.studio_site_suggestions from public, anon, authenticated;
grant select on public.studio_site_scan, public.studio_site_suggestions to authenticated;
grant all on public.studio_site_scan, public.studio_site_suggestions to service_role;
create policy studio_site_scan_owner on public.studio_site_scan for select to authenticated
using ((select studio_private.project_staff(true)));
create policy studio_site_suggestions_owner on public.studio_site_suggestions for select to authenticated
using ((select studio_private.project_staff(true)));

create function public.studio_claim_site_scan()
returns uuid language sql security invoker set search_path = '' as $$
  update public.studio_site_scan set last_attempt_at = now(), outcome = 'running', claim = gen_random_uuid()
  where id and (last_attempt_at is null or last_attempt_at <= now() - interval '15 minutes') returning claim
$$;

create function public.studio_finish_site_scan(scan uuid, findings jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_site_scan set outcome = case when findings is null then 'unavailable' else 'complete' end,
    last_success_at = case when findings is null then last_success_at else now() end, claim = null
  where id and claim = scan;
  if not found then return false; end if;
  if findings is not null then
    update public.studio_site_suggestions set present = false where present and not (findings ? code);
    insert into public.studio_site_suggestions(code,evidence)
    select key,value from jsonb_each_text(findings)
    on conflict (code) do update set evidence = excluded.evidence, present = true, last_seen_at = now();
  end if;
  return true;
end;
$$;

create function public.studio_request_site_work(suggestion text, actor uuid, task_title text, task_detail text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  work uuid;
  job uuid;
begin
  if not exists (select 1 from public.studio_members where user_id = actor and enabled and role = 'owner') then return null; end if;
  update public.studio_site_suggestions set state = 'requested', requested_by = actor, work_id = gen_random_uuid()
  where code = suggestion and state in ('new','held') and present returning work_id into work;
  if work is null then return null; end if;
  insert into public.studio_tasks(title,detail,lane,agent,created_by,source_ref)
  values (task_title, task_detail, 'Studio', 'nick', actor, 'own.site') returning id into job;
  update public.studio_site_suggestions set task_id = job where code = suggestion and work_id = work;
  return work;
end;
$$;

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review','task_failed','mail_attention','daily_summary','worker_failed','usage_near_cap','usage_cap','site_preview'));

create function studio_private.note_site_preview()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.state = 'ready' and new.preview_sha is not null and new.preview_url is not null then
    insert into public.studio_notifications(event_key, kind)
    values ('own-site-preview:' || new.code || ':' || new.preview_sha, 'site_preview')
    on conflict (event_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger studio_own_site_preview_ready after update of state on public.studio_site_suggestions
  for each row execute function studio_private.note_site_preview();

drop function public.studio_claim_notification(text);
create function public.studio_claim_notification(destination text, only_kind text default null)
returns setof public.studio_notifications language plpgsql security invoker set search_path = '' as $$
begin
  if destination is null or char_length(destination) > 254
    or destination !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return; end if;

  update public.studio_notifications set status = 'expired', claim_token = null
  where (only_kind is null or kind = only_kind)
    and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (only_kind is null or kind = only_kind)
      and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
      and created_at >= now() - interval '20 hours' and attempts < 5
      and (recipient is null or recipient = destination)
    order by created_at, id limit 1 for update skip locked
  )
  update public.studio_notifications n set status='sending', recipient=destination, attempts=n.attempts+1,
    claimed_at=now(), claim_token=gen_random_uuid() from next_notice where n.id=next_notice.id returning n.*;
end;
$$;

revoke all on function public.studio_claim_site_scan(), public.studio_finish_site_scan(uuid,jsonb),
  public.studio_request_site_work(text,uuid,text,text), studio_private.note_site_preview(),
  public.studio_claim_notification(text,text) from public, anon, authenticated;
grant execute on function public.studio_claim_site_scan(), public.studio_finish_site_scan(uuid,jsonb),
  public.studio_request_site_work(text,uuid,text,text), public.studio_claim_notification(text,text) to service_role;
