-- Owner inbox with Linear delivery status (public.feedback_list_with_linear):
--   supabase test db
--
-- The owner reads the same page as feedback_list (newest first, paged, with who wrote it), plus the delivery
-- metadata of private.feedback_linear_queue: pending (waiting or retrying), sent with its ENG identifier and
-- URL, failed, or null when no queue row exists (historical or excluded). No last_error, attempts or tokens
-- are exposed; the old RPCs are unchanged; handled_at is never derived from delivery; anon and non-owners are
-- refused like the inbox.

begin;
select plan(39);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-FEEDBACK-WITH-LINEAR', 'feedback list with linear test', 20);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-FEEDBACK-WITH-LINEAR', 'name', p_name)), now(), now(), now());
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

create or replace function tests.act_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
end;
$$;

create or replace function tests.name_owner(p_id uuid)
returns void language sql security definer as $$
  update private.instance_owner set owner_id = p_id
$$;

-- The private queue's error, read past the API's walls: the inbox must never carry it.
create or replace function tests.queue_last_error(p_id uuid)
returns text language sql security definer as $$
  select last_error from private.feedback_linear_queue where feedback_id = p_id
$$;

create or replace function tests.queue_mapping(p_identifier text)
returns text language sql security definer as $$
  select (q.feedback_id is null, q.linear_identifier)::text from private.feedback_linear_queue q where q.linear_identifier = p_identifier
$$;

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.member('ada@feedback-linear-list.pgtap.test', 'Ada') as ada \gset
select tests.member('bo@feedback-linear-list.pgtap.test') as bo \gset
select tests.member('cy@feedback-linear-list.pgtap.test') as cy \gset
select tests.member('di@feedback-linear-list.pgtap.test') as di \gset

-- ------------------------------------------------------------------ fixtures

-- Distinct times on purpose: the inbox orders by created_at desc, id.
insert into public.feedback (member_id, kind, body, created_at)
values (:'ada', 'bug', 'Pending message, ten characters.', now() - interval '1 minute')
returning id as f_pending \gset
insert into public.feedback (member_id, kind, body, created_at)
values (:'ada', 'feature', 'Retrying message, ten characters.', now() - interval '2 minutes')
returning id as f_retry \gset
insert into public.feedback (member_id, kind, body, created_at)
values (:'bo', 'other', 'Sent message, ten characters.', now() - interval '3 minutes')
returning id as f_sent \gset
insert into public.feedback (member_id, kind, body, created_at)
values (:'bo', 'bug', 'Failed message, ten characters.', now() - interval '4 minutes')
returning id as f_failed \gset
-- A report is not queued while include_reports is off: no queue row exists for it.
insert into public.feedback (member_id, kind, body, context, created_at)
values (:'cy', 'report', 'Buddy read report: spam', '{"buddy_read":true}', now() - interval '5 minutes')
returning id as f_report \gset
-- A historical message whose queue row is gone (anything sent before the outbox existed).
insert into public.feedback (member_id, kind, body, created_at)
values (:'cy', 'other', 'Historical message, ten characters.', now() - interval '6 minutes')
returning id as f_hist \gset
delete from private.feedback_linear_queue where feedback_id = :'f_hist';

-- The retrying row: pending with attempts, an error and a future next_attempt_at.
update private.feedback_linear_queue
   set attempts = 2, next_attempt_at = now() + interval '5 minutes', last_error = 'http_500'
 where feedback_id = :'f_retry';
-- Sent and failed rows through the real wrappers (service role owns those, we are postgres here).
select public.feedback_linear_done(:'f_sent', 'issue-42', 'ENG-42', 'https://linear.app/betterreads/issue/ENG-42/example-title');
select public.feedback_linear_fail(:'f_failed', 'linear_invalid_input');
-- A deleted feedback row whose queue mapping stays behind.
insert into public.feedback (member_id, kind, body)
values (:'cy', 'bug', 'Gone message, ten characters.') returning id as f_gone \gset
select public.feedback_linear_done(:'f_gone', 'issue-9', 'ENG-9', 'https://linear.app/betterreads/issue/ENG-9');
delete from public.feedback where id = :'f_gone';

-- ------------------------------------------------------------------ shape and privileges

select has_function('public', 'feedback_list_with_linear', array['integer', 'timestamp with time zone'],
                    'the owner inbox with delivery status is there');
