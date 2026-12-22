begin;
select plan(38);

insert into public.invite_codes (code, label, max_uses) values ('T-GOALS', 'Reading goals test', 2);
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                        email_confirmed_at, created_at, updated_at)
select gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       email, '{"invite_code":"T-GOALS"}', now(), now(), now()
from (values ('reader@goals.test'), ('friend@goals.test')) as emails(email);
select id as reader from auth.users where email = 'reader@goals.test' \gset
select id as friend from auth.users where email = 'friend@goals.test' \gset

-- Grants and function shape.
select ok(not has_function_privilege('anon', 'public.home_reading_stats(date)', 'execute'), 'anonymous cannot call home stats');
select ok(has_function_privilege('authenticated', 'public.home_reading_stats(date)', 'execute'), 'members can call home stats');
select ok(not has_table_privilege('anon', 'public.reading_goals', 'select'), 'anonymous cannot read goals');
select ok(has_table_privilege('authenticated', 'public.reading_goals', 'select'), 'members can read their goals');
select ok(not (select prosecdef from pg_proc where oid = 'public.home_reading_stats(date)'::regprocedure), 'home stats is security invoker');
select ok(('search_path=pg_catalog' = any(coalesce((select proconfig from pg_proc where oid = 'public.home_reading_stats(date)'::regprocedure), '{}'))), 'home stats has a fixed search path');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select (public.add_to_library('{"title":"Goal Book One","source":"apple","apple_id":"990000088001","page_count":300}',
  'reading', date '2026-01-01')).id as reader_entry \gset
select set_config('request.jwt.claims', json_build_object('sub', :'friend', 'role', 'authenticated')::text, true);
select (public.add_to_library('{"title":"Goal Book Two","source":"apple","apple_id":"990000088002","page_count":300}',
  'reading', date '2026-01-01')).id as friend_entry \gset

reset role;
select id as reader_session from public.reading_sessions where entry_id = :'reader_entry' \gset
select id as friend_session from public.reading_sessions where entry_id = :'friend_entry' \gset

-- Goals: daily-only rows stay valid, partial rows are allowed, bounds and the any-goal rule hold.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select lives_ok(format('insert into public.reading_goals (member_id, daily_pages) values (%L, 30)', :'reader'),
  'a daily-only goal remains valid');
select lives_ok(format('update public.reading_goals set daily_pages = null, weekly_pages = 120 where member_id = %L', :'reader'),
  'a weekly-only goal is allowed');
select lives_ok(format('update public.reading_goals set weekly_pages = null, yearly_books = 24 where member_id = %L', :'reader'),
  'a yearly-only goal is allowed');
select throws_ok(format('update public.reading_goals set yearly_books = null where member_id = %L', :'reader'),
  '23514', null, 'a goal row must keep at least one goal');
select throws_ok(format('insert into public.reading_goals (member_id) values (%L)', :'reader'),
  '23514', null, 'a new goal row cannot leave every goal empty');
select throws_ok(format('update public.reading_goals set daily_pages = 0 where member_id = %L', :'reader'),
  '23514', null, 'a daily goal must be positive');
select throws_ok(format('update public.reading_goals set weekly_pages = 0 where member_id = %L', :'reader'),
  '23514', null, 'a weekly goal must be positive');
select throws_ok(format('update public.reading_goals set weekly_pages = 100000 where member_id = %L', :'reader'),
  '23514', null, 'a weekly goal has an upper bound');
select throws_ok(format('update public.reading_goals set yearly_books = 0 where member_id = %L', :'reader'),
  '23514', null, 'a yearly goal must be positive');
select throws_ok(format('update public.reading_goals set yearly_books = 10000 where member_id = %L', :'reader'),
  '23514', null, 'a yearly goal has an upper bound');

-- RLS: another member can neither see nor set this member's goals.
select set_config('request.jwt.claims', json_build_object('sub', :'friend', 'role', 'authenticated')::text, true);
select is((select count(*) from public.reading_goals), 0::bigint, 'another member cannot see a goal');
select throws_ok(format('insert into public.reading_goals (member_id, daily_pages) values (%L, 10)', :'reader'),
  '42501', null, 'another member cannot set a goal');
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select is((select count(*) from public.reading_goals), 1::bigint, 'the owner still sees their own goal');

-- No goal row: no goal values, zero progress; partial goals report only what was set.
reset role;
delete from public.reading_goals where member_id in (:'reader', :'friend');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select results_eq(
  'select goal_pages, goal_weekly_pages, goal_yearly_books, pages_this_week, books_this_year from public.home_reading_stats(date ''2026-01-04'')',
  'values (null::integer, null::integer, null::integer, 0::bigint, 0::bigint)',
  'no goal row yields null goals and zero progress');
insert into public.reading_goals (member_id, weekly_pages) values (:'reader', 120);
select results_eq(
  'select goal_pages, goal_weekly_pages, goal_yearly_books from public.home_reading_stats(date ''2026-01-04'')',
  'values (null::integer, 120, null::integer)',
  'a weekly-only goal leaves the other goals null');
update public.reading_goals set weekly_pages = null, yearly_books = 24 where member_id = :'reader';
select results_eq(
  'select goal_pages, goal_weekly_pages, goal_yearly_books from public.home_reading_stats(date ''2026-01-04'')',
  'values (null::integer, null::integer, 24)',
  'a yearly-only goal leaves the other goals null');
update public.reading_goals set daily_pages = 30, yearly_books = null where member_id = :'reader';
select results_eq(
  'select goal_pages, goal_weekly_pages, goal_yearly_books from public.home_reading_stats(date ''2026-01-04'')',
  'values (30, null::integer, null::integer)',
  'a daily-only goal leaves the other goals null');

