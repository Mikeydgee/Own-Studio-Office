create function public.studio_export()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when studio_private.project_staff(true) then jsonb_build_object(
    'tasks', coalesce((select jsonb_agg(to_jsonb(t)-array['claim_token','claimed_at'] order by t.created_at) from public.studio_tasks t), '[]'::jsonb),
    'approvals', coalesce((select jsonb_agg(to_jsonb(o)-array['claim_token','claimed_at'] order by o.approved_at) from public.studio_outbox o), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(to_jsonb(e) order by e.at) from public.studio_events e), '[]'::jsonb)
  ) end
$$;

create function studio_private.delete_finished_task(task uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff(true) is distinct from true then return false; end if;
  perform 1 from public.studio_tasks where id=task and status='done' for update;
  if not found then return false; end if;
  if exists (select 1 from public.studio_outbox where task_id=task and status in ('sending','queued')) then return false; end if;
  delete from public.studio_outbox where task_id=task;
  delete from public.studio_tasks where id=task;
  insert into public.studio_events(task_id,actor,action) values (task,auth.uid(),'Task deleted');
  return true;
end;
$$;

create function public.studio_delete_finished_task(task uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.delete_finished_task(task)
$$;
revoke all on function public.studio_export(), studio_private.delete_finished_task(uuid), public.studio_delete_finished_task(uuid)
  from public, anon, authenticated;
grant execute on function public.studio_export(), studio_private.delete_finished_task(uuid), public.studio_delete_finished_task(uuid) to authenticated;
