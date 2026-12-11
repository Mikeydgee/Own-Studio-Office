-- Customer questions and public answers. Questions stay owner-only until the
-- owner publishes an edited question and answer. The public function returns
-- only the text needed for the help page.

create table public.studio_questions (
  id uuid primary key default gen_random_uuid(),
  question text not null check (char_length(btrim(question)) between 1 and 1000),
  public_question text check (char_length(btrim(public_question)) between 1 and 1000),
  asker_name text check (char_length(btrim(asker_name)) between 1 and 120),
  asker_email text check (asker_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  source text not null default 'other' check (source in ('email', 'website', 'phone', 'in_person', 'other')),
  category text not null default 'general' check (category in ('services', 'pricing', 'process', 'timing', 'policies', 'aftercare', 'general')),
  status text not null default 'waiting' check (status in ('waiting', 'answered', 'skipped')),
  answer text check (char_length(btrim(answer)) between 1 and 4000),
  answered_by uuid references auth.users(id) on delete set null,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (public_question is null or public_question !~ '[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+'),
  check (
    (status = 'waiting' and answer is null and public_question is null and answered_at is null)
    or (status = 'answered' and answer is not null and public_question is not null and answered_at is not null)
    or (status = 'skipped' and answer is null and public_question is null and answered_at is null)
  )
);

create index studio_questions_waiting_idx on public.studio_questions (created_at)
  where status = 'waiting';
create index studio_questions_public_idx on public.studio_questions (answered_at desc)
  where status = 'answered';

alter table public.studio_questions enable row level security;
revoke all on public.studio_questions from public, anon, authenticated;
grant select on public.studio_questions to authenticated;
grant all on public.studio_questions to service_role;

create policy studio_questions_owner on public.studio_questions for select to authenticated
using ((select studio_private.project_staff(true)));

create function public.studio_create_question(
  q_text text, q_name text, q_email text, q_source text, q_category text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if q_text is null or char_length(btrim(q_text)) not between 1 and 1000 then return null; end if;
  if q_name is not null and char_length(btrim(q_name)) not between 1 and 120 then return null; end if;
  if q_email is not null and (char_length(btrim(q_email)) > 254
    or btrim(q_email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then return null; end if;
  if coalesce(q_source, 'other') not in ('email', 'website', 'phone', 'in_person', 'other') then return null; end if;
  if coalesce(q_category, 'general') not in ('services', 'pricing', 'process', 'timing', 'policies', 'aftercare', 'general') then return null; end if;

  insert into public.studio_questions (question, asker_name, asker_email, source, category)
  values (btrim(q_text), nullif(btrim(q_name), ''), nullif(btrim(q_email), ''),
    coalesce(q_source, 'other'), coalesce(q_category, 'general'))
  returning id into created;
  return created;
end;
$$;

create function public.studio_answer_question(q uuid, q_answer text, q_public_question text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if q_answer is null or char_length(btrim(q_answer)) not between 1 and 4000 then return false; end if;
  if q_public_question is null or char_length(btrim(q_public_question)) not between 1 and 1000 then return false; end if;
  if btrim(q_public_question) ~ '[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+' then return false; end if;

  update public.studio_questions
  set status = 'answered', answer = btrim(q_answer), public_question = btrim(q_public_question),
      answered_by = (select auth.uid()), answered_at = now(), updated_at = now()
  where id = q and status = 'waiting';
  return found;
end;
$$;

create function public.studio_skip_question(q uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  update public.studio_questions
  set status = 'skipped', updated_at = now()
  where id = q and status = 'waiting';
  return found;
end;
$$;

-- Public help page. Only answered rows and only public columns are returned.
create function public.studio_public_questions(term text, category_filter text)
returns table (id uuid, question text, answer text, category text, answered_on date)
language sql stable security definer set search_path = '' as $$
  select q.id,
    coalesce(q.public_question, q.question) as question,
    q.answer,
    q.category,
    (q.answered_at at time zone 'Europe/London')::date as answered_on
  from public.studio_questions q
  where q.status = 'answered'
    and q.answer is not null
    and char_length(coalesce(term, '')) <= 80
    and (
      coalesce(btrim(category_filter), '') = ''
      or (category_filter in ('services', 'pricing', 'process', 'timing', 'policies', 'aftercare', 'general')
        and q.category = category_filter)
    )
    and (
      coalesce(btrim(term), '') = ''
      or coalesce(q.public_question, q.question) ilike '%' || btrim(term) || '%'
      or q.answer ilike '%' || btrim(term) || '%'
    )
  order by q.answered_at desc
  limit 100;
$$;

revoke all on function public.studio_create_question(text, text, text, text, text),
  public.studio_answer_question(uuid, text, text),
  public.studio_skip_question(uuid),
  public.studio_public_questions(text, text)
  from public, anon, authenticated;
grant execute on function public.studio_create_question(text, text, text, text, text),
  public.studio_answer_question(uuid, text, text),
  public.studio_skip_question(uuid)
  to authenticated;
grant execute on function public.studio_public_questions(text, text) to anon, authenticated, service_role;
