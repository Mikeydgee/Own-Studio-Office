-- Follow-ups for chat task question cards and outcome notes:
-- 1. An outcome note is posted for every chat task that finishes with nothing
--    more for John, not only for continued tasks. The outcome row is keyed by
--    task and answered round; a fresh task has no round.
-- 2. An outcome note with confirmed facts and no project record offers the
--    next step: a link button to the pre-filled new-project form.
-- 3. A question card closes when its question is answered, and an open card is
--    replaced when a newer question card is created for the same task.
-- 4. Each task counts its answered rounds.
-- 5. A failed outcome note raises one in-app owner alert for the task.
-- 6. A missing item that holds several facts in one paragraph is split on
--    semicolons into separate short fields, with at most five fields.

-- 1. Outcome notes for every chat task -------------------------------------
alter table public.studio_chat_task_outcomes drop constraint studio_chat_task_outcomes_pkey;
alter table public.studio_chat_task_outcomes alter column question_id drop not null;
create unique index studio_chat_task_outcomes_round
  on public.studio_chat_task_outcomes (task_id, coalesce(question_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 2. The next-step card on an outcome note ----------------------------------
alter table public.studio_robin_chat_requests drop constraint studio_robin_chat_requests_kind;
alter table public.studio_robin_chat_requests drop constraint studio_robin_chat_requests_kind_check;
alter table public.studio_robin_chat_requests add constraint studio_robin_chat_requests_kind
  check (
    (kind = 'task' and agent is not null and question_id is null and client_id is null and project_id is null)
    or (kind = 'question' and agent is not null and question_id is not null and task_id is not null
      and lane is null and client_id is null and project_id is null)
    or (kind = 'intake' and agent is null and lane is null and task_id is null and question_id is null
      and detail is null)
    or (kind = 'next' and agent is null and lane is null and task_id is not null and question_id is null
      and client_id is null and project_id is null and detail is null and fields = '[]'::jsonb)
  );

-- 4. Answered rounds per task ------------------------------------------------
alter table public.studio_tasks add column answered_rounds integer not null default 0
  check (answered_rounds between 0 and 1000);
update public.studio_tasks t
  set answered_rounds = least(c.n, 1000)
  from (
    select task_id, count(*)::int as n from public.studio_task_questions
    where status = 'answered' group by task_id
  ) c
  where c.task_id = t.id;

-- 6. One short field for each fact -------------------------------------------
create or replace function studio_private.robin_missing_fields(p_missing jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  raw_label text;
  part text;
  label text;
  fields jsonb := '[]'::jsonb;
  labels text[] := array[]::text[];
  field_count integer := 0;
begin
  if p_missing is null or jsonb_typeof(p_missing) <> 'array' then return fields; end if;
  for item in select value from jsonb_array_elements(p_missing) loop
    exit when field_count >= 5;
    if jsonb_typeof(item) <> 'string' then continue; end if;
    raw_label := btrim(regexp_replace(regexp_replace(item #>> '{}', '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
    if raw_label = '' then continue; end if;
    -- One missing item can hold several facts in one paragraph. Split it on
    -- semicolons so each fact gets its own short field.
    for part in select btrim(t.piece) from regexp_split_to_table(raw_label, ';') as t(piece) loop
      exit when field_count >= 5;
      if part = '' then continue; end if;
      -- Keep the fact itself as the field label: drop the reason that follows
      -- it, such as "— holds project setup" or "(holds up record creation)".
      label := regexp_replace(part, '\s+(?:—|–|-)\s+(?:holds?|blocks?)\M.*$', '', 'i');
      label := regexp_replace(label, '\s*\([^()]*\)\s*\.?$', '', '');
      label := btrim(regexp_replace(label, '[.;:,]+$', ''));
      if label = '' then label := left(part, 120); end if;
      label := btrim(left(label, 120));
      if label = '' or label = any(labels) then continue; end if;
      field_count := field_count + 1;
      labels := array_append(labels, label);
      fields := fields || jsonb_build_array(jsonb_build_object(
        'key', 'fact_' || field_count, 'label', label, 'required', true, 'multiline', false
      ));
    end loop;
  end loop;
  return fields;
end;
$$;
revoke all on function studio_private.robin_missing_fields(jsonb) from public, anon, authenticated, service_role;

-- 3 and 4. Answering a question closes its card and counts the round ---------
create function studio_private.close_answered_question_card()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'answered' and old.status = 'waiting' then
    update public.studio_robin_chat_requests
      set state = 'done', resolution = 'Question answered.', updated_at = now()
      where question_id = new.id and kind = 'question' and state in ('open', 'later');
    update public.studio_tasks
      set answered_rounds = least(answered_rounds + 1, 1000)
      where id = new.task_id;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.close_answered_question_card() from public, anon, authenticated, service_role;
create trigger studio_task_question_answer_closes_card after update of status on public.studio_task_questions
  for each row execute function studio_private.close_answered_question_card();

-- A newer question card replaces any open or put-aside card for the same task.
create function studio_private.close_replaced_question_card()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'question' and new.state in ('open', 'later') and new.task_id is not null then
    update public.studio_robin_chat_requests
      set state = 'done', resolution = 'Replaced by a newer question.', updated_at = now()
      where task_id = new.task_id and kind = 'question' and reply_id <> new.reply_id
        and state in ('open', 'later');
  end if;
  return new;
end;
$$;
revoke all on function studio_private.close_replaced_question_card() from public, anon, authenticated, service_role;
create trigger studio_robin_chat_request_replaces_card after insert on public.studio_robin_chat_requests
  for each row execute function studio_private.close_replaced_question_card();

-- 1 and 2. Stage the outcome note for any finished chat task -----------------
create or replace function studio_private.stage_chat_task_outcome(p_task uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source public.studio_tasks%rowtype;
  clean_body text;
  round_question uuid;
  message_id uuid;
  owner uuid;
  reply_text text;
begin
  if p_task is null then return null; end if;
  select * into source from public.studio_tasks where id = p_task;
  if not found or source.source_ref is null or source.source_ref not like 'chat:%'
     or source.status <> 'review' or source.project_id is not null then
    return null;
  end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = source.id) then return null; end if;
  if exists (select 1 from public.studio_task_questions q where q.task_id = source.id and q.status = 'waiting') then
    return null;
  end if;
  -- Needs nothing more from John: no missing fact, no assumption, no held
  -- draft, and no customer draft left for approval.
  if jsonb_typeof(source.draft_sections -> 'missing') = 'array'
     and jsonb_array_length(source.draft_sections -> 'missing') > 0 then
    return null;
  end if;
  if jsonb_typeof(source.draft_sections -> 'assumptions') = 'array'
     and jsonb_array_length(source.draft_sections -> 'assumptions') > 0 then
    return null;
  end if;
  if coalesce((source.draft_sections ->> 'heldForVerification')::boolean, false) then return null; end if;
  if source.agent <> 'michael' and coalesce(btrim(source.draft_sections ->> 'draft'), '') <> '' then
    return null;
  end if;

  -- The answered question names a continued round; it must belong to this task.
  if source.resume_question_id is not null then
    select q.id into round_question from public.studio_task_questions q
      where q.id = source.resume_question_id and q.task_id = source.id and q.status = 'answered';
    if round_question is null then return null; end if;
  else
    -- A fresh chat task already delivered its own note to the chat; that note is the outcome.
    if exists (select 1 from public.studio_chat_messages m where m.task_id = source.id) then return null; end if;
  end if;
  if exists (select 1 from public.studio_chat_task_outcomes oc
    where oc.task_id = source.id and oc.question_id is not distinct from round_question) then
    return null;
  end if;

  clean_body := studio_private.clean_chat_note(p_body);
  if clean_body = '' then
    clean_body := btrim(concat_ws(E'\n\n',
      nullif(studio_private.clean_chat_note(source.draft_sections ->> 'summary'), ''),
      nullif(studio_private.clean_chat_note(source.draft_sections ->> 'nextAction'), '')
    ));
  end if;
  if clean_body = '' then return null; end if;

  insert into public.studio_chat_messages (author, body, state, attachments, needs_input)
  values ('michael', left(clean_body, 4000), 'sent', '[]'::jsonb, false)
  returning id into message_id;

  insert into public.studio_chat_task_outcomes (task_id, question_id, message_id)
  values (source.id, round_question, message_id)
  on conflict do nothing;
  if not found then
    delete from public.studio_chat_messages m where m.id = message_id;
    return null;
  end if;

  -- A task with confirmed facts and no project record offers the next step.
  reply_text := substr(source.source_ref, 6);
  if reply_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select r.owner_id into owner from public.studio_robin_chat_requests r where r.reply_id = reply_text::uuid;
    if owner is null then
      select m.owner_user_id into owner from public.studio_chat_messages m where m.id = reply_text::uuid;
    end if;
  end if;
  if owner is null then owner := source.created_by; end if;
  if owner is not null
     and exists (select 1 from public.studio_members m where m.user_id = owner and m.role = 'owner' and m.enabled)
     and jsonb_typeof(source.confirmed_facts) = 'array' and jsonb_array_length(source.confirmed_facts) > 0 then
    insert into public.studio_robin_chat_requests
      (reply_id, owner_id, kind, agent, title, detail, lane, fields, state, resolution,
       task_id, question_id, client_id, project_id)
    values
      (message_id, owner, 'next', null, left(btrim(source.title), 160), null, null, '[]'::jsonb, 'done', null,
       source.id, null, null, null)
    on conflict (reply_id) do nothing;
  end if;
  return message_id;
end;
$$;
revoke all on function studio_private.stage_chat_task_outcome(uuid, text) from public, anon, authenticated;
grant execute on function studio_private.stage_chat_task_outcome(uuid, text) to service_role;

-- 5. One in-app owner alert when an outcome note cannot be stored -------------
alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief', 'security_alert', 'outcome_failed'));

create or replace function studio_private.route_alert_to_desk()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed') then
    new.status := 'in_app';
    new.claim_token := null;
    new.claimed_at := null;
    new.recipient := null;
  end if;
  return new;
end;
$$;

create or replace function public.studio_claim_notification(destination text, only_kind text default null)
returns setof public.studio_notifications language plpgsql security invoker set search_path = '' as $$
begin
  if destination is null or char_length(destination) > 254
    or destination !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return; end if;

  update public.studio_notifications set status = 'expired', claim_token = null
  where (only_kind is null or kind = only_kind)
    and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed')
    and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (only_kind is null or kind = only_kind)
      and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed')
      and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
      and created_at >= now() - interval '20 hours' and attempts < 5
      and (recipient is null or recipient = destination)
    order by created_at, id limit 1 for update skip locked
  )
  update public.studio_notifications n set status='sending', recipient=destination, attempts=n.attempts+1,
    claimed_at=now(), claim_token=gen_random_uuid() from next_notice where n.id=next_notice.id returning n.*;
end;
$$;

create or replace function public.studio_owner_alerts()
returns table (id uuid, kind text, payload jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    ) then return; end if;

  return query
    select n.id, n.kind, n.payload, n.created_at
    from public.studio_notifications n
    where n.cleared_at is null
      and n.created_at >= now() - interval '30 days'
      and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed')
    order by n.created_at desc, n.id desc
    limit 20;
end;
$$;

create or replace function public.studio_clear_owner_alert(alert_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    ) then return false; end if;

  update public.studio_notifications n
  set cleared_at = now(), cleared_by = (select auth.uid())
  where n.id = alert_id and n.cleared_at is null
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed');
  return found;
end;
$$;

create or replace function public.studio_clear_owner_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  cleared integer;
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    ) then return 0; end if;

  update public.studio_notifications n
  set cleared_at = now(), cleared_by = (select auth.uid())
  where n.cleared_at is null
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed');
  get diagnostics cleared = row_count;
  return cleared;
end;
$$;

revoke all on function studio_private.route_alert_to_desk(),
  public.studio_claim_notification(text, text), public.studio_owner_alerts(),
  public.studio_clear_owner_alert(uuid), public.studio_clear_owner_alerts()
  from public, anon, authenticated;
grant execute on function public.studio_claim_notification(text, text) to service_role;
grant execute on function public.studio_owner_alerts(),
  public.studio_clear_owner_alert(uuid), public.studio_clear_owner_alerts()
  to authenticated;

notify pgrst, 'reload schema';
