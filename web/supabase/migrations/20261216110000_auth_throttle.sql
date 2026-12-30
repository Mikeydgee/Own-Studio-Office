-- Small sign-in throttling window. Buckets are keyed by a hash of the caller
-- address and action, so raw addresses are never stored here.

create table public.studio_auth_throttle (
  bucket text primary key check (char_length(bucket) between 8 and 128),
  attempts integer not null default 0 check (attempts >= 0),
  window_started_at timestamptz not null default now()
);

alter table public.studio_auth_throttle enable row level security;
revoke all on public.studio_auth_throttle from public, anon, authenticated;
grant all on public.studio_auth_throttle to service_role;

create function public.studio_auth_throttle_take(p_bucket text, p_limit int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 10), 1), 1000);
  v_window int := least(greatest(coalesce(p_window_seconds, 600), 1), 86400);
  v_attempts int;
begin
  if p_bucket is null or char_length(p_bucket) < 8 or char_length(p_bucket) > 128 then
    return true;
  end if;

  insert into public.studio_auth_throttle as t (bucket, attempts, window_started_at)
  values (p_bucket, 1, now())
  on conflict (bucket) do update set
    attempts = case
      when t.window_started_at <= now() - make_interval(secs => v_window) then 1
      else t.attempts + 1
    end,
    window_started_at = case
      when t.window_started_at <= now() - make_interval(secs => v_window) then now()
      else t.window_started_at
    end
  returning t.attempts into v_attempts;

  return v_attempts <= v_limit;
end;
$$;

revoke all on function public.studio_auth_throttle_take(text, int, int) from public;
grant execute on function public.studio_auth_throttle_take(text, int, int) to anon, authenticated;
