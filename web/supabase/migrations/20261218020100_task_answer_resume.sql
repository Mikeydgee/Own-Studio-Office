-- An owner can use the precise answer to restart an internal draft. The
-- answer, queued state and source pointer commit together; a replay is inert.
alter table public.studio_tasks
  add column resume_question_id uuid references public.studio_task_questions(id) on delete set null;

create function public.studio_answer_and_continue_task(task uuid, question uuid, answer text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_tasks%rowtype;
begin
  if studio_private.project_staff(true) is distinct from true then return false; end if;
  -- Lock in the same order as the original answer function.
  perform 1 from public.studio_task_questions q
  where q.id = $2 and q.task_id = $1 and q.status = 'waiting' for update;
  if not found then return false; end if;
  select * into target from public.studio_tasks t where t.id = $1 for update;
  -- Project proposals use a separate reviewed extraction path. Existing mail
  -- demands manual reconciliation rather than a new draft or silent resend.
  if not found or target.status <> 'review' or target.project_id is not null
     or exists (select 1 from public.studio_outbox o where o.task_id = $1) then
    return false;
  end if;
  if studio_private.answer_task_question($2, $3) is distinct from true then return false; end if;
  update public.studio_tasks
  set status = 'queued', resume_question_id = $2, attempts = 0,
      result = null, draft_sections = null, claim_token = null, claimed_at = null,
      not_before = null, defer_reason = null, closed_at = null, closed_by = null
  where id = $1;
  if not found then raise exception 'The answered task could not be queued'; end if;
  return true;
end;
$$;
revoke all on function public.studio_answer_and_continue_task(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.studio_answer_and_continue_task(uuid, uuid, text) to authenticated;
notify pgrst, 'reload schema';
