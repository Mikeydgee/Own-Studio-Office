-- Brief interpretations built from space readings. Drafts stay owner-only.
-- Staff can read the confirmed review only. Confirming a draft supersedes
-- the previous confirmed review for the same project and room.

create table public.studio_space_reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  room_id uuid,
  status text not null default 'draft' check (status in ('draft', 'confirmed', 'superseded')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 64000),
  source_input_ids uuid[] not null check (cardinality(source_input_ids) between 1 and 12),
  model text check (model is null or char_length(model) <= 200),
  prompt_version text not null check (char_length(prompt_version) between 1 and 80),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  foreign key (project_id, room_id) references public.studio_project_rooms(project_id, id),
  check (status <> 'confirmed' or (confirmed_by is not null and confirmed_at is not null))
);

create index studio_space_reviews_project_recent
  on public.studio_space_reviews (project_id, created_at desc, id desc);
create index studio_space_reviews_source_recent
  on public.studio_space_reviews (project_id, status, confirmed_at desc);
create unique index studio_space_reviews_one_confirmed
  on public.studio_space_reviews (
    project_id, coalesce(room_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) where status = 'confirmed';

alter table public.studio_space_reviews enable row level security;
revoke all on public.studio_space_reviews from public, anon, authenticated;
grant select, insert, delete on public.studio_space_reviews to authenticated;
grant all on public.studio_space_reviews to service_role;

create policy studio_space_reviews_read on public.studio_space_reviews
  for select to authenticated using (
    (select studio_private.project_staff())
    and (status = 'confirmed' or (select studio_private.project_staff(true)))
  );

create policy studio_space_reviews_owner_insert on public.studio_space_reviews
  for insert to authenticated with check (
    (select studio_private.project_staff(true))
    and status = 'draft'
    and created_by = (select auth.uid())
    and confirmed_by is null
    and confirmed_at is null
  );

create policy studio_space_reviews_owner_delete on public.studio_space_reviews
  for delete to authenticated using (
    (select studio_private.project_staff(true)) and status = 'draft'
  );

create function public.studio_space_review_confirm(target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target_review public.studio_space_reviews%rowtype;
begin
  if studio_private.project_staff(true) is distinct from true or target is null then
    return null;
  end if;
  select * into target_review from public.studio_space_reviews r
  where r.id = target and r.status = 'draft'
  for update;
  if not found then return null; end if;
  if not exists (select 1 from public.studio_projects p where p.id = target_review.project_id) then
    return null;
  end if;
  if target_review.room_id is not null and not exists (
    select 1 from public.studio_project_rooms r
    where r.id = target_review.room_id and r.project_id = target_review.project_id and r.active
  ) then
    return null;
  end if;
  update public.studio_space_reviews r
    set status = 'superseded'
    where r.project_id = target_review.project_id
      and r.room_id is not distinct from target_review.room_id
      and r.status = 'confirmed';
  update public.studio_space_reviews r
    set status = 'confirmed', confirmed_by = (select auth.uid()), confirmed_at = now()
    where r.id = target and r.status = 'draft';
  if not found then return null; end if;
  return jsonb_build_object('id', target, 'status', 'confirmed');
end
$$;

create function public.studio_space_review_discard(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff(true) is distinct from true or target is null then
    return false;
  end if;
  delete from public.studio_space_reviews r where r.id = target and r.status = 'draft';
  return found;
end
$$;

revoke all on function public.studio_space_review_confirm(uuid) from public, anon, authenticated;
revoke all on function public.studio_space_review_discard(uuid) from public, anon, authenticated;
grant execute on function public.studio_space_review_confirm(uuid) to authenticated, service_role;
grant execute on function public.studio_space_review_discard(uuid) to authenticated, service_role;
