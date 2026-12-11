-- Business loop: customer replies, lead capture, campaign results, a social
-- plan, quotes, review asks and the weekly owner brief. Apply after
-- 20261211230000_followup_automation.sql.

-- 1. The approved-email queue can now carry a question reply or a follow-up
-- message as well as a task email. Exactly one source is allowed.
alter table public.studio_outbox alter column task_id drop not null;
alter table public.studio_outbox
  add column question_id uuid references public.studio_questions(id) on delete cascade,
  add column followup_id uuid references public.studio_followups(id) on delete cascade;
alter table public.studio_outbox add constraint studio_outbox_one_subject check (
  (task_id is not null)::integer + (question_id is not null)::integer + (followup_id is not null)::integer = 1
);
create unique index studio_outbox_question_once on public.studio_outbox (question_id)
  where question_id is not null;
create unique index studio_outbox_followup_once on public.studio_outbox (followup_id)
  where followup_id is not null;

-- Task history keeps task mail only. A question or follow-up message has no
-- task timeline and must not create an event with a null task.
drop trigger studio_mail_history on public.studio_outbox;
create trigger studio_mail_history after insert or update on public.studio_outbox
  for each row when (new.task_id is not null) execute function studio_private.record_studio_event();

-- 2. Questions keep the email state beside the answer, so John can see whether
-- the customer was actually replied to.
alter table public.studio_questions
  add column reply_status text not null default 'not_sent'
    check (reply_status in ('not_sent', 'queued', 'sent', 'attention', 'no_email')),
  add column reply_sent_at timestamptz;

