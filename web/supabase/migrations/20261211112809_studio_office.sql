-- One current task per role. This read uses the caller's existing task and event policies.
create function public.studio_office_work()
returns table (agent text, open_tasks integer, task jsonb, typical_draft_seconds double precision)
language sql stable security invoker set search_path = '' as $$
  with ranked as (
    select t.id, t.agent, t.title, t.lane, t.status, t.due_at, t.claimed_at,
      count(*) over (partition by t.agent)::integer as open_tasks,
      row_number() over (partition by t.agent order by
        case t.status
          when 'running' then case when t.claimed_at > now() - interval '4 minutes' then 0 else 1 end
          when 'review' then 2 when 'failed' then 3 else 4
        end, t.due_at nulls last, t.created_at, t.id) as priority
    from public.studio_tasks t
    where t.status <> 'done'
  )
  select r.agent, r.open_tasks, jsonb_build_object(
    'id', r.id, 'title', r.title, 'lane', r.lane, 'status', r.status,
    'due_at', r.due_at, 'claimed_at', case when r.status = 'running' then r.claimed_at end
  ), history.typical_draft_seconds
  from ranked r
  left join lateral (
    select percentile_cont(0.5) within group (order by recent.seconds) as typical_draft_seconds
    from (
      select extract(epoch from ready.at - t.claimed_at)::double precision as seconds
      from public.studio_tasks t
      join lateral (
        select e.at from public.studio_events e
        where e.task_id = t.id and e.action = 'Review ready' and e.actor is null
          and e.at > t.claimed_at and e.at < t.claimed_at + interval '4 minutes'
        order by e.at limit 1
      ) ready on true
      where r.status = 'running' and r.claimed_at > now() - interval '4 minutes'
        and t.agent = r.agent and t.status in ('review', 'done') and t.result is not null
        and t.claimed_at >= now() - interval '30 days'
      order by t.claimed_at desc, t.id limit 12
    ) recent
    having count(*) >= 3
  ) history on true
  where r.priority = 1;
$$;

revoke all on function public.studio_office_work() from public, anon, authenticated, service_role;
grant execute on function public.studio_office_work() to authenticated;
