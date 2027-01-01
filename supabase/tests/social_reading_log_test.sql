-- Friends social, D3: public.member_reading_log (docs/plans/friends-social-progress-follows.md §4.5):
--   supabase test db
--
-- The log is for a visible member with show_progress on; otherwise null. It returns progress-day
-- rows of the last N days (default 7, clamped 1..30), hidden entries out, each read filtered by its
-- state switch (open=show_reading, finished=show_finished, abandoned=show_abandoned). Rows are
-- newest day first, capped (default 60, max 100), and carry only day, book, the day's start/end
-- page or percent, the effective total and the `finished` flag (true for finished sessions);
-- never session ids, outcomes or timestamps. Finish-day events without a progress day are covered
-- in social_reading_log_finished_test.sql. Assertions ask about rows this test made.

begin;
select plan(66);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-SOCIAL-LOG', 'social reading log test', 20);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SOCIAL-LOG', 'name', p_name)), now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.act_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;

create or replace function tests.log_row(p_log jsonb, p_title text, p_day date default null)
returns jsonb language sql as $$
  select e from jsonb_array_elements(coalesce(p_log, '[]')) e
   where e -> 'book' ->> 'title' = p_title
     and (p_day is null or (e ->> 'day')::date = p_day)
   limit 1
$$;
create or replace function tests.log_has(p_log jsonb, p_title text)
returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(coalesce(p_log, '[]')) e
                  where e -> 'book' ->> 'title' = p_title)
$$;
create or replace function tests.key_names(p_obj jsonb)
returns text[] language sql as $$
  select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(p_obj) k
$$;

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

create temporary table ids (name text primary key, id uuid) on commit drop;
grant all on ids to authenticated, anon;

insert into ids values
  ('ida',   tests.member('ida@log.pgtap.test', 'Ida')),
  ('ben',   tests.member('ben@log.pgtap.test', 'Ben')),
  ('cy',    tests.member('cy@log.pgtap.test', 'Cy')),
  ('priv',  tests.member('priv@log.pgtap.test', 'Priv')),
  ('zack',  tests.member('zack@log.pgtap.test', 'Zack')),
  ('empty', tests.member('empty@log.pgtap.test', 'Empty'));

select tests.act_as((select id from ids where name = 'priv'));
select public.set_private(true);
reset role;

select (select id from ids where name = 'ida') as ida, (select id from ids where name = 'priv') as priv \gset

-- --------------------------------------------------------------- fixtures

select gen_random_uuid() as dune_book \gset
select gen_random_uuid() as emma_book \gset
select gen_random_uuid() as kindred_book \gset
select gen_random_uuid() as secret_book \gset
select gen_random_uuid() as manual_book \gset
select gen_random_uuid() as priv_book \gset
insert into public.books (id, title, authors, source, apple_id, page_count) values
  (:'dune_book',    'Dune',    array['An Author'], 'apple', '9720000001', 300),
  (:'emma_book',    'Emma',    array['An Author'], 'apple', '9720000002', 400),
  (:'kindred_book', 'Kindred', array['An Author'], 'apple', '9720000003', null),
  (:'secret_book',  'Secret',  array['An Author'], 'apple', '9720000004', 200),
  (:'priv_book',    'Priv Book', array['An Author'], 'apple', '9720000005', 250);
insert into public.books (id, title, authors, source, owner_id, page_count)
values (:'manual_book', 'My Notes', '{}', 'manual', :'ida', 200);

select gen_random_uuid() as dune_entry \gset
select gen_random_uuid() as emma_entry \gset
select gen_random_uuid() as kindred_entry \gset
select gen_random_uuid() as secret_entry \gset
select gen_random_uuid() as manual_entry \gset
select gen_random_uuid() as priv_entry \gset
insert into public.library_entries (id, member_id, book_id, status, hidden, page_count_override) values
  (:'dune_entry',    :'ida',  :'dune_book',    'reading', false, 320),
  (:'emma_entry',    :'ida',  :'emma_book',    'reading', false, null),
  (:'kindred_entry', :'ida',  :'kindred_book', 'reading', false, null),
  (:'secret_entry',  :'ida',  :'secret_book',  'reading', true,  null),
  (:'manual_entry',  :'ida',  :'manual_book',  'reading', false, null),
  (:'priv_entry',    :'priv', :'priv_book',    'reading', false, null);

