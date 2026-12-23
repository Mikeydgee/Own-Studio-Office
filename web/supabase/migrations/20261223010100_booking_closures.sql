-- Owner closure dates for the public booking diary. Bank holidays stay in the
-- application code; this table holds the dates the owner closes the studio.
-- The owner decided to close 24 December 2026 to 4 January 2027 inclusive.

create table if not exists public.studio_booking_closures (
  closed_on date primary key,
  note text check (note is null or char_length(note) <= 120),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.studio_booking_closures enable row level security;
revoke all on public.studio_booking_closures from public, anon, authenticated;
grant all on public.studio_booking_closures to service_role;

insert into public.studio_booking_closures (closed_on, note)
select day::date, 'Studio closed for the holiday period.'
from generate_series(date '2026-12-24', date '2027-01-04', interval '1 day') as day
on conflict (closed_on) do nothing;

create function public.studio_booking_closure_set(p_date date, p_note text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_date is null or p_date < date '2020-01-01' or p_date > date '2035-12-31' then return false; end if;
  if p_note is not null and char_length(btrim(p_note)) > 120 then return false; end if;
  insert into public.studio_booking_closures (closed_on, note, created_by)
  values (p_date, nullif(btrim(p_note), ''), (select auth.uid()))
  on conflict (closed_on) do update set note = excluded.note;
  return true;
end;
$$;

revoke all on function public.studio_booking_closure_set(date, text) from public, anon, authenticated;
grant execute on function public.studio_booking_closure_set(date, text) to authenticated;

create function public.studio_booking_closure_remove(p_date date)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_date is null then return false; end if;
  delete from public.studio_booking_closures where closed_on = p_date;
  return found;
end;
$$;

revoke all on function public.studio_booking_closure_remove(date) from public, anon, authenticated;
grant execute on function public.studio_booking_closure_remove(date) to authenticated;
