-- Direct messages and group DMs (Slack MPIMs) come into the Studio team room,
-- or into an agent's own channel when the message goes to that agent's bot.
-- Agent replies must go back to the Slack conversation they came from, even
-- when the internal channel is not linked to a Slack channel.

create or replace function public.studio_finish_chat_turn(p_turn uuid, p_claim uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  turn public.studio_chat_turns%rowtype;
  trigger_message public.studio_messages%rowtype;
  target public.studio_channels%rowtype;
  clean text := btrim(coalesce(p_body, ''));
  reply_slack_channel text;
  new_message uuid;
begin
  select * into turn from public.studio_chat_turns
    where id = p_turn and claim_token = p_claim and status = 'running' for update;
  if not found then return null; end if;
  if char_length(clean) not between 1 and 6000 then return null; end if;
  if translate(clean, E'\n\t', '') ~ '[[:cntrl:]]' then return null; end if;
  select * into trigger_message from public.studio_messages where id = turn.message_id;
  select * into target from public.studio_channels where id = turn.channel_id;
  if trigger_message.source = 'slack' then
    reply_slack_channel := trigger_message.slack_channel_id;
  end if;
  insert into public.studio_messages
    (channel_id, author_kind, author_agent, author_name, body, reply_to, slack_channel_id, slack_thread_ts, source, slack_sync)
  values (
    turn.channel_id, 'agent', turn.agent, initcap(turn.agent), clean, turn.message_id,
    reply_slack_channel,
    case when trigger_message.source = 'slack' then trigger_message.slack_ts else null end,
    'desk',
    case when reply_slack_channel is not null or target.slack_channel_id is not null then 'queued' else 'none' end
  ) returning id into new_message;
  update public.studio_chat_turns set status = 'done', reply_message_id = new_message,
    completed_at = now(), claim_token = null, claimed_at = null, error = null
  where id = turn.id;
  return new_message;
end;
$$;

-- A queued reply is claimable when it has its own Slack destination (a reply
-- to a DM or group DM) or its channel is linked to Slack.
create or replace function public.studio_claim_slack_message()
returns setof public.studio_messages language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_messages m set slack_sync = 'failed', slack_claim_token = null, slack_claimed_at = null,
    slack_error = coalesce(m.slack_error, 'The Slack delivery lease expired after the final attempt.')
  where m.slack_sync = 'sending' and m.slack_claimed_at < now() - interval '4 minutes' and m.slack_attempts >= 3;

  return query with next_message as (
    select m.id from public.studio_messages m
    where m.slack_attempts < 3
      and (m.slack_channel_id is not null
        or exists (select 1 from public.studio_channels c where c.id = m.channel_id and c.slack_channel_id is not null))
      and (m.slack_sync = 'queued' or (m.slack_sync = 'sending' and m.slack_claimed_at < now() - interval '4 minutes'))
    order by m.created_at limit 1 for update skip locked
  )
  update public.studio_messages m
  set slack_sync = 'sending', slack_attempts = m.slack_attempts + 1, slack_claimed_at = now(), slack_claim_token = gen_random_uuid()
  from next_message where m.id = next_message.id returning m.*;
end;
$$;

create or replace function public.studio_finish_slack_message(p_message uuid, p_claim uuid, p_ok boolean, p_ts text, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_messages m set
    slack_sync = case when p_ok then 'sent' when m.slack_attempts >= 3 then 'failed' else 'queued' end,
    slack_ts = case when p_ok and p_ts is not null and p_ts ~ '^\d{10,16}\.\d{1,9}$' then p_ts else m.slack_ts end,
    slack_channel_id = case when p_ok
      then coalesce(m.slack_channel_id, (select c.slack_channel_id from public.studio_channels c where c.id = m.channel_id))
      else m.slack_channel_id end,
    slack_error = case when p_ok then null
      else left(coalesce(nullif(btrim(p_error), ''), 'Slack did not accept the message.'), 400) end,
    slack_claim_token = null, slack_claimed_at = null
  where m.id = p_message and m.slack_claim_token = p_claim and m.slack_sync = 'sending';
  return found;
end;
$$;
