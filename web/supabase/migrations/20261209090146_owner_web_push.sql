create table public.studio_push (
  endpoint text primary key check (char_length(endpoint) <= 2000),
  member_id uuid not null default auth.uid() references public.studio_members(user_id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$')
);
alter table public.studio_push enable row level security;
revoke all on public.studio_push from public, anon, authenticated;
grant select, delete on public.studio_push to authenticated;
grant insert (endpoint,p256dh,auth), update (endpoint,p256dh,auth) on public.studio_push to authenticated;
grant all on public.studio_push to service_role;
create policy studio_push_owner on public.studio_push for all to authenticated
  using ((select studio_private.project_staff(true)) and member_id=(select auth.uid()))
  with check ((select studio_private.project_staff(true)) and member_id=(select auth.uid()));

create table public.studio_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  notice_id uuid not null references public.studio_notifications(id) on delete cascade,
  endpoint text not null references public.studio_push(endpoint) on delete cascade,
  created_at timestamptz not null default now(),
  attempts int not null default 0,
  claimed_at timestamptz,
  claim_token uuid,
  unique(notice_id,endpoint)
);
alter table public.studio_push_deliveries enable row level security;
revoke all on public.studio_push_deliveries from public, anon, authenticated;
grant all on public.studio_push_deliveries to service_role;

create function studio_private.schedule_owner_push() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.studio_push_deliveries (notice_id,endpoint)
    select new.id,p.endpoint from public.studio_push p join public.studio_members m on m.user_id=p.member_id
    where m.enabled and m.role='owner' on conflict do nothing;
  return new;
end;
$$;
revoke all on function studio_private.schedule_owner_push() from public,anon,authenticated;
create trigger studio_owner_push after insert on public.studio_notifications
  for each row execute function studio_private.schedule_owner_push();

create function public.studio_claim_push()
returns table(id uuid, endpoint text, p256dh text, auth text, kind text, payload jsonb, notice_id uuid, claim_token uuid)
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.studio_push_deliveries d where d.created_at < now()-interval '20 hours' or
    (d.attempts >= 3 and d.claimed_at < now()-interval '4 minutes');
  return query with pending as (
    select d.id from public.studio_push_deliveries d
    join public.studio_push p on p.endpoint=d.endpoint join public.studio_members m on m.user_id=p.member_id
    where m.enabled and m.role='owner' and d.attempts<3 and
      (d.claimed_at is null or d.claimed_at < now()-interval '4 minutes')
    order by d.created_at for update of d skip locked limit 1
  ), claimed as (
    update public.studio_push_deliveries d set attempts=d.attempts+1, claimed_at=now(), claim_token=gen_random_uuid()
    from pending where d.id=pending.id returning d.*
  ) select c.id,c.endpoint,p.p256dh,p.auth,n.kind,n.payload,n.id,c.claim_token from claimed c
    join public.studio_push p on p.endpoint=c.endpoint join public.studio_notifications n on n.id=c.notice_id;
end;
$$;
revoke all on function public.studio_claim_push() from public,anon,authenticated;
grant execute on function public.studio_claim_push() to service_role;
