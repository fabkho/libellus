begin;
select plan(15);

insert into public.invite_codes (code, label, max_uses) values ('T-HERO', 'Home stats test', 2);
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                        email_confirmed_at, created_at, updated_at)
select gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       email, '{"invite_code":"T-HERO"}', now(), now(), now()
from (values ('reader@home-stats.test'), ('friend@home-stats.test')) as emails(email);
select id as reader from auth.users where email = 'reader@home-stats.test' \gset
select id as friend from auth.users where email = 'friend@home-stats.test' \gset
select (now() at time zone 'utc')::date as today \gset

select ok(not has_function_privilege('anon', 'public.home_reading_stats(date)', 'execute'), 'anonymous cannot call the aggregate');
select ok(not has_table_privilege('anon', 'public.reading_goals', 'select'), 'anonymous cannot read goals');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select results_eq(
  format('select pages_today, streak_days, finished_today, goal_pages from public.home_reading_stats(%L)', :'today'),
  'values (0::bigint, 0, 0::bigint, null::integer)', 'a new account has no logs and no goal');

select (public.add_to_library('{"title":"North Wind","source":"apple","apple_id":"990000077001","page_count":300}',
  'reading', :'today'::date - 100)).id as entry \gset
select (public.add_to_library('{"title":"Snowfall","source":"apple","apple_id":"990000077002","page_count":200}',
  'reading', :'today'::date - 4)).id as second \gset
select (public.add_to_library('{"title":"East Wind","source":"apple","apple_id":"990000077003","page_count":100000000}',
  'reading', :'today'::date - 4)).id as mixed \gset

insert into public.reading_goals (member_id, daily_pages) values (:'reader', 30);
select throws_ok(format('update public.reading_goals set daily_pages = 0 where member_id = %L', :'reader'),
  '23514', null, 'the goal must be positive');
select throws_ok(format('update public.reading_goals set daily_pages = 10000 where member_id = %L', :'reader'),
  '23514', null, 'the goal has an upper bound');

select set_config('request.jwt.claims', json_build_object('sub', :'friend', 'role', 'authenticated')::text, true);
select (public.add_to_library('{"title":"North Wind","source":"apple","apple_id":"990000077001","page_count":300}',
  'reading', :'today'::date - 2)).id as friend_entry \gset
select is((select count(*) from public.reading_goals), 0::bigint, 'another member cannot see the goal');
select throws_ok(format('insert into public.reading_goals (member_id, daily_pages) values (%L, 10)', :'reader'),
  '42501', null, 'another member cannot set the goal');

reset role;
update public.library_entries set hidden = true where id = :'entry';
select id as read from public.reading_sessions where entry_id = :'entry' \gset
select id as other_read from public.reading_sessions where entry_id = :'second' \gset
select id as mixed_read from public.reading_sessions where entry_id = :'mixed' \gset
select id as friend_read from public.reading_sessions where entry_id = :'friend_entry' \gset

-- A long streak is not cut off by a history window. Today also has a negative
-- correction, a mixed-unit update, and another member's update on the same book.
insert into public.reading_progress_days (session_id, day, start_percent, end_percent)
select :'read', :'today'::date - n, 95 - n, 96 - n from generate_series(1, 60) n;
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages) values
  (:'other_read', :'today', 40, 55, 15), (:'read', :'today', 60, 55, -5),
  (:'friend_read', :'today', null, 85, 85);
-- A pre-feature page-shaped log lacks the provenance to award exact pages.
insert into public.reading_progress_days (session_id, day, start_page, end_page)
values (:'other_read', :'today'::date - 1, 25, 40);
-- Catalogue page counts are positive integers without a smaller upper bound.
insert into public.reading_progress_days (session_id, day, start_percent, end_page)
values (:'mixed_read', :'today', 25, 25000001);
insert into public.reading_sessions (entry_id, outcome, ended_on) values
  (:'entry', 'finished', :'today'), (:'entry', 'finished', :'today'),
  (:'entry', 'finished', null), (:'entry', 'abandoned', :'today'),
  (:'entry', 'finished', :'today'::date - 62);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select results_eq(format('select pages_today, streak_days, finished_today, goal_pages from public.home_reading_stats(%L)', :'today'),
  'values (15::bigint, 61, 2::bigint, 30)', 'private and hidden reads count, exact page gains only, dated rereads count');
select is((select pages_today from public.home_reading_stats(:'today'::date - 1)), 0::bigint,
  'a historical log without exact page deltas does not award page credit');
select results_eq(format('select pages_today, streak_days, finished_today, goal_pages from public.home_reading_stats(%L)', :'today'::date + 1),
  'values (0::bigint, 61, 0::bigint, 30)', 'tomorrow resets pages and finishes, leaving the streak active');
select is((select streak_days from public.home_reading_stats(:'today'::date + 2)), 0, 'a missed calendar day ends the streak');

reset role;
delete from public.reading_progress_days where session_id = :'other_read' and day = :'today';
delete from public.reading_sessions where entry_id = :'entry' and outcome = 'finished' and ended_on = :'today';
set local role authenticated;
select results_eq(format('select pages_today, streak_days, finished_today, goal_pages from public.home_reading_stats(%L)', :'today'),
  'values (0::bigint, 61, 0::bigint, 30)', 'a deleted log or finish is gone; a forward unit switch can keep the streak');
delete from public.reading_goals where member_id = :'reader';
select is((select goal_pages from public.home_reading_stats(:'today')), null::integer, 'owner can turn the goal off');

select set_config('request.jwt.claims', json_build_object('sub', :'friend', 'role', 'authenticated')::text, true);
select results_eq(format('select pages_today, streak_days, finished_today, goal_pages from public.home_reading_stats(%L)', :'today'),
  'values (85::bigint, 1, 0::bigint, null::integer)', 'only the caller’s reading contributes');
reset role;
delete from public.reading_progress_days where session_id = :'mixed_read' and day = :'today';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select is((select streak_days from public.home_reading_stats(:'today')), 60, 'a backwards adjustment does not count as a day of reading');

select * from finish();
rollback;
