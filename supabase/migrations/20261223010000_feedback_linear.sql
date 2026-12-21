-- Contact → Linear issue tracker (Phase 1 MVP, docs/plans/linear-issue-tracking.md).
--
-- public.feedback stays the durable source of truth and the owner inbox stays complete. Linear is a
-- sync target only: a member's message lands locally first, and a Linear outage, missing key or
-- missing function address never fails her insert.
--
-- What this migration adds (additive only; no existing row is changed):
--   private.feedback_linear_settings   where the `feedback-linear` edge function lives (null = off),
--                                      the debounce, whether moderator reports are included (off),
--                                      and last_kick_at. One row.
--   private.feedback_linear_queue      one row per feedback message: status pending | sent | failed,
--                                      attempts, next_attempt_at, claimed_at and Linear's issue id,
--                                      identifier and url. It holds the kind and ids only — never the
--                                      member's text, context, name or email. The text is joined from
--                                      public.feedback when claimed. On deletion of a feedback row the
--                                      queue mapping stays (feedback_id becomes null, feedback_deleted_at
--                                      is set) so an erasure request can still find the Linear issue.
--   private.feedback_linear_enqueue()  AFTER INSERT on public.feedback: queues bug | feature | other
--                                      (and report only when include_reports is on), then asks the
--                                      function to run (pg_net, debounced to min_interval). Every error
--                                      is caught and raised as a warning: the member's insert succeeds.
--   private.feedback_linear_gone()     BEFORE DELETE on public.feedback: keeps the queue row's Linear
--                                      mapping and marks feedback_deleted_at.
--   private.feedback_linear_kick()     pg_net POST to the function (Bearer is the Vault secret
--                                      feedback_linear_token), debounced; returns off | unavailable |
--                                      debounced | sent. Never raises.
--   private.feedback_linear_tick()     pg_cron every minute: kicks only while a pending row is due.
--   private.feedback_linear_claim/done/retry/fail/ambiguous (and public wrappers callable by the
--                                      service role only) for the edge function.
--
-- No member grant, RLS policy or rate limit on public.feedback changes. No body is copied into the
-- queue. The function, settings, team (ENG), Triage state and labels are configured on the hosted
-- project after the release (docs/OPERATIONS.md, "Member feedback → Linear").

-- -------------------------------------------------------------------------- settings

create table private.feedback_linear_settings (
  id              boolean primary key default true check (id),
  function_url    text check (function_url ~ '^https?://[^[:space:]]+$'),
  enabled         boolean not null default true,
  include_reports boolean not null default false,
  min_interval    interval not null default interval '1 minute' check (min_interval >= interval '0'),
  last_kick_at    timestamptz
);

comment on table private.feedback_linear_settings is
  'Where the feedback-linear edge function is (function_url null = off), whether it is enabled, whether report kind rows also go to Linear (default false), and the debounce of the database''s kicks. One row. The bearer is the Vault secret feedback_linear_token.';

insert into private.feedback_linear_settings default values;
alter table private.feedback_linear_settings enable row level security;
revoke all on private.feedback_linear_settings from public, anon, authenticated;

-- -------------------------------------------------------------------------- queue

create table private.feedback_linear_queue (
  id                  bigint generated always as identity primary key,
  feedback_id         uuid unique references public.feedback (id) on delete set null,
  feedback_kind       text,
  status              text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts            integer not null default 0 check (attempts >= 0),
  next_attempt_at     timestamptz not null default now(),
  claimed_at          timestamptz,
  linear_issue_id     text,
  linear_identifier   text,
  linear_url          text,
  last_error          text check (last_error is null or char_length(last_error) <= 500),
  created_at          timestamptz not null default now(),
  sent_at             timestamptz,
  feedback_deleted_at timestamptz
);

comment on table private.feedback_linear_queue is
  'Contact messages queued for the Linear issue tracker: one row per public.feedback message, never the body, context, name or email (the text is joined at claim time). Keeps the Linear issue mapping after the feedback row is deleted (feedback_id null, feedback_deleted_at set) so erasure can find the issue.';

create index feedback_linear_queue_due on private.feedback_linear_queue (status, next_attempt_at);

alter table private.feedback_linear_queue enable row level security;
revoke all on private.feedback_linear_queue from public, anon, authenticated;

-- -------------------------------------------------------------------------- kick and trigger

