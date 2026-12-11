-- Customer follow-ups. The queue is owner-only. Customer emails and notes stay
-- in this table and are never returned by a public function.

create table public.studio_followups (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (char_length(btrim(customer_name)) between 1 and 120),
  customer_email text check (customer_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  reason text not null check (reason in ('reply', 'check_in', 'quiet')),
  detail text not null check (char_length(btrim(detail)) between 1 and 500),
  due_on date not null,
  status text not null default 'open' check (status in ('open', 'contacted', 'snoozed', 'closed')),
  last_contact_on date,
  snoozed_until date,
  closed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'open' and snoozed_until is null and closed_on is null)
    or (status = 'contacted' and last_contact_on is not null and snoozed_until is null and closed_on is null)
    or (status = 'snoozed' and snoozed_until is not null and closed_on is null)
    or (status = 'closed' and closed_on is not null and snoozed_until is null)
  )
);

create index studio_followups_due_idx on public.studio_followups (due_on)
  where status = 'open';
create index studio_followups_contacted_idx on public.studio_followups (last_contact_on desc)
  where status = 'contacted';

alter table public.studio_followups enable row level security;
revoke all on public.studio_followups from public, anon, authenticated;
grant select on public.studio_followups to authenticated;
grant all on public.studio_followups to service_role;

create policy studio_followups_owner on public.studio_followups for select to authenticated
using ((select studio_private.project_staff(true)));

create function public.studio_create_followup(
  f_name text, f_email text, f_reason text, f_detail text, f_due_on date
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if f_name is null or char_length(btrim(f_name)) not between 1 and 120 then return null; end if;
  if f_email is not null and (char_length(btrim(f_email)) > 254
    or btrim(f_email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then return null; end if;
  if coalesce(f_reason, '') not in ('reply', 'check_in', 'quiet') then return null; end if;
  if f_detail is null or char_length(btrim(f_detail)) not between 1 and 500 then return null; end if;
  if f_due_on is null then return null; end if;

  insert into public.studio_followups (customer_name, customer_email, reason, detail, due_on)
  values (btrim(f_name), nullif(btrim(f_email), ''), f_reason, btrim(f_detail), f_due_on)
  returning id into created;
  return created;
end;
$$;

create function public.studio_contact_followup(f uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  update public.studio_followups
  set status = 'contacted', last_contact_on = (now() at time zone 'Europe/London')::date,
      snoozed_until = null, closed_on = null, updated_at = now()
  where id = f and status in ('open', 'snoozed');
  return found;
end;
$$;

create function public.studio_snooze_followup(f uuid, f_days integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if f_days is null or f_days not between 1 and 90 then return false; end if;
  update public.studio_followups
  set status = 'snoozed', snoozed_until = (now() at time zone 'Europe/London')::date + f_days,
      closed_on = null, updated_at = now()
  where id = f and status in ('open', 'snoozed');
  return found;
end;
$$;

create function public.studio_close_followup(f uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  update public.studio_followups
  set status = 'closed', closed_on = (now() at time zone 'Europe/London')::date,
      snoozed_until = null, updated_at = now()
  where id = f and status in ('open', 'snoozed', 'contacted');
  return found;
end;
$$;

revoke all on function public.studio_create_followup(text, text, text, text, date),
  public.studio_contact_followup(uuid),
  public.studio_snooze_followup(uuid, integer),
  public.studio_close_followup(uuid)
  from public, anon, authenticated;
grant execute on function public.studio_create_followup(text, text, text, text, date),
  public.studio_contact_followup(uuid),
  public.studio_snooze_followup(uuid, integer),
  public.studio_close_followup(uuid)
  to authenticated;