select ok(has_function_privilege('authenticated', 'public.feedback_list_with_linear(integer, timestamptz)', 'execute'),
          'authenticated may execute it');
select ok(not has_function_privilege('anon', 'public.feedback_list_with_linear(integer, timestamptz)', 'execute'),
          'anon may not');
select ok((select prosecdef from pg_proc where oid = 'public.feedback_list_with_linear(integer, timestamptz)'::regprocedure),
          'it is security definer');
select ok((select 'search_path=""' = any (proconfig) from pg_proc where oid = 'public.feedback_list_with_linear(integer, timestamptz)'::regprocedure),
          'with a pinned empty search_path');
select is((select provolatile from pg_proc where oid = 'public.feedback_list_with_linear(integer, timestamptz)'::regprocedure), 's',
          'it is stable: it writes nothing');
select ok(pg_get_function_result('public.feedback_list_with_linear(integer, timestamptz)'::regprocedure) ~ 'linear_state'
          and pg_get_function_result('public.feedback_list_with_linear(integer, timestamptz)'::regprocedure) ~ 'linear_identifier'
          and pg_get_function_result('public.feedback_list_with_linear(integer, timestamptz)'::regprocedure) ~ 'linear_url',
          'it returns the three delivery fields');
select ok(pg_get_function_result('public.feedback_list_with_linear(integer, timestamptz)'::regprocedure) !~ 'last_error|attempts|token|secret|linear_issue_id',
          'and no last_error, attempts, token, secret or Linear issue id');
select tests.name_owner(:'di');
select tests.act_as(:'di');
select is(
  (select array_agg(distinct k order by k)
     from public.feedback_list_with_linear(100) l, jsonb_object_keys(to_jsonb(l)) k
    where l.member_email like '%@feedback-linear-list.pgtap.test'),
  array['body', 'context', 'created_at', 'handled_at', 'id', 'kind', 'linear_identifier', 'linear_state', 'linear_url',
        'member_email', 'member_name'],
  'the rows expose exactly these keys: no last_error column sneaks in');

-- The old RPCs are untouched: same signature, same page, same marking.
select ok(pg_get_function_result('public.feedback_list(integer, timestamptz)'::regprocedure) !~ 'linear_state|linear_identifier|linear_url',
          'feedback_list still returns its own eight columns only');
select is(public.feedback_mark_handled(:'f_hist', true), true, 'feedback_mark_handled still marks a message handled');
reset role;

-- ------------------------------------------------------------------ access

select tests.name_owner(null);
select tests.act_as(:'ada');
select throws_ok($$select * from public.feedback_list_with_linear()$$, '42501', 'not_owner',
                 'while nobody is the owner, no member reads the list');
reset role;

select tests.name_owner(:'di');
select tests.act_as(:'ada');
select throws_ok($$select * from public.feedback_list_with_linear()$$, '42501', 'not_owner',
                 'a member who is not the owner is refused');
reset role;

select tests.act_anon();
select throws_ok($$select * from public.feedback_list_with_linear()$$, '42501', null,
                 'a signed-out caller cannot execute it at all');
reset role;

-- ------------------------------------------------------------------ delivery states

select tests.act_as(:'di');

-- Pending (waiting) and pending (retrying) both read as pending.
select is((select linear_state from public.feedback_list_with_linear(100) where id = :'f_pending'), 'pending',
          'a queued row waiting for its first attempt reads pending');
select is(
  (select (linear_state, linear_identifier, linear_url)::text from public.feedback_list_with_linear(100) where id = :'f_retry'),
  '(pending,,)', 'a retrying row (attempts, error, future next_attempt_at) also reads pending, with no identifier or URL');

-- Sent carries the identifier and URL recorded by done.
select is(
  (select (linear_state, linear_identifier, linear_url)::text from public.feedback_list_with_linear(100) where id = :'f_sent'),
  '(sent,ENG-42,https://linear.app/betterreads/issue/ENG-42/example-title)',
  'a sent row reads sent with its Linear identifier and URL');

-- Failed carries no identifier or URL, and no last_error.
select is(
  (select (linear_state, linear_identifier, linear_url)::text from public.feedback_list_with_linear(100) where id = :'f_failed'),
  '(failed,,)', 'a failed row reads failed, with no identifier or URL');
