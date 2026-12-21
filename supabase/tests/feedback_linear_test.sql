-- Contact → Linear outbox (private.feedback_linear_*):
--   supabase test db
--
-- A member's insert still succeeds whatever happens to the outbox; eligible kinds (bug, feature, other;
-- report only when include_reports is on) are queued once per feedback with the kind only, never the
-- body, context or identity; the queue has RLS and is closed to anon/authenticated; the trigger
-- functions and private RPCs are closed to the API, the public wrappers only to the service role; the
-- kick is off while function_url is null, debounces, and honours p_force; claim leases due rows and
-- joins the text at claim time; done/retry/fail/ambiguous transition as documented; deleting a feedback
-- row keeps the queue mapping (feedback_id null, feedback_deleted_at set); the member rate limit is
-- unchanged.

begin;
select plan(62);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-FEEDBACK-LINEAR', 'feedback linear test', 30);

create or replace function tests.member(p_email text)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, '{"invite_code":"T-FEEDBACK-LINEAR"}'::jsonb, now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.queue_count(p_member uuid)
returns bigint language sql security definer as $$
  select count(*) from private.feedback_linear_queue q
   join public.feedback f on f.id = q.feedback_id
  where f.member_id = p_member
$$;

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.member('ada@feedback-linear.pgtap.test') as ada \gset
select tests.member('bo@feedback-linear.pgtap.test') as bo \gset
select tests.member('cy@feedback-linear.pgtap.test') as cy \gset
select tests.member('di@feedback-linear.pgtap.test') as di \gset

-- ------------------------------------------------------------------ shape and privileges

select has_table('private', 'feedback_linear_settings', 'the settings table is there');
select has_table('private', 'feedback_linear_queue', 'the queue table is there');

select is((select relrowsecurity from pg_class where oid = 'private.feedback_linear_settings'::regclass), true, 'settings has row level security on');
select is((select relrowsecurity from pg_class where oid = 'private.feedback_linear_queue'::regclass), true, 'queue has row level security on');

select ok(
  not has_table_privilege('anon', 'private.feedback_linear_settings', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'private.feedback_linear_settings', 'select, insert, update, delete'),
  'settings is closed to anon and authenticated');
select ok(
  not has_table_privilege('anon', 'private.feedback_linear_queue', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'private.feedback_linear_queue', 'select, insert, update, delete'),
  'queue is closed to anon and authenticated');