select gen_random_uuid() as dune_s \gset
select gen_random_uuid() as emma_s \gset
select gen_random_uuid() as kindred_s \gset
select gen_random_uuid() as secret_s \gset
select gen_random_uuid() as manual_s \gset
select gen_random_uuid() as priv_s \gset
insert into public.reading_sessions
  (id, entry_id, started_on, ended_on, outcome, abandon_reason, progress_page, progress_percent, progress_updated_at) values
  (:'dune_s',    :'dune_entry',    current_date - 3, null,             null,        null,    126, null, now()),
  (:'emma_s',    :'emma_entry',    current_date - 5, current_date - 1, 'finished',  null,    null, null, null),
  (:'kindred_s', :'kindred_entry', current_date - 8, current_date - 2, 'abandoned', 'Bored', null, null, null),
  (:'secret_s',  :'secret_entry',  current_date - 3, null,             null,        null,    20,  null, now()),
  (:'manual_s',  :'manual_entry',  current_date - 3, null,             null,        null,    5,   null, now()),
  (:'priv_s',    :'priv_entry',    current_date - 1, null,             null,        null,    25,  null, now());

insert into public.reading_progress_days (session_id, day, start_page, end_page, start_percent, end_percent) values
  (:'dune_s',    current_date,      100, 126, null, null),
  (:'dune_s',    current_date - 1,  60,  100, null, null),
  (:'dune_s',    current_date - 7,  30,  60,  null, null),
  (:'dune_s',    current_date - 6,  40,  45,  null, null),
  (:'dune_s',    current_date + 1,  126, 130, null, null),
  (:'dune_s',    current_date - 10, 0,   30,  null, null),
  (:'dune_s',    current_date - 40, 0,   10,  null, null),
  (:'emma_s',    current_date - 1,  null, null, 40, 52),
  (:'emma_s',    current_date - 2,  null, null, 20, 40),
  (:'kindred_s', current_date - 2,  0,   30,  null, null),
  (:'secret_s',  current_date,      10,  20,  null, null),
  (:'manual_s',  current_date,      1,   5,   null, null),
  (:'priv_s',    current_date,      10,  25,  null, null);

-- Ben follows the private Priv (accepted); Zack is blocked by Ada.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at)
values ((select id from ids where name = 'ben'), (select id from ids where name = 'priv'),
        timestamptz '2026-05-01 10:00+00', timestamptz '2026-05-01 10:00+00');
insert into public.blocks (blocker_id, blocked_id)
values ((select id from ids where name = 'ida'), (select id from ids where name = 'zack'));

-- --------------------------------------------------------------- grants

select ok(has_function_privilege('authenticated', 'public.member_reading_log(uuid, integer, integer)', 'execute'),
  'authenticated can execute member_reading_log');
select ok(not has_function_privilege('anon', 'public.member_reading_log(uuid, integer, integer)', 'execute'),
  'anon cannot execute member_reading_log');

-- --------------------------------------------------------------- the default log

select tests.act_as((select id from ids where name = 'ben'));
create temporary table base (body jsonb);
grant all on base to authenticated;
insert into base select public.member_reading_log((select id from ids where name = 'ida'));

select is(jsonb_typeof((select body from base)), 'array', 'the log is a JSON array');
select is(jsonb_array_length((select body from base)), 7, 'the default window holds the 7 rows in the last 7 days');
select is(tests.log_row((select body from base), 'Dune', current_date) ->> 'day', current_date::text,
  'days are the stored calendar day');
select is((select jsonb_array_length(body) from base), 7, 'the hidden Book is excluded');
select ok(not tests.log_has((select body from base), 'Secret'), 'the hidden Book never appears');
select is(tests.log_row((select body from base), 'My Notes', current_date) ->> 'total', '200'::text,
  'a manual Book is allowed with its own total');
select is(tests.log_row((select body from base), 'My Notes') -> 'book' -> 'manual', 'true'::jsonb,
  'and keeps its manual flag');

select is(tests.log_row((select body from base), 'Dune', current_date) -> 'startPage', '100'::jsonb,
  'a day carries startPage');
select is(tests.log_row((select body from base), 'Dune', current_date) -> 'endPage', '126'::jsonb,
  'endPage');
select is(tests.log_row((select body from base), 'Dune', current_date) -> 'startPercent', 'null'::jsonb,
  'startPercent is null for a page read');
select is(tests.log_row((select body from base), 'Dune', current_date) -> 'endPercent', 'null'::jsonb,
  'endPercent is null for a page read');
select is(tests.log_row((select body from base), 'Dune', current_date) -> 'total', '320'::jsonb,
  'the total is the page_count_override when present');
select is(tests.log_row((select body from base), 'Emma', current_date - 1) -> 'startPercent', '40'::jsonb,
  'a percent day carries startPercent');
select is(tests.log_row((select body from base), 'Emma', current_date - 1) -> 'endPercent', '52'::jsonb,
  'endPercent');