select ok((select linear_state = 'failed' from public.feedback_list_with_linear(100) where id = :'f_failed')
          and tests.queue_last_error(:'f_failed') = 'linear_invalid_input',
          'its last_error stays in the private queue only');

-- No queue row: null, never failed (a report excluded from sync, or a historical message).
select is(
  (select (linear_state, linear_identifier, linear_url)::text from public.feedback_list_with_linear(100) where id = :'f_report'),
  '(,,)', 'a report with no queue row reads null: not synced, not failed');
select is(
  (select (linear_state, linear_identifier, linear_url)::text from public.feedback_list_with_linear(100) where id = :'f_hist'),
  '(,,)', 'a historical message with no queue row reads null');

-- Delivery never touches handled_at: only the owner's mark does.
select ok((select handled_at is null from public.feedback_list_with_linear(100) where id = :'f_sent'),
          'a sent message is not marked handled by the sync');
select is(public.feedback_mark_handled(:'f_sent', true), true, 'the owner marks the sent message handled');
select ok((select handled_at is not null and linear_state = 'sent' from public.feedback_list_with_linear(100) where id = :'f_sent'),
          'handled and sent are independent: the badge keeps its delivery state');
select is(public.feedback_mark_handled(:'f_sent', false), true, 'and opening it again keeps the delivery state');

-- Deleted feedback rows are gone from the list, their queue mapping stays.
select is(
  (select count(*)::int from public.feedback_list_with_linear(100) where id = :'f_gone'),
  0, 'a deleted message is not in the inbox');
select is(tests.queue_mapping('ENG-9'), '(t,ENG-9)', 'though its Linear mapping stays in the queue');

-- ------------------------------------------------------------------ same page as feedback_list

select is(
  (select count(*)::int from public.feedback_list_with_linear(100)),
  (select count(*)::int from public.feedback_list(100)),
  'the whole inbox has the same rows as feedback_list');
select is(
  (select array_agg(id order by created_at desc, id) from public.feedback_list_with_linear(100)),
  (select array_agg(id order by created_at desc, id) from public.feedback_list(100)),
  'in the same order');
select is(
  (select array_agg(id order by ord) from (select id, row_number() over () as ord from public.feedback_list_with_linear(3)) x),
  (select array_agg(id order by ord) from (select id, row_number() over () as ord from public.feedback_list(3)) x),
  'a page of 3 is the same messages, in the same order');
select is((select count(*)::int from public.feedback_list_with_linear(0)), 1, 'a page is at least one');
select is((select count(*)::int from public.feedback_list_with_linear(1000)), least(
            (select count(*)::int from public.feedback_list(100)), 100), 'and at most 100 whatever is asked');
select is((select count(*)::int from public.feedback_list_with_linear(null)),
          least((select count(*)::int from public.feedback_list()), 30), 'thirty by default');
select is(
  (select count(*)::int from public.feedback_list_with_linear(100, now() - interval '2 minutes 30 seconds')),
  (select count(*)::int from public.feedback_list(100, now() - interval '2 minutes 30 seconds')),
  'p_before pages back exactly as the inbox did');
select is(
  (select count(*)::int from public.feedback_list_with_linear(100, now() - interval '3 minutes 30 seconds')
    where id in (:'f_pending', :'f_retry')),
  0, 'what is newer than p_before is left for the first page');
select is(
  (select count(*)::int from public.feedback_list_with_linear(100, now() - interval '1 year')),
  0, 'before a year ago: none');
select is(
  (select array_agg(id order by created_at desc, id) from public.feedback_list_with_linear(100, now() - interval '2 minutes 30 seconds')),
  (select array_agg(id order by created_at desc, id) from public.feedback_list(100, now() - interval '2 minutes 30 seconds')),
  'the second page matches the old RPC message for message');
select is(
  (select (array_agg(linear_state order by created_at desc, id))[1:2] from public.feedback_list_with_linear(100)),
  array['pending', 'pending'],
  'newest first keeps the delivery state in the list order');
select is(
  (select count(*)::int from public.feedback_list_with_linear(2)
    where linear_state = 'pending' or linear_state is null or linear_state = 'failed'),
  2, 'a page of 2 still carries delivery metadata for its rows');

select * from finish();
rollback;
