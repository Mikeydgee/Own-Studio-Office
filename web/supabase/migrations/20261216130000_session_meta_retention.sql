-- Session metadata keeps the browser, IP and coarse location. Remove rows that
-- are older than the retention window once their Auth session no longer exists.
-- Live session metadata is never deleted.

create function public.studio_prune_auth_session_meta(p_days int default 90)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days int := least(greatest(coalesce(p_days, 90), 1), 3650);
  v_count integer;
begin
  delete from public.studio_auth_session_meta d
  where d.last_seen_at < now() - make_interval(days => v_days)
    and not exists (select 1 from auth.sessions s where s.id = d.session_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.studio_prune_auth_session_meta(int) from public, anon, authenticated;
grant execute on function public.studio_prune_auth_session_meta(int) to service_role;