create function public.studio_answer_question_reply(
  q uuid, q_answer text, q_public_question text, q_subject text, q_send boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare
  email text;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if q_answer is null or char_length(btrim(q_answer)) not between 1 and 4000 then return null; end if;
  if q_public_question is null or char_length(btrim(q_public_question)) not between 1 and 1000 then return null; end if;
  if btrim(q_public_question) ~ '[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+' then return null; end if;
  if coalesce(q_send, false) and (q_subject is null or char_length(btrim(q_subject)) not between 1 and 160
    or btrim(q_subject) ~ '[[:cntrl:]]') then return null; end if;

  select asker_email into email from public.studio_questions
  where id = q and status = 'waiting' for update;
  if not found then return null; end if;

  update public.studio_questions
  set status = 'answered', answer = btrim(q_answer), public_question = btrim(q_public_question),
      answered_by = (select auth.uid()), answered_at = now(),
      reply_status = case when coalesce(q_send, false) and email is not null then 'queued'
        when coalesce(q_send, false) then 'no_email' else 'not_sent' end,
      updated_at = now()
  where id = q;

  if coalesce(q_send, false) and email is not null then
    insert into public.studio_outbox (question_id, recipient, subject, body, approved_by)
    values (q, lower(email), btrim(q_subject), btrim(q_answer), (select auth.uid()));
  end if;

  return case when coalesce(q_send, false) and email is not null then 'queued'
    when coalesce(q_send, false) then 'no_email' else 'published' end;
end;
$$;

-- 3. Follow-ups gain a review ask, and a message state that follows the
-- approved-email queue.
alter table public.studio_followups drop constraint if exists studio_followups_reason_check;
alter table public.studio_followups add constraint studio_followups_reason_check
  check (reason in ('reply', 'check_in', 'quiet', 'referral'));
alter table public.studio_followups
  add column message_status text not null default 'none'
    check (message_status in ('none', 'queued', 'sent', 'attention')),
  add column message_sent_at timestamptz;

create or replace function public.studio_create_followup(
  f_name text, f_email text, f_reason text, f_detail text, f_due_on date
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if f_name is null or char_length(btrim(f_name)) not between 1 and 120 then return null; end if;
  if f_email is not null and (char_length(btrim(f_email)) > 254
    or btrim(f_email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then return null; end if;
  if coalesce(f_reason, '') not in ('reply', 'check_in', 'quiet', 'referral') then return null; end if;
  if f_detail is null or char_length(btrim(f_detail)) not between 1 and 500 then return null; end if;
  if f_due_on is null then return null; end if;

  insert into public.studio_followups (customer_name, customer_email, reason, detail, due_on)
  values (btrim(f_name), nullif(btrim(f_email), ''), f_reason, btrim(f_detail), f_due_on)
  returning id into created;
  return created;
end;
$$;

create function public.studio_queue_followup_message(
  f uuid, f_recipient text, f_subject text, f_body text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if f_recipient is null or char_length(btrim(f_recipient)) not between 3 and 254
    or btrim(f_recipient) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return false; end if;
  if f_subject is null or char_length(btrim(f_subject)) not between 1 and 160
    or btrim(f_subject) ~ '[[:cntrl:]]' then return false; end if;
  if f_body is null or char_length(btrim(f_body)) not between 1 and 10000 then return false; end if;

  perform 1 from public.studio_followups x
  where x.id = f and x.status in ('open', 'snoozed', 'contacted') for update;
  if not found then return false; end if;

  insert into public.studio_outbox (followup_id, recipient, subject, body, approved_by)
  values (f, lower(btrim(f_recipient)), btrim(f_subject), btrim(f_body), (select auth.uid()));

  update public.studio_followups
  set status = 'contacted', last_contact_on = (now() at time zone 'Europe/London')::date,
      snoozed_until = null, closed_on = null, message_status = 'queued', updated_at = now()
  where id = f;
  return true;
exception when unique_violation then
  return false;
end;
$$;

-- One database trigger moves both customer records when the worker sends the
-- message or marks it for attention.
create function studio_private.sync_outreach_state()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.question_id is not null and new.status in ('sent', 'attention') then
    update public.studio_questions
    set reply_status = case new.status when 'sent' then 'sent' else 'attention' end,
        reply_sent_at = case when new.status = 'sent' then coalesce(new.sent_at, now()) else reply_sent_at end,
        updated_at = now()
    where id = new.question_id;
  elsif new.followup_id is not null and new.status in ('sent', 'attention') then
    update public.studio_followups
    set message_status = case new.status when 'sent' then 'sent' else 'attention' end,
        message_sent_at = case when new.status = 'sent' then coalesce(new.sent_at, now()) else message_sent_at end,
        updated_at = now()
    where id = new.followup_id;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.sync_outreach_state() from public, anon, authenticated;
create trigger studio_outbox_outreach after update of status on public.studio_outbox
  for each row execute function studio_private.sync_outreach_state();

-- 4. An enquiry can become a lead without John typing it again. The source id
-- is unique, so repeated syncs and repeated page loads are safe.
alter table public.studio_opportunities
  add column campaign_id uuid references public.studio_campaigns(id) on delete set null,
  add column source_enquiry_id uuid unique;
create index studio_opportunities_campaign_idx on public.studio_opportunities (campaign_id)
  where campaign_id is not null;

create table public.studio_enquiry_lead_skips (
  enquiry_id uuid primary key,
  skipped_by uuid default auth.uid() references auth.users(id) on delete set null,
  skipped_at timestamptz not null default now()
);
alter table public.studio_enquiry_lead_skips enable row level security;
revoke all on public.studio_enquiry_lead_skips from public, anon, authenticated;
grant select on public.studio_enquiry_lead_skips to authenticated;
grant all on public.studio_enquiry_lead_skips to service_role;
create policy studio_enquiry_lead_skips_owner on public.studio_enquiry_lead_skips
  for select to authenticated using ((select studio_private.project_staff(true)));

create function public.studio_set_lead_campaign(op uuid, camp uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if camp is not null and not exists (select 1 from public.studio_campaigns c where c.id = camp) then
    return false;
  end if;
  update public.studio_opportunities
  set campaign_id = camp, updated_at = now()
  where id = op;
  return found;
end;
$$;

create function public.studio_skip_enquiry_lead(e uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if e is null then return false; end if;
  insert into public.studio_enquiry_lead_skips (enquiry_id, skipped_by)
  values (e, (select auth.uid())) on conflict (enquiry_id) do nothing;
  delete from public.studio_opportunities
  where source_enquiry_id = e and stage = 'new' and value_pence is null;
  return true;
end;
$$;

-- 5. A quote is recorded on the enquiry pipeline, so the five-day nudge can
-- name the amount and the outcome stays with the lead.
alter table public.studio_enquiries
  add column quote_pence integer check (quote_pence between 0 and 100000000),
  add column quote_sent_on date check (isfinite(quote_sent_on));

create function public.studio_record_enquiry_quote(e uuid, e_pence integer, e_sent date)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if e is null or e_pence is null or e_pence not between 0 and 100000000
    or e_sent is null or not isfinite(e_sent) then return false; end if;

  insert into public.studio_enquiries (enquiry_id, status, quote_pence, quote_sent_on)
  values (e, 'quoted', e_pence, e_sent)
  on conflict (enquiry_id) do update
  set status = 'quoted', quote_pence = e_pence, quote_sent_on = e_sent
  where public.studio_enquiries.status not in ('won', 'lost');
  return found;
end;
$$;

-- 6. A simple social plan. John records the idea and the result. The Desk does
-- not post, scrape or invent reach.
create table public.studio_social_posts (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('website', 'instagram', 'pinterest', 'facebook', 'linkedin',
    'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other')),
  idea text not null check (char_length(btrim(idea)) between 1 and 500),
  planned_on date not null check (isfinite(planned_on)),
  status text not null default 'planned' check (status in ('idea', 'planned', 'posted', 'skipped')),
  campaign_id uuid references public.studio_campaigns(id) on delete set null,
  result_note text check (char_length(btrim(result_note)) between 1 and 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index studio_social_posts_plan_idx on public.studio_social_posts (planned_on, status);
alter table public.studio_social_posts enable row level security;
revoke all on public.studio_social_posts from public, anon, authenticated;
grant select on public.studio_social_posts to authenticated;
grant all on public.studio_social_posts to service_role;
create policy studio_social_posts_owner on public.studio_social_posts
  for select to authenticated using ((select studio_private.project_staff(true)));

create function public.studio_create_social_post(
  s_channel text, s_idea text, s_planned date, s_campaign uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if s_channel is null or s_channel not in ('website', 'instagram', 'pinterest', 'facebook', 'linkedin',
    'tiktok', 'google', 'referral', 'repeat_client', 'email', 'event', 'other') then return null; end if;
  if s_idea is null or char_length(btrim(s_idea)) not between 1 and 500 then return null; end if;
  if s_planned is null or not isfinite(s_planned) then return null; end if;
  if s_campaign is not null and not exists (select 1 from public.studio_campaigns c where c.id = s_campaign) then
    return null;
  end if;

  insert into public.studio_social_posts (channel, idea, planned_on, campaign_id, created_by)
  values (s_channel, btrim(s_idea), s_planned, s_campaign, (select auth.uid()))
  returning id into created;
  return created;
end;
$$;

create function public.studio_update_social_post(p uuid, s_status text, s_result text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if s_status is null or s_status not in ('idea', 'planned', 'posted', 'skipped') then return false; end if;
  if s_result is not null and char_length(btrim(s_result)) not between 1 and 500 then return false; end if;
  update public.studio_social_posts
  set status = s_status, result_note = nullif(btrim(s_result), ''), updated_at = now()
  where id = p;
  return found;
end;
$$;

-- 7. One saved focus for each monthly missed-work review.
create table public.studio_growth_reviews (
  month date primary key check (date_trunc('month', month)::date = month),
  focus text not null check (char_length(btrim(focus)) between 1 and 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.studio_growth_reviews enable row level security;
revoke all on public.studio_growth_reviews from public, anon, authenticated;
grant select on public.studio_growth_reviews to authenticated;
grant all on public.studio_growth_reviews to service_role;
create policy studio_growth_reviews_owner on public.studio_growth_reviews
  for select to authenticated using ((select studio_private.project_staff(true)));

create function public.studio_save_growth_review(review_month date, review_focus text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if review_month is null or date_trunc('month', review_month)::date <> review_month then return false; end if;
  if review_focus is null or char_length(btrim(review_focus)) not between 1 and 500 then return false; end if;

  insert into public.studio_growth_reviews (month, focus, created_by)
  values (review_month, btrim(review_focus), (select auth.uid()))
  on conflict (month) do update
  set focus = excluded.focus, updated_at = now();
  return true;
end;
$$;

-- 8. Two new owner notices: a fresh enquiry and the weekly brief.
alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief'));

revoke all on function public.studio_answer_question_reply(uuid, text, text, text, boolean),
  public.studio_queue_followup_message(uuid, text, text, text),
  public.studio_set_lead_campaign(uuid, uuid),
  public.studio_skip_enquiry_lead(uuid),
  public.studio_record_enquiry_quote(uuid, integer, date),
  public.studio_create_social_post(text, text, date, uuid),
  public.studio_update_social_post(uuid, text, text),
  public.studio_save_growth_review(date, text)
  from public, anon, authenticated;

grant execute on function public.studio_answer_question_reply(uuid, text, text, text, boolean),
  public.studio_queue_followup_message(uuid, text, text, text),
  public.studio_set_lead_campaign(uuid, uuid),
  public.studio_skip_enquiry_lead(uuid),
  public.studio_record_enquiry_quote(uuid, integer, date),
  public.studio_create_social_post(text, text, date, uuid),
  public.studio_update_social_post(uuid, text, text),
  public.studio_save_growth_review(date, text)
  to authenticated;

grant execute on function public.studio_answer_question_reply(uuid, text, text, text, boolean),
  public.studio_queue_followup_message(uuid, text, text, text),
  public.studio_set_lead_campaign(uuid, uuid),
  public.studio_skip_enquiry_lead(uuid),
  public.studio_record_enquiry_quote(uuid, integer, date),
  public.studio_create_social_post(text, text, date, uuid),
  public.studio_update_social_post(uuid, text, text),
  public.studio_save_growth_review(date, text)
  to service_role;