-- Weekly window: Monday to Sunday of p_today, exact logged page deltas only, capped by page edits.
update public.reading_goals set weekly_pages = 20, daily_pages = 60 where member_id = :'reader';
reset role;
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages) values
  (:'reader_session', date '2025-12-28', 0, 1000, 100), -- Sunday of the previous week
  (:'reader_session', date '2025-12-29', 0, 1000, 20),  -- Monday of this week
  (:'reader_session', date '2025-12-31', 0, 1000, 5),
  (:'reader_session', date '2026-01-03', 150, 200, 80), -- day edit caps credit at end - start = 50
  (:'reader_session', date '2026-01-04', 0, 1000, 7);   -- Sunday of this week
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages)
  values (:'reader_session', date '2026-01-01', 10, 30, 0), (:'reader_session', date '2026-01-02', 10, 40, 0);
insert into public.reading_progress_days (session_id, day, start_percent, end_percent, logged_pages)
  values (:'reader_session', date '2026-01-06', 10, 40, -10); -- negative correction, and next week
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages)
  values (:'reader_session', date '2026-01-05', 0, 1000, 50);
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages)
  values (:'friend_session', date '2026-01-04', 0, 1000, 999);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select results_eq(
  'select pages_today, pages_this_week from public.home_reading_stats(date ''2026-01-04'')',
  'values (7::bigint, 82::bigint)',
  'Sunday closes a Monday-to-Sunday week with exact logged pages, capping edits and ignoring other members');
select results_eq(
  'select pages_today, pages_this_week from public.home_reading_stats(date ''2026-01-03'')',
  'values (50::bigint, 75::bigint)',
  'days later in the same week do not count before they are reached');
select results_eq(
  'select pages_today, pages_this_week from public.home_reading_stats(date ''2026-01-01'')',
  'values (0::bigint, 25::bigint)',
  'the week crosses the year end with Monday still its first day');
select results_eq(
  'select pages_today, pages_this_week from public.home_reading_stats(date ''2026-01-05'')',
  'values (50::bigint, 50::bigint)',
  'Monday starts a fresh week');
select results_eq(
  'select pages_today, pages_this_week from public.home_reading_stats(date ''2025-12-28'')',
  'values (100::bigint, 100::bigint)',
  'the prior Sunday belongs to its own week');
select results_eq(
  'select pages_today, pages_this_week, goal_weekly_pages, pages_this_week > goal_weekly_pages from public.home_reading_stats(date ''2026-01-04'')',
  'values (7::bigint, 82::bigint, 20, true)',
  'progress over the weekly goal is reported alongside the goal');
select set_config('request.jwt.claims', json_build_object('sub', :'friend', 'role', 'authenticated')::text, true);
select results_eq(
  'select pages_today, pages_this_week from public.home_reading_stats(date ''2026-01-04'')',
  'values (999::bigint, 999::bigint)',
  'another member sees only their own weekly progress');

-- Yearly books: finished reads ended in the calendar year of p_today, rereads included.
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
update public.reading_goals set yearly_books = 2 where member_id = :'reader';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
update public.reading_goals set yearly_books = 2, weekly_pages = null, daily_pages = null where member_id = :'reader';
reset role;
insert into public.reading_sessions (entry_id, outcome, started_on, ended_on) values
  (:'reader_entry', 'finished', null, date '2024-12-31'),
  (:'reader_entry', 'finished', null, date '2025-01-01'),
  (:'reader_entry', 'finished', null, date '2025-01-01'),
  (:'reader_entry', 'finished', null, date '2025-12-31'),
  (:'reader_entry', 'finished', null, date '2026-01-01'),
  (:'reader_entry', 'finished', null, null),
  (:'reader_entry', 'abandoned', null, date '2025-06-15'),
  (:'friend_entry', 'finished', null, date '2025-03-01');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'reader', 'role', 'authenticated')::text, true);
select results_eq(
  'select books_this_year, goal_yearly_books from public.home_reading_stats(date ''2025-12-31'')',
  'values (3::bigint, 2)',
  'finished reads ended in the year count, rereads included, and the yearly goal is returned');
select results_eq(
  'select books_this_year, goal_yearly_books from public.home_reading_stats(date ''2026-01-01'')',
  'values (1::bigint, 2)',
  'a new year starts the yearly count over');
select results_eq(
  'select books_this_year, goal_yearly_books from public.home_reading_stats(date ''2024-12-31'')',
  'values (1::bigint, 2)',
  'the day before the year begins belongs to the previous year');
select set_config('request.jwt.claims', json_build_object('sub', :'friend', 'role', 'authenticated')::text, true);
select results_eq(
  'select books_this_year from public.home_reading_stats(date ''2025-12-31'')',
  'values (1::bigint)',
  'another member sees only their own finished books');

-- Bounded dates and no caller: no rows instead of leaking or failing.
select is((select count(*) from public.home_reading_stats(date '9999-12-31' + 1)), 0::bigint,
  'dates after the supported range return no rows');
select is((select count(*) from public.home_reading_stats(date '0001-01-01' - 1)), 0::bigint,
  'dates before the supported range return no rows');
select is((select count(*) from public.home_reading_stats(date '9999-12-31')), 1::bigint,
  'the last supported date still answers');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select is((select count(*) from public.home_reading_stats(date '2026-06-15')), 0::bigint,
  'a caller without auth.uid() gets no rows');

select * from finish();
rollback;
