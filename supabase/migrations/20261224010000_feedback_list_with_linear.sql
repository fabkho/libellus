-- Owner inbox delivery status (Phase 2b): public.feedback_list_with_linear.
--
-- The owner's Feedback screen (Profile → Feedback) now shows, for each message, whether it reached the Linear
-- issue tracker. The message itself stays the source of truth: this migration only reads
-- private.feedback_linear_queue and adds no column, trigger, row change or backfill to public.feedback.
--
-- public.feedback_list_with_linear(p_limit, p_before) is the same page as public.feedback_list (newest first,
-- at most 100, default 30, keyset on p_before): it calls public.feedback_list for the page and LEFT JOINs the
-- queue row on feedback_id, so the paging, ordering and member/context fields stay exactly the inbox's.
--
-- Delivery metadata returned (no last_error, no attempts, no credentials, no issue id, no tokens):
--   linear_state        null     no queue row: historical or excluded (e.g. a report with include_reports off)
--                       pending  queued: waiting for the first attempt or retrying after a backoff
--                       sent     Linear created the issue: linear_identifier and linear_url are set
--                       failed   parked for the owner (retries spent, a validation refusal, or unverified)
--   linear_identifier   the Linear identifier ("ENG-<n>"), only when sent
--   linear_url          the Linear issue URL, only when sent
--
-- It is delivery metadata, not live workflow state: the queue is only written when the sync function succeeds
-- or gives up, and the owner inbox never asks Linear for the issue's current state. A sent message keeps the
-- identifier and URL from the moment it was recorded; marking a message handled stays the owner's own action
-- (feedback_mark_handled), and nothing here changes handled_at or derives it from delivery.
--
-- public.feedback_list and public.feedback_mark_handled are unchanged. Same guard as the inbox:
-- private.is_instance_owner() (not_owner, SQLSTATE 42501), a pinned empty search_path, SECURITY DEFINER,
-- execute granted to authenticated only (never anon or public).

create or replace function public.feedback_list_with_linear(p_limit integer default 30, p_before timestamptz default null)
returns table (
  id            uuid,
  kind          text,
  body          text,
  context       jsonb,
  created_at    timestamptz,
  handled_at    timestamptz,
  member_name   text,
  member_email  text,
  linear_state  text,
  linear_identifier text,
  linear_url    text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.is_instance_owner() then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  return query
    select l.id, l.kind, l.body, l.context, l.created_at, l.handled_at,
           l.member_name, l.member_email,
           (case q.status
              when 'pending' then 'pending'
              when 'sent' then 'sent'
              when 'failed' then 'failed'
            end)::text as linear_state,
           (case when q.status = 'sent' then q.linear_identifier end)::text as linear_identifier,
           (case when q.status = 'sent' then q.linear_url end)::text as linear_url
      from public.feedback_list(p_limit, p_before) l
      left join private.feedback_linear_queue q on q.feedback_id = l.id
     order by l.created_at desc, l.id;
end;
$$;

comment on function public.feedback_list_with_linear(integer, timestamptz) is
  'The instance owner''s inbox with Linear delivery status, same page as feedback_list (newest first, at most 100, '
  'default 30, older than p_before) plus linear_state (pending waiting/retrying, sent with linear_identifier and '
  'linear_url, failed, or null when no queue row exists). Read-only delivery metadata: no last_error, no live '
  'workflow state, no handled change. Raises not_owner for anyone else.';

revoke all on function public.feedback_list_with_linear(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.feedback_list_with_linear(integer, timestamptz) to authenticated;
