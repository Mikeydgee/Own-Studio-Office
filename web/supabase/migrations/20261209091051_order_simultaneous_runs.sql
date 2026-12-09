create or replace function public.studio_start_run()
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  new_id uuid;
  next_start timestamptz;
begin
  perform pg_advisory_xact_lock(1050630739);
  update public.studio_runs
    set status='failed', last_error=array['timeout'], finished_at=now()
    where status='running' and started_at < now()-interval '2 minutes';
  if found then perform studio_private.note_worker_failure(); end if;
  -- Reserve a distinct timestamp under the same lock even on a coarse clock.
  select greatest(clock_timestamp(), max(started_at) + interval '1 millisecond') into next_start
    from public.studio_runs;
  insert into public.studio_runs(started_at) values (next_start) returning id into new_id;
  return new_id;
end;
$$;
