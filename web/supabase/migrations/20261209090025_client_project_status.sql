create table public.studio_client_links (
  project_id uuid primary key references public.studio_projects(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  next_step text not null check (char_length(next_step) between 1 and 300),
  expires_at timestamptz not null
);
alter table public.studio_client_links enable row level security;
revoke all on public.studio_client_links from public, anon, authenticated;
grant select on public.studio_client_links to service_role;
grant select, delete on public.studio_client_links to authenticated;
grant insert (project_id,token_hash,next_step,expires_at), update (project_id,token_hash,next_step,expires_at)
  on public.studio_client_links to authenticated;
create policy studio_client_links_owner on public.studio_client_links for all to authenticated
  using ((select studio_private.project_staff(true))) with check ((select studio_private.project_staff(true)));

create function public.studio_client_progress(link_hash text)
returns table(current_stage smallint, next_step text)
language sql stable security invoker set search_path = '' as $$
  select p.current_stage::smallint, l.next_step from public.studio_client_links l
  join public.studio_projects p on p.id=l.project_id where l.token_hash=link_hash and l.expires_at>now()
$$;
revoke all on function public.studio_client_progress(text) from public, anon, authenticated;
grant execute on function public.studio_client_progress(text) to service_role;