-- Asks the edge function to process due rows (pg_net, after the calling transaction commits), at most once
-- in min_interval unless p_force (the pg_cron tick). Answers 'off' (no address or disabled), 'unavailable'
-- (no pg_net or no Vault secret), 'debounced' or 'sent'. Never raises.
create or replace function private.feedback_linear_kick(p_force boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url     text;
  v_token   text;
  v_request bigint;
begin
  select case when enabled then function_url end into v_url from private.feedback_linear_settings where id;
  if v_url is null then return 'off'; end if;
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return 'unavailable';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_token using 'feedback_linear_token';
  if nullif(btrim(v_token), '') is null then return 'unavailable'; end if;
  update private.feedback_linear_settings
     set last_kick_at = clock_timestamp()
   where id and (p_force or last_kick_at is null or last_kick_at < clock_timestamp() - min_interval);
  if not found then return 'debounced'; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 30000)'
    into v_request
    using v_url, '{}'::jsonb,
          jsonb_build_object('Authorization', 'Bearer ' || btrim(v_token), 'Content-Type', 'application/json');
  return 'sent';
exception when others then
  raise warning 'feedback-linear not requested: %', sqlerrm;
  return 'unavailable';
end;
$$;

-- A new feedback message: queue it (never copying the body) and kick the function once per transaction.
-- Anything that goes wrong here is a warning; the member's insert still succeeds.
create or replace function private.feedback_linear_enqueue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_include_reports boolean;
begin
  begin
    select include_reports into v_include_reports from private.feedback_linear_settings where id;
    if new.kind in ('bug', 'feature', 'other')
       or (coalesce(v_include_reports, false) and new.kind = 'report') then
      insert into private.feedback_linear_queue (feedback_id, feedback_kind)
      values (new.id, new.kind)
      on conflict (feedback_id) do nothing;
      if coalesce(current_setting('feedback_linear.kicked', true), '') <> 'on' then
        perform set_config('feedback_linear.kicked', 'on', true);
        perform private.feedback_linear_kick();
      end if;
    end if;
  exception when others then
    raise warning 'feedback-linear: message % not queued: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger feedback_linear_enqueue
  after insert on public.feedback
  for each row execute function private.feedback_linear_enqueue();

-- The feedback row is going (account deletion, or the owner): keep the queue row and its Linear mapping,
-- without the feedback id, and mark it deleted. Erasure finds the issue through this row (or the marker).
create or replace function private.feedback_linear_gone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    update private.feedback_linear_queue
       set feedback_deleted_at = coalesce(feedback_deleted_at, now()),
           feedback_id = null
     where feedback_id = old.id;
  exception when others then
    raise warning 'feedback-linear: mapping of message % not marked deleted: %', old.id, sqlerrm;
  end;
  return old;
end;
$$;

create trigger feedback_linear_gone
  before delete on public.feedback
  for each row execute function private.feedback_linear_gone();

-- -------------------------------------------------------------------------- RPCs for the function

-- Claim due pending rows (at most p_limit), join the message text at claim time and lease each row for
-- 5 minutes while incrementing attempts. SKIP LOCKED keeps two runs from claiming the same row.
create or replace function private.feedback_linear_claim(p_limit integer default 10)
returns table (
  queue_id    bigint,
  feedback_id uuid,
  kind        text,
  body        text,
  context     jsonb,
  created_at  timestamptz,
  attempts    integer
)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
begin
  return query
  with picked as (
    select q.id
      from private.feedback_linear_queue q
      join public.feedback f on f.id = q.feedback_id
     where q.status = 'pending'
       and q.next_attempt_at <= now()
       and q.attempts < 5
     order by q.next_attempt_at, q.id
     limit v_limit
       for update of q skip locked
  ), claimed as (
    update private.feedback_linear_queue q
       set attempts = q.attempts + 1,
           claimed_at = now(),
           next_attempt_at = now() + interval '5 minutes'
      from picked
     where q.id = picked.id
    returning q.id, q.feedback_id, q.attempts
  )
  select c.id, c.feedback_id, f.kind, f.body, f.context, f.created_at, c.attempts
    from claimed c
    join public.feedback f on f.id = c.feedback_id
   order by c.id;
end;
$$;

create or replace function private.feedback_linear_done(
  p_feedback_id uuid,
  p_issue_id    text,
  p_identifier  text,
  p_url         text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = 'sent',
         sent_at = now(),
         linear_issue_id = p_issue_id,
         linear_identifier = p_identifier,
         linear_url = p_url,
         last_error = null,
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;

-- A retryable failure: error text only (bounded, no PII), delay until the next try. After 5 attempts
-- the row is parked as failed for the owner (replay is documented in docs/OPERATIONS.md).
create or replace function private.feedback_linear_retry(
  p_feedback_id   uuid,
  p_error         text,
  p_delay_seconds integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = case when attempts >= 5 then 'failed' else 'pending' end,
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'error'), 500),
         next_attempt_at = now() + make_interval(secs => greatest(coalesce(p_delay_seconds, 60), 0)),
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;

