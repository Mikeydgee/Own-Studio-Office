-- The client project page grows from a stage note into a real portal. Public
-- access is only through a hashed project link; staff data stays behind RLS.

alter table public.studio_projects
  add column payment_status text not null default 'not_set'
    check (payment_status in ('not_set', 'deposit_due', 'deposit_paid', 'paid_in_full')),
  add column source_enquiry_id uuid references public.studio_enquiries(enquiry_id) on delete set null;

alter table public.studio_project_decisions
  add column client_visible boolean not null default false;
grant update (client_visible) on public.studio_project_decisions to authenticated;

create table public.studio_project_updates (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  note text not null check (char_length(btrim(note)) between 1 and 2000),
  image_url text check (image_url is null or (char_length(image_url) <= 2048 and image_url ~ '^https://[^[:space:]]+$')),
  visible boolean not null default true,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index studio_project_updates_recent on public.studio_project_updates (project_id, created_at desc, id desc);
alter table public.studio_project_updates enable row level security;
revoke all on public.studio_project_updates from public, anon, authenticated;
grant select on public.studio_project_updates to authenticated;
grant insert (project_id, title, note, image_url, visible) on public.studio_project_updates to authenticated;
grant update (title, note, image_url, visible) on public.studio_project_updates to authenticated;
grant all on public.studio_project_updates to service_role;
create policy studio_project_updates_read on public.studio_project_updates for select to authenticated
using ((select studio_private.project_staff()));
create policy studio_project_updates_insert on public.studio_project_updates for insert to authenticated
with check ((select studio_private.project_staff()) and created_by = (select auth.uid()));
create policy studio_project_updates_edit on public.studio_project_updates for update to authenticated
using ((select studio_private.project_staff()))
with check ((select studio_private.project_staff()));

create function public.studio_set_project_payment(project uuid, payment text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if payment is null or payment not in ('not_set', 'deposit_due', 'deposit_paid', 'paid_in_full') then return false; end if;
  update public.studio_projects set payment_status = payment where id = project;
  return found;
end;
$$;
revoke all on function public.studio_set_project_payment(uuid, text) from public, anon, authenticated;
grant execute on function public.studio_set_project_payment(uuid, text) to authenticated, service_role;

-- One read for the public page. The projection is deliberately narrow: no
-- budget, costs, supplier data, internal notes or private decisions.
create function public.studio_set_project_enquiry(project uuid, enquiry uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) then return false; end if;
  if enquiry is not null and not exists (
    select 1 from public.studio_enquiries e where e.enquiry_id = enquiry
  ) then return false; end if;
  update public.studio_projects set source_enquiry_id = enquiry where id = project;
  return found;
end;
$$;
revoke all on function public.studio_set_project_enquiry(uuid, uuid) from public, anon, authenticated;
grant execute on function public.studio_set_project_enquiry(uuid, uuid) to authenticated, service_role;

create function public.studio_client_portal(link_hash text)
returns table (portal jsonb)
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'project', jsonb_build_object(
      'title', p.title,
      'current_stage', p.current_stage,
      'progress', p.progress,
      'next_step', l.next_step,
      'payment_status', p.payment_status,
      'signoff_status', p.signoff_status,
      'can_sign', (p.signoff_status = 'pending' and coalesce(p.open_snags, 0) = 0)
    ),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id, 'title', u.title, 'note', u.note, 'image_url', u.image_url, 'created_at', u.created_at
      ) order by u.created_at desc, u.id desc)
      from public.studio_project_updates u
      where u.project_id = p.id and u.visible
    ), '[]'::jsonb),
    'decisions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'title', d.title, 'detail', d.detail, 'needed_by', d.needed_by
      ) order by d.needed_by nulls last, d.created_at desc, d.id desc)
      from public.studio_project_decisions d
      where d.project_id = p.id and d.status = 'open' and d.client_visible
    ), '[]'::jsonb),
    'quote', (
      select jsonb_build_object('version', q.version, 'status', q.status, 'sent_at', q.sent_at)
      from public.studio_quote_documents q
      where p.source_enquiry_id is not null and q.enquiry_id = p.source_enquiry_id
      order by q.version desc
      limit 1
    )
  )
  from public.studio_client_links l
  join public.studio_projects p on p.id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now();
$$;
revoke all on function public.studio_client_portal(text) from public, anon, authenticated;
grant execute on function public.studio_client_portal(text) to service_role;

create function public.studio_client_decide(
  link_hash text, decision uuid, decision_outcome text, client_name text, note text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  clean_name text := btrim(coalesce(client_name, ''));
  clean_note text := btrim(coalesce(note, ''));
begin
  if link_hash is null or decision is null then return false; end if;
  select l.project_id into target_project
  from public.studio_client_links l
  where l.token_hash = link_hash and l.expires_at > now();
  if target_project is null then return false; end if;
  if decision_outcome is null or decision_outcome not in ('approved', 'declined') then return false; end if;
  if char_length(clean_name) not between 1 and 120 or char_length(clean_note) > 500 then return false; end if;

  update public.studio_project_decisions d
  set status = decision_outcome,
      outcome_evidence = case decision_outcome
        when 'approved' then 'Client approved via project link'
        else 'Client declined via project link'
      end || ' — ' || clean_name || case when clean_note = '' then '' else '. ' || clean_note end,
      outcome_on = (now() at time zone 'Europe/London')::date,
      resolved_at = now(),
      resolved_by = null
  where d.project_id = target_project and d.id = decision
    and d.status = 'open' and d.client_visible;
  return found;
end;
$$;
revoke all on function public.studio_client_decide(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.studio_client_decide(text, uuid, text, text, text) to service_role;

create function public.studio_client_sign(link_hash text, client_name text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  clean_name text := btrim(coalesce(client_name, ''));
  changed boolean;
begin
  if link_hash is null then return false; end if;
  select l.project_id into target_project
  from public.studio_client_links l
  where l.token_hash = link_hash and l.expires_at > now();
  if target_project is null or char_length(clean_name) not between 1 and 120 then return false; end if;

  update public.studio_projects p
  set signoff_status = 'signed',
      signoff_note = 'Client sign-off via project link — ' || clean_name,
      status = 'completed',
      progress = 100,
      current_stage = 6
  where p.id = target_project and p.signoff_status = 'pending'
    and coalesce(p.open_snags, 0) = 0;
  changed := found;

  if changed then
    insert into public.studio_project_activity(project_id, actor, text)
    values (target_project, clean_name, 'Client sign-off via project link.');
  end if;
  return changed;
end;
$$;
revoke all on function public.studio_client_sign(text, text) from public, anon, authenticated;
grant execute on function public.studio_client_sign(text, text) to service_role;