select is(tests.log_row((select body from base), 'Emma', current_date - 1) -> 'startPage', 'null'::jsonb,
  'and null pages');
select is(tests.log_row((select body from base), 'Emma', current_date - 1) -> 'total', '400'::jsonb,
  'the total falls back to the book page count');
select is(tests.log_row((select body from base), 'Kindred', current_date - 2) -> 'total', 'null'::jsonb,
  'a Book with no page count has null total');
select is(tests.log_row((select body from base), 'Kindred', current_date - 2) -> 'endPage', '30'::jsonb,
  'an abandoned read''s progress day is included');

select is(tests.key_names(tests.log_row((select body from base), 'Dune', current_date)),
  array['book','day','endPage','endPercent','finished','startPage','startPercent','total'], 'a row has exactly the contract keys');
select is(tests.log_row((select body from base), 'Dune', current_date) -> 'finished', 'false'::jsonb,
  'an open read''s progress day is not finished');
select is(tests.log_row((select body from base), 'Emma', current_date - 1) -> 'finished', 'true'::jsonb,
  'a finished read''s progress day carries finished: true');
select is(tests.log_row((select body from base), 'Kindred', current_date - 2) -> 'finished', 'false'::jsonb,
  'an abandoned read''s progress day carries finished: false');
select ok((tests.log_row((select body from base), 'Dune', current_date) -> 'book') ? 'title',
  'the book object is the social book JSON');
select ok(position('sessionId' in (select body::text from base)) = 0
          and position('entryId' in (select body::text from base)) = 0
          and position('outcome' in (select body::text from base)) = 0
          and position('progress_updated_at' in (select body::text from base)) = 0,
  'no session, entry, outcome or update timestamp leaks');
select ok(position('Bored' in (select body::text from base)) = 0,
  'an abandon reason never leaks');

select is(tests.log_row((select body from base), 'Dune', current_date - 6) -> 'endPage', '45'::jsonb,
  'the first included day current_date - (v_days - 1) is inside the default window');
select is(tests.log_row((select body from base), 'Dune', current_date - 7), null::jsonb,
  'the day below the window current_date - v_days is excluded');
select is(tests.log_row((select body from base), 'Dune', current_date + 1), null::jsonb,
  'a future day after current_date is excluded');
select ok(not exists (
  select 1 from jsonb_array_elements((select body from base)) e
   where (e ->> 'day')::date < current_date - 6), 'nothing older than the window is returned');
select ok(not exists (
  select 1 from jsonb_array_elements((select body from base)) e
   where (e ->> 'day')::date = current_date - 10), 'a day 10 days back is outside the default window');
select is((select (e -> 'day')::text from jsonb_array_elements((select body from base)) e limit 1),
  to_jsonb(current_date)::text, 'the newest day comes first');
select is((select (e -> 'day')::text from jsonb_array_elements((select body from base)) e offset 6 limit 1),
  to_jsonb(current_date - 6)::text, 'and the oldest day last');
select ok((
  with rows as (select (e ->> 'day')::date as day, row_number() over () as rn
                  from jsonb_array_elements((select body from base)) e)
  select not exists (select 1 from rows a join rows b on b.rn = a.rn + 1 where b.day > a.day)),
  'days are ordered newest first');

-- --------------------------------------------------------------- window clamps

select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 1)), 2,
  'p_days 1 keeps only today');
select ok(not exists (
  select 1 from jsonb_array_elements(public.member_reading_log((select id from ids where name = 'ida'), 1)) e
   where (e ->> 'day')::date < current_date), 'p_days 1 excludes yesterday (current_date - 1)');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 0)),
  jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 1)),
  'p_days below 1 clamps to 1');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 30)), 9,
  'p_days 30 reaches the day 10 days back, not the day 40 back');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 500)),
  jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 30)),
  'p_days above 30 clamps to 30');
select ok(not exists (
  select 1 from jsonb_array_elements(public.member_reading_log((select id from ids where name = 'ida'), 30)) e
   where (e ->> 'day')::date > current_date), 'a wider window never returns a day after current_date');
select is((public.member_reading_log((select id from ids where name = 'ida'), 7, 1) -> 0 ->> 'day'), current_date::text,
  'a page limit of one starts at current_date, never at a future day');
select ok(not tests.log_has(public.member_reading_log((select id from ids where name = 'ida'), 30), 'Secret'),
  'the hidden Book stays out in a wider window');

-- --------------------------------------------------------------- per-read switches

select tests.act_as((select id from ids where name = 'ida'));
select public.set_social_sections('{"finished": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'))), 5,
  'show_finished off drops the finished read''s two days');