-- A permanent failure (e.g. validation): parked for the owner, never retried automatically.
create or replace function private.feedback_linear_fail(p_feedback_id uuid, p_error text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = 'failed',
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'failed'), 500),
         next_attempt_at = now(),
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;

-- An ambiguous outcome: the issue may exist but could not be verified (search failed). Parked as failed
-- with last_error = 'unverified...' rather than re-creating and duplicating.
create or replace function private.feedback_linear_ambiguous(p_feedback_id uuid, p_error text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = 'failed',
         last_error = left('unverified' || coalesce(': ' || nullif(btrim(p_error), ''), ''), 500),
         next_attempt_at = now(),
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;

-- Public wrappers for PostgREST (the private schema is not exposed): service role only.
create or replace function public.feedback_linear_claim(p_limit integer default 10)
returns table (
  queue_id    bigint,
  feedback_id uuid,
  kind        text,
  body        text,
  context     jsonb,
  created_at  timestamptz,
  attempts    integer
)
language sql
security definer
set search_path = pg_catalog, private
as $$
  select * from private.feedback_linear_claim(p_limit)
$$;

create or replace function public.feedback_linear_done(
  p_feedback_id uuid,
  p_issue_id    text,
  p_identifier  text,
  p_url         text
)
returns boolean
language sql
security definer
set search_path = pg_catalog, private
as $$
  select private.feedback_linear_done(p_feedback_id, p_issue_id, p_identifier, p_url)
$$;

create or replace function public.feedback_linear_retry(
  p_feedback_id   uuid,
  p_error         text,
  p_delay_seconds integer default 60
)
returns boolean
language sql
security definer
set search_path = pg_catalog, private
as $$
  select private.feedback_linear_retry(p_feedback_id, p_error, p_delay_seconds)
$$;

create or replace function public.feedback_linear_fail(p_feedback_id uuid, p_error text)
returns boolean
language sql
security definer
set search_path = pg_catalog, private
as $$
  select private.feedback_linear_fail(p_feedback_id, p_error)
$$;

create or replace function public.feedback_linear_ambiguous(p_feedback_id uuid, p_error text default null)
returns boolean
language sql
security definer
set search_path = pg_catalog, private
as $$
  select private.feedback_linear_ambiguous(p_feedback_id, p_error)
$$;

-- -------------------------------------------------------------------------- grants

revoke all on function private.feedback_linear_kick(boolean) from public, anon, authenticated;
revoke all on function private.feedback_linear_enqueue() from public, anon, authenticated;
revoke all on function private.feedback_linear_gone() from public, anon, authenticated;
revoke all on function private.feedback_linear_claim(integer) from public, anon, authenticated;
revoke all on function private.feedback_linear_done(uuid, text, text, text) from public, anon, authenticated;
revoke all on function private.feedback_linear_retry(uuid, text, integer) from public, anon, authenticated;
revoke all on function private.feedback_linear_fail(uuid, text) from public, anon, authenticated;
revoke all on function private.feedback_linear_ambiguous(uuid, text) from public, anon, authenticated;

revoke all on function public.feedback_linear_claim(integer) from public, anon, authenticated;
grant execute on function public.feedback_linear_claim(integer) to service_role;
revoke all on function public.feedback_linear_done(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.feedback_linear_done(uuid, text, text, text) to service_role;
revoke all on function public.feedback_linear_retry(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.feedback_linear_retry(uuid, text, integer) to service_role;
revoke all on function public.feedback_linear_fail(uuid, text) from public, anon, authenticated;
grant execute on function public.feedback_linear_fail(uuid, text) to service_role;
revoke all on function public.feedback_linear_ambiguous(uuid, text) from public, anon, authenticated;
grant execute on function public.feedback_linear_ambiguous(uuid, text) to service_role;

-- -------------------------------------------------------------------------- pg_cron

create or replace function private.feedback_linear_tick()
returns text
language sql
security definer
set search_path = pg_catalog, private
as $$
  select case
           when exists (select 1 from private.feedback_linear_queue q
                         where q.status = 'pending' and q.next_attempt_at <= now())
             then private.feedback_linear_kick(true)
           else 'idle'
         end
$$;

revoke all on function private.feedback_linear_tick() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule('feedback-linear-tick', '* * * * *', 'select private.feedback_linear_tick()');
    exception when others then
      raise warning 'feedback-linear-tick could not be scheduled (%): queued feedback waits for the next insert', sqlerrm;
    end;
  else
    raise warning 'pg_cron is not here: enable it, then schedule feedback-linear-tick (select cron.schedule(''feedback-linear-tick'', ''* * * * *'', ''select private.feedback_linear_tick()''))';
  end if;
end;
$$;