select ok(
  not has_function_privilege('authenticated', 'private.feedback_linear_enqueue()', 'execute')
  and not has_function_privilege('anon', 'private.feedback_linear_enqueue()', 'execute'),
  'the enqueue trigger function is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'private.feedback_linear_gone()', 'execute')
  and not has_function_privilege('anon', 'private.feedback_linear_gone()', 'execute'),
  'the deletion trigger function is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'private.feedback_linear_kick(boolean)', 'execute')
  and not has_function_privilege('anon', 'private.feedback_linear_kick(boolean)', 'execute'),
  'the kick is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'private.feedback_linear_claim(integer)', 'execute')
  and not has_function_privilege('anon', 'private.feedback_linear_claim(integer)', 'execute'),
  'the private claim RPC is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'public.feedback_linear_claim(integer)', 'execute')
  and not has_function_privilege('anon', 'public.feedback_linear_claim(integer)', 'execute'),
  'the public claim wrapper is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'public.feedback_linear_done(uuid, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.feedback_linear_done(uuid, text, text, text)', 'execute'),
  'the public done wrapper is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'public.feedback_linear_retry(uuid, text, integer)', 'execute')
  and not has_function_privilege('anon', 'public.feedback_linear_retry(uuid, text, integer)', 'execute'),
  'the public retry wrapper is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'public.feedback_linear_fail(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.feedback_linear_fail(uuid, text)', 'execute'),
  'the public fail wrapper is closed to the API');
select ok(
  not has_function_privilege('authenticated', 'public.feedback_linear_ambiguous(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.feedback_linear_ambiguous(uuid, text)', 'execute'),
  'the public ambiguous wrapper is closed to the API');
select ok(
  has_function_privilege('service_role', 'public.feedback_linear_claim(integer)', 'execute')
  and has_function_privilege('service_role', 'public.feedback_linear_done(uuid, text, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.feedback_linear_retry(uuid, text, integer)', 'execute')
  and has_function_privilege('service_role', 'public.feedback_linear_fail(uuid, text)', 'execute')
  and has_function_privilege('service_role', 'public.feedback_linear_ambiguous(uuid, text)', 'execute'),
  'the service role may execute all five public wrappers');
select ok(
  (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_enqueue()'::regprocedure)
  and (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_gone()'::regprocedure)
  and (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_kick(boolean)'::regprocedure)
  and (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_done(uuid, text, text, text)'::regprocedure)
  and (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_retry(uuid, text, integer)'::regprocedure)
  and (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_fail(uuid, text)'::regprocedure)
  and (select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.feedback_linear_ambiguous(uuid, text)'::regprocedure)
  and (select exists (select 1 from unnest(proconfig) p where p like 'search_path=%') from pg_proc where oid = 'public.feedback_linear_claim(integer)'::regprocedure)
  and (select exists (select 1 from unnest(proconfig) p where p like 'search_path=%') from pg_proc where oid = 'public.feedback_linear_done(uuid, text, text, text)'::regprocedure)
  and (select exists (select 1 from unnest(proconfig) p where p like 'search_path=%') from pg_proc where oid = 'public.feedback_linear_retry(uuid, text, integer)'::regprocedure)
  and (select exists (select 1 from unnest(proconfig) p where p like 'search_path=%') from pg_proc where oid = 'public.feedback_linear_fail(uuid, text)'::regprocedure)
  and (select exists (select 1 from unnest(proconfig) p where p like 'search_path=%') from pg_proc where oid = 'public.feedback_linear_ambiguous(uuid, text)'::regprocedure),
  'the trigger functions and RPCs pin a search_path');

select is((select function_url from private.feedback_linear_settings where id), null, 'the function is off until the owner gives it an address');
select is((select include_reports from private.feedback_linear_settings where id), false, 'report rows are out by default');
select is(private.feedback_linear_kick(), 'off', 'a kick without an address sends nothing');
select ok(
  not exists (select 1 from information_schema.columns
               where table_schema = 'private' and table_name = 'feedback_linear_queue'
                 and column_name in ('body', 'context', 'member_id', 'member_email', 'member_name')),
  'the queue holds no body, context or identity column');

-- ------------------------------------------------------------------ member insert queues eligible kinds

select tests.act_as(:'ada');
select lives_ok(
  $$insert into public.feedback (kind, body, context) values ('bug', 'The sheet will not close on my phone.', '{"appVersion":"1.63.0"}')$$,
  'a member bug insert still succeeds with the function off');
select lives_ok($$insert into public.feedback (kind, body) values ('feature', 'Please add a way to export my shelf.')$$, 'a feature request is queued');
select lives_ok($$insert into public.feedback (kind, body) values ('other', 'Something else entirely, ten characters.')$$, 'something else is queued');
reset role;

select is(tests.queue_count(:'ada'), 3::bigint, 'all three eligible kinds have one queue row each');
select is(
  (select (q.feedback_kind, q.status, q.attempts)::text from private.feedback_linear_queue q join public.feedback f on f.id = q.feedback_id
    where f.body = 'The sheet will not close on my phone.'),
  '(bug,pending,0)', 'the queue row keeps only the kind and starts pending with no attempts');

select throws_ok(
  format($$insert into private.feedback_linear_queue (feedback_id, feedback_kind) values (%L, 'bug')$$,
         (select id from public.feedback where body = 'The sheet will not close on my phone.')),
  '23505', null, 'one queue row per feedback message');

insert into public.feedback (member_id, kind, body)
values (:'ada', 'report', 'Buddy read report: spam and a note.');
select is(tests.queue_count(:'ada'), 3::bigint, 'a report row is not queued while include_reports is off');

update private.feedback_linear_settings set include_reports = true;
insert into public.feedback (member_id, kind, body)
values (:'ada', 'report', 'Buddy read report: inappropriate and a note.');
select is(tests.queue_count(:'ada'), 4::bigint, 'with include_reports on a report is queued');
select is(
  (select q.feedback_kind from private.feedback_linear_queue q join public.feedback f on f.id = q.feedback_id
    where f.body = 'Buddy read report: inappropriate and a note.'),
  'report', 'and its kind is report');
update private.feedback_linear_settings set include_reports = false;

-- ------------------------------------------------------------------ the member rate limit is unchanged

select tests.act_as(:'bo');
select lives_ok(
  $$insert into public.feedback (kind, body) select 'bug', 'Rate limit message number ' || g from generate_series(1, 5) g$$,
  'Bo sends five in an hour');
select throws_ok(
  $$insert into public.feedback (kind, body) values ('bug', 'Rate limit message number 6')$$,
  'PT429', 'rate_limited', 'the sixth is still refused with rate_limited (PT429)');
reset role;
select is(tests.queue_count(:'bo'), 5::bigint, 'only the five accepted messages are queued');

-- ------------------------------------------------------------------ the insert survives a failing kick

update private.feedback_linear_settings
   set function_url = 'http://127.0.0.1:9/feedback-linear', last_kick_at = null;
select tests.act_as(:'cy');
select lives_ok(
  $$insert into public.feedback (kind, body) values ('bug', 'An insert while the kick has no Vault token.')$$,
  'a member insert succeeds even when the kick cannot find its Vault secret');
reset role;
select is(tests.queue_count(:'cy'), 1::bigint, 'and the message is still queued');
select is(private.feedback_linear_kick(), 'unavailable', 'a kick with an address but no Vault secret is unavailable');

-- ------------------------------------------------------------------ kick: debounce, force, off

select vault.create_secret('feedback-linear-pgtap-token', 'feedback_linear_token');
update private.feedback_linear_settings
   set function_url = 'http://127.0.0.1:9/feedback-linear', last_kick_at = null, enabled = true;
select is(private.feedback_linear_kick(), 'sent', 'a kick with an address, a token and no recent kick is sent');
select is(private.feedback_linear_kick(), 'debounced', 'the next one inside the minute is debounced');
select is(private.feedback_linear_kick(true), 'sent', 'p_force (the cron tick) ignores the debounce');
update private.feedback_linear_settings set last_kick_at = now() - interval '2 minutes';
select is(private.feedback_linear_kick(), 'sent', 'after min_interval a kick is sent again');
update private.feedback_linear_settings set enabled = false;
select is(private.feedback_linear_kick(true), 'off', 'disabling the settings turns the kick off');
update private.feedback_linear_settings
   set function_url = null, enabled = true, last_kick_at = null;
select is(private.feedback_linear_kick(true), 'off', 'and clearing the address turns it off');

-- ------------------------------------------------------------------ claim, done, retry, fail, ambiguous

-- Park everything queued so far for a day; the claim tests use fresh rows of Di.
update private.feedback_linear_queue set next_attempt_at = now() + interval '1 day';

insert into public.feedback (member_id, kind, body, context)
values (:'di', 'bug', 'Claim message one, ten characters.', '{}') returning id as f1 \gset
insert into public.feedback (member_id, kind, body)
values (:'di', 'feature', 'Claim message two, ten characters.') returning id as f2 \gset
insert into public.feedback (member_id, kind, body, context)
values (:'di', 'other', 'Claim message three, ten characters.', '{"appVersion":"ctx"}'::jsonb) returning id as f3 \gset

select is((select count(*)::int from public.feedback_linear_claim(10)), 3, 'claim returns the due pending rows');
select is((select attempts from private.feedback_linear_queue where feedback_id = :'f1'), 1, 'claim increments attempts');
select is((select claimed_at is not null from private.feedback_linear_queue where feedback_id = :'f1'), true, 'and records when it was claimed');
select is((select count(*)::int from public.feedback_linear_claim(10)), 0, 'a second claim inside the lease returns nothing');

update private.feedback_linear_queue set next_attempt_at = now() - interval '1 second' where feedback_id = :'f2';
select is((select body from public.feedback_linear_claim(10) where feedback_id = :'f2'),
          'Claim message two, ten characters.', 'claim joins the message body at claim time');
update private.feedback_linear_queue set next_attempt_at = now() - interval '1 second' where feedback_id = :'f3';
select is((select context from public.feedback_linear_claim(10) where feedback_id = :'f3'),
          '{"appVersion":"ctx"}'::jsonb, 'claim joins the context at claim time');

select is(public.feedback_linear_retry(:'f1', 'http_500', 120), true, 'retry finds the queue row');
select is(
  (select (q.status, q.last_error, q.claimed_at is null, q.next_attempt_at > now() + interval '30 seconds')::text
     from private.feedback_linear_queue q where q.feedback_id = :'f1'),
  '(pending,http_500,t,t)', 'retry leaves the row pending until the delay has passed');
select is((select count(*)::int from public.feedback_linear_claim(10)), 0, 'a retried row is not claimed before its delay');
update private.feedback_linear_queue set next_attempt_at = now() - interval '1 second' where feedback_id = :'f1';
select is((select attempts from public.feedback_linear_claim(10) where feedback_id = :'f1'), 2, 'after the delay it is claimed again with attempts 2');

select is(public.feedback_linear_done(:'f2', 'issue-2', 'ENG-2', 'https://linear.app/issue/ENG-2'), true, 'done finds the queue row');
select is(
  (select (q.status, q.linear_issue_id, q.linear_identifier, q.linear_url, q.sent_at is not null, q.last_error)::text
     from private.feedback_linear_queue q where q.feedback_id = :'f2'),
  '(sent,issue-2,ENG-2,https://linear.app/issue/ENG-2,t,)', 'done records Linear''s id, identifier, url and time');
select is(public.feedback_linear_fail(:'f3', 'linear_invalid_input'), true, 'fail finds the queue row');
select is(
  (select (q.status, q.last_error)::text from private.feedback_linear_queue q where q.feedback_id = :'f3'),
  '(failed,linear_invalid_input)', 'fail parks the row with its error');

insert into public.feedback (member_id, kind, body)
values (:'di', 'bug', 'Ambiguous message, ten characters.') returning id as f4 \gset
select is(public.feedback_linear_ambiguous(:'f4', 'search_down'), true, 'ambiguous finds the queue row');
select is(
  (select (q.status, q.last_error)::text from private.feedback_linear_queue q where q.feedback_id = :'f4'),
  '(failed,"unverified: search_down")', 'ambiguous parks the row as unverified');

insert into public.feedback (member_id, kind, body)
values (:'di', 'other', 'Fifth attempt message, ten chars.') returning id as f5 \gset
update private.feedback_linear_queue set attempts = 5 where feedback_id = :'f5';
select is(public.feedback_linear_retry(:'f5', 'http_503', 60), true, 'retry finds a row on its fifth attempt');
select is((select status from private.feedback_linear_queue where feedback_id = :'f5'), 'failed', 'retry after five attempts parks the row as failed');
select is((select count(*)::int from public.feedback_linear_claim(10)), 0, 'sent, failed and leased rows are not claimed');

-- ------------------------------------------------------------------ deletion keeps the Linear mapping

delete from public.feedback where id = :'f2';
select is(
  (select (q.feedback_id is null, q.feedback_deleted_at is not null, q.linear_identifier)::text
     from private.feedback_linear_queue q where q.linear_identifier = 'ENG-2'),
  '(t,t,ENG-2)', 'deleting a feedback row keeps the Linear mapping and marks it deleted');

select * from finish();
rollback;