select ok(not tests.log_has(public.member_reading_log((select id from ids where name = 'ida')), 'Emma'),
  'and the finished Book');

select tests.act_as((select id from ids where name = 'ida'));
select public.set_social_sections('{"finished": true, "abandoned": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'))), 6,
  'show_abandoned off drops the abandoned read''s day');
select ok(not tests.log_has(public.member_reading_log((select id from ids where name = 'ida')), 'Kindred'),
  'and the abandoned Book');

select tests.act_as((select id from ids where name = 'ida'));
select public.set_social_sections('{"abandoned": false, "reading": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'))), 2,
  'show_reading off drops open reads'' days, including the manual one');
select ok((select bool_and(e -> 'book' ->> 'title' = 'Emma')
             from jsonb_array_elements(public.member_reading_log((select id from ids where name = 'ida'))) e),
  'only the finished Book remains');

select tests.act_as((select id from ids where name = 'ida'));
select public.set_social_sections('{"progress": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(public.member_reading_log((select id from ids where name = 'ida')), null::jsonb,
  'show_progress off answers null, not an empty array');
select tests.act_as((select id from ids where name = 'ida'));
select public.set_social_sections('{"progress": true, "reading": true, "finished": true, "abandoned": true}');
select tests.act_as((select id from ids where name = 'ben'));
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'))), 7,
  'all switches back on: the default log is whole again');

-- --------------------------------------------------------------- visibility gates

select is(public.member_reading_log((select id from ids where name = 'empty')), '[]'::jsonb,
  'a visible member with no progress days is an empty array');
select is(public.member_reading_log(gen_random_uuid()), null::jsonb, 'an unknown member is null');
select is(public.member_reading_log((select id from ids where name = 'priv')) -> 0 -> 'book' ->> 'title', 'Priv Book',
  'an accepted follower sees a private member''s log');
select is(public.member_reading_log((select id from ids where name = 'priv')) -> 0 -> 'total', '250'::jsonb,
  'with its total');

select tests.act_as((select id from ids where name = 'cy'));
select is(public.member_reading_log((select id from ids where name = 'priv')), null::jsonb,
  'a stranger gets null for a private member''s log');
select is(jsonb_typeof(public.member_reading_log((select id from ids where name = 'ida'))), 'array',
  'but sees a public member''s log');

select tests.act_as((select id from ids where name = 'zack'));
select is(public.member_reading_log((select id from ids where name = 'ida')), null::jsonb,
  'a member blocked by the owner gets null');

select tests.act_as((select id from ids where name = 'ida'));
select is(public.member_reading_log((select id from ids where name = 'ida')), null::jsonb,
  'the owner asking for her own log gets null (reachable excludes self)');

-- --------------------------------------------------------------- caps (default 60, max 100)

select tests.act_as((select id from ids where name = 'ben'));
-- Add 120 more in-window rows: 15 open Books x 8 days.
reset role;
do $$
declare
  v_ida uuid := (select id from ids where name = 'ida');
  v_book uuid;
  v_entry uuid;
  v_session uuid;
  i int;
  j int;
begin
  for i in 1..15 loop
    insert into public.books (title, authors, source, apple_id, page_count)
    values ('Bulk ' || i, array['An Author'], 'apple', (9720000100 + i)::text, 200)
    returning id into v_book;
    insert into public.library_entries (member_id, book_id, status)
    values (v_ida, v_book, 'reading') returning id into v_entry;
    insert into public.reading_sessions (entry_id, started_on, outcome, progress_page, progress_updated_at)
    values (v_entry, current_date - 7, null, 10, now()) returning id into v_session;
    for j in 0..7 loop
      insert into public.reading_progress_days (session_id, day, start_page, end_page)
      values (v_session, current_date - j, 0, j + 1);
    end loop;
  end loop;
end;
$$;
select tests.act_as((select id from ids where name = 'ben'));

select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'))), 60,
  'the default limit caps the log at 60 rows');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 7, null)), 60,
  'a null limit is 60');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 7, 500)), 100,
  'a limit above 100 is 100');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 7, 0)), 1,
  'a limit below 1 is 1');
select is(jsonb_array_length(public.member_reading_log((select id from ids where name = 'ida'), 7, 1)), 1,
  'a limit of 1 returns one row');

-- --------------------------------------------------------------- signed out

select tests.act_anon();
select throws_ok($$ select public.member_reading_log(gen_random_uuid()) $$, '42501', null,
  'anon cannot execute member_reading_log');

reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.member_reading_log(gen_random_uuid()) $$, '42501', 'not_signed_in',
  'an authenticated caller without a subject is refused');

select * from finish();
rollback;
