-- Client room photos and plan images for the space reading pass.
-- Files stay in the private studio-files bucket and are read through a signed-in route.
create table public.studio_space_inputs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  room_id uuid,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  kind text not null check (kind in ('room-photo', 'plan')),
  file_path text not null unique check (
    file_path ~ '^projects/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/space/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
  ),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 180),
  media_type text not null check (media_type in ('image/jpeg', 'image/png', 'image/webp')),
  bytes integer not null check (bytes between 1 and 12582912),
  status text not null default 'uploaded' check (status in ('uploaded', 'reading', 'ready', 'failed')),
  reading jsonb check (
    reading is null or (jsonb_typeof(reading) = 'object' and pg_column_size(reading) <= 64000)
  ),
  reading_model text check (reading_model is null or char_length(reading_model) <= 200),
  reading_error text check (reading_error is null or char_length(reading_error) <= 500),
  reading_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (project_id, room_id) references public.studio_project_rooms(project_id, id)
);

create index studio_space_inputs_project_recent
  on public.studio_space_inputs (project_id, created_at desc, id desc);
create index studio_space_inputs_room on public.studio_space_inputs (room_id);

alter table public.studio_space_inputs enable row level security;
revoke all on public.studio_space_inputs from public, anon, authenticated;
grant select, insert, delete on public.studio_space_inputs to authenticated;
grant update (status, reading, reading_model, reading_error, reading_at) on public.studio_space_inputs to authenticated;
grant all on public.studio_space_inputs to service_role;

create policy studio_space_inputs_staff_read on public.studio_space_inputs
  for select to authenticated using ((select studio_private.project_staff()));

create policy studio_space_inputs_owner_insert on public.studio_space_inputs
  for insert to authenticated with check (
    (select studio_private.project_staff(true)) and uploaded_by = (select auth.uid())
  );

create policy studio_space_inputs_owner_update on public.studio_space_inputs
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));

create policy studio_space_inputs_owner_delete on public.studio_space_inputs
  for delete to authenticated using ((select studio_private.project_staff(true)));
