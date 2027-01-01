-- Friends social, D3 follow-up: public.member_reading_log includes finished reads on their finish day.
--   supabase test db
--
-- A finished session whose ended_on falls in the window and has no reading_progress_days row that
-- day contributes a finish-event row on ended_on (zero movement, start = end; stored final progress
-- else latest progress day else no end), marked finished: true. Progress days of finished sessions
-- stay and are marked finished: true; open/abandoned rows are false. Same-day progress rows are not
-- duplicated. DNF finish days are out of scope. Assertions ask about rows this test made.

begin;
select plan(61);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-SOCIAL-LOG-FIN', 'social reading log finished test', 20);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SOCIAL-LOG-FIN', 'name', p_name)), now(), now(), now());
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

create or replace function tests.log_row(p_log jsonb, p_title text, p_day date default null)
returns jsonb language sql as $$
  select e from jsonb_array_elements(coalesce(p_log, '[]')) e
   where e -> 'book' ->> 'title' = p_title
     and (p_day is null or (e ->> 'day')::date = p_day)
   limit 1;
$$;
create or replace function tests.log_has(p_log jsonb, p_title text)
returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(coalesce(p_log, '[]')) e
                  where e -> 'book' ->> 'title' = p_title);
$$;
create or replace function tests.log_day_titles(p_log jsonb, p_day date)
returns text[] language sql as $$
  select coalesce(array_agg(e -> 'book' ->> 'title' order by ord), '{}')
    from jsonb_array_elements(coalesce(p_log, '[]')) with ordinality x(e, ord)
   where (e ->> 'day')::date = p_day;
$$;
create or replace function tests.key_names(p_obj jsonb)
returns text[] language sql as $$
  select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(p_obj) k
$$;

grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

create temporary table ids (name text primary key, id uuid) on commit drop;
grant all on ids to authenticated;
insert into ids values
  ('ana', tests.member('ana@logfin.pgtap.test', 'Ana')),
  ('ida', tests.member('ida@logfin.pgtap.test', 'Ida'));

select (select id from ids where name = 'ana') as ana, (select id from ids where name = 'ida') as ida \gset

-- --------------------------------------------------------------- fixtures

select gen_random_uuid() as page_book \gset
select gen_random_uuid() as percent_book \gset
select gen_random_uuid() as latest_book \gset
select gen_random_uuid() as noprogress_book \gset
select gen_random_uuid() as sameday_book \gset
select gen_random_uuid() as hidden_book \gset
select gen_random_uuid() as old_book \gset
select gen_random_uuid() as dnf_book \gset
insert into public.books (id, title, authors, source, apple_id, page_count) values
  (:'page_book',       'Page Finish',        array['An Author'], 'apple', '9730000001', 300),
  (:'percent_book',    'Percent Finish',     array['An Author'], 'apple', '9730000002', 400),
  (:'latest_book',     'Latest Day Finish',  array['An Author'], 'apple', '9730000003', 200),
  (:'noprogress_book', 'No Progress Finish', array['An Author'], 'apple', '9730000004', null),
  (:'sameday_book',    'Same Day Finish',    array['An Author'], 'apple', '9730000005', 300),
  (:'hidden_book',     'Hidden Finish',      array['An Author'], 'apple', '9730000006', 300),
  (:'old_book',        'Old Finish',         array['An Author'], 'apple', '9730000007', 300),
  (:'dnf_book',        'DNF Day',            array['An Author'], 'apple', '9730000008', 300);

select gen_random_uuid() as page_entry \gset
select gen_random_uuid() as percent_entry \gset
select gen_random_uuid() as latest_entry \gset
select gen_random_uuid() as noprogress_entry \gset
select gen_random_uuid() as sameday_entry \gset
select gen_random_uuid() as hidden_entry \gset
select gen_random_uuid() as old_entry \gset
select gen_random_uuid() as dnf_entry \gset
insert into public.library_entries (id, member_id, book_id, status, hidden, page_count_override) values
  (:'page_entry',       :'ida', :'page_book',       'reading', false, 320),
  (:'percent_entry',    :'ida', :'percent_book',    'reading', false, null),
  (:'latest_entry',     :'ida', :'latest_book',     'reading', false, null),
  (:'noprogress_entry', :'ida', :'noprogress_book', 'reading', false, null),
  (:'sameday_entry',    :'ida', :'sameday_book',    'reading', false, null),
  (:'hidden_entry',     :'ida', :'hidden_book',     'reading', true,  null),
  (:'old_entry',        :'ida', :'old_book',        'reading', false, null),
  (:'dnf_entry',        :'ida', :'dnf_book',        'reading', false, null);

select gen_random_uuid() as page_s \gset
select gen_random_uuid() as percent_s \gset
select gen_random_uuid() as latest_s \gset
select gen_random_uuid() as noprogress_s \gset
select gen_random_uuid() as sameday_s \gset
select gen_random_uuid() as hidden_s \gset
select gen_random_uuid() as old_s \gset
select gen_random_uuid() as dnf_s \gset
insert into public.reading_sessions
  (id, entry_id, started_on, ended_on, outcome, abandon_reason, review, progress_page, progress_percent, progress_updated_at) values
  (:'page_s',       :'page_entry',       current_date - 5, current_date,    'finished',  null,    'Secret review text', 135, null, now()),
  (:'percent_s',    :'percent_entry',    current_date - 4, current_date,    'finished',  null,    null,                 null, 75,  now()),
  (:'latest_s',     :'latest_entry',     current_date - 5, current_date - 1, 'finished',  null,    null,                 null, null, null),
  (:'noprogress_s', :'noprogress_entry', current_date - 5, current_date - 2, 'finished',  null,    null,                 null, null, null),
  (:'sameday_s',    :'sameday_entry',    current_date - 5, current_date - 3, 'finished',  null,    null,                 280, null, now()),
  (:'hidden_s',     :'hidden_entry',     current_date - 3, current_date,    'finished',  null,    null,                 40,  null, now()),
  (:'old_s',        :'old_entry',        current_date - 12, current_date - 8, 'finished', null,    null,                 50,  null, now()),
  (:'dnf_s',        :'dnf_entry',        current_date - 4, current_date,    'abandoned', 'Bored', null,                 null, null, null);

insert into public.reading_progress_days (session_id, day, start_page, end_page, start_percent, end_percent) values
  (:'page_s',    current_date - 2, 80,  100, null, null),
  (:'page_s',    current_date - 1, 100, 120, null, null),
  (:'latest_s',  current_date - 3, 80,  120, null, null),
  (:'latest_s',  current_date - 2, 120, 150, null, null),
  (:'sameday_s', current_date - 3, 200, 280, null, null),
  (:'dnf_s',     current_date - 2, 10,  40,  null, null);

-- --------------------------------------------------------------- default log

select tests.act_as(:'ana');
create temporary table base (body jsonb);
grant all on base to authenticated;
insert into base select public.member_reading_log(:'ida');

select is(jsonb_typeof((select body from base)), 'array', 'the log is a JSON array');
select is(jsonb_array_length((select body from base)), 10,
  'the default window holds progress days and finish events (10 rows)');

select is(tests.key_names(tests.log_row((select body from base), 'Page Finish', current_date)),
  array['book','day','endPage','endPercent','finished','startPage','startPercent','total'],
  'a finish-event row has exactly the contract keys including finished');
select is(tests.log_row((select body from base), 'Page Finish', current_date) -> 'finished', 'true'::jsonb,
  'a later finish day with no progress row returns a finish event marked finished');
select is(tests.log_row((select body from base), 'Page Finish', current_date) -> 'startPage', '135'::jsonb,
  'the finish event starts at the stored final progress');
select is(tests.log_row((select body from base), 'Page Finish', current_date) -> 'endPage', '135'::jsonb,
  'the finish event ends at the stored final progress (zero movement)');
select is(tests.log_row((select body from base), 'Page Finish', current_date) -> 'startPercent', 'null'::jsonb,
  'a page finish event has null startPercent');
select is(tests.log_row((select body from base), 'Page Finish', current_date) -> 'endPercent', 'null'::jsonb,
  'a page finish event has null endPercent');
select is(tests.log_row((select body from base), 'Page Finish', current_date) -> 'total', '320'::jsonb,
  'the finish event carries the effective total (page_count_override)');

select is(tests.log_row((select body from base), 'Page Finish', current_date - 1) -> 'endPage', '120'::jsonb,
  'the finished read keeps its earlier progress days');
select is(tests.log_row((select body from base), 'Page Finish', current_date - 1) -> 'finished', 'true'::jsonb,
  'a progress day of a finished read is marked finished');
select is(tests.log_row((select body from base), 'Page Finish', current_date - 2) -> 'finished', 'true'::jsonb,
  'all progress days of a finished read are marked finished');

select is(tests.log_row((select body from base), 'Percent Finish', current_date) -> 'endPercent', '75'::jsonb,
  'a percent finish event ends at the stored final percent');
select is(tests.log_row((select body from base), 'Percent Finish', current_date) -> 'startPercent', '75'::jsonb,
  'a percent finish event starts at the stored final percent');
select is(tests.log_row((select body from base), 'Percent Finish', current_date) -> 'startPage', 'null'::jsonb,
  'a percent finish event has null startPage');
select is(tests.log_row((select body from base), 'Percent Finish', current_date) -> 'endPage', 'null'::jsonb,
  'a percent finish event has null endPage');
select is(tests.log_row((select body from base), 'Percent Finish', current_date) -> 'total', '400'::jsonb,
  'a percent finish event carries the book total');
select is(tests.log_row((select body from base), 'Percent Finish', current_date) -> 'finished', 'true'::jsonb,
  'a percent finish event is finished');

select is(tests.log_row((select body from base), 'Latest Day Finish', current_date - 1) -> 'endPage', '150'::jsonb,
  'without stored progress a finish event uses the latest progress day end');
select is(tests.log_row((select body from base), 'Latest Day Finish', current_date - 1) -> 'startPage', '150'::jsonb,
  'and starts at that latest end (zero movement)');
select is(tests.log_row((select body from base), 'Latest Day Finish', current_date - 1) -> 'finished', 'true'::jsonb,
  'the fallback finish event is marked finished');
select is(tests.log_row((select body from base), 'Latest Day Finish', current_date - 2) -> 'endPage', '150'::jsonb,
  'and its progress days remain in the log');

select is(tests.log_row((select body from base), 'No Progress Finish', current_date - 2) -> 'endPage', 'null'::jsonb,
  'without stored progress or any day the finish event has no end');
select is(tests.log_row((select body from base), 'No Progress Finish', current_date - 2) -> 'startPage', 'null'::jsonb,
  'and no start');
select is(tests.log_row((select body from base), 'No Progress Finish', current_date - 2) -> 'endPercent', 'null'::jsonb,
  'and null endPercent');
select is(tests.log_row((select body from base), 'No Progress Finish', current_date - 2) -> 'startPercent', 'null'::jsonb,
  'and null startPercent');
select is(tests.log_row((select body from base), 'No Progress Finish', current_date - 2) -> 'total', 'null'::jsonb,
  'and null total when the book has no page count');
select is(tests.log_row((select body from base), 'No Progress Finish', current_date - 2) -> 'finished', 'true'::jsonb,
  'a finish event without progress is still finished');

select is((select count(*)::int from jsonb_array_elements((select body from base)) e
            where e -> 'book' ->> 'title' = 'Same Day Finish'
              and (e ->> 'day')::date = current_date - 3), 1,
  'a same-day progress row is not duplicated by a finish event');
select is(tests.log_row((select body from base), 'Same Day Finish', current_date - 3) -> 'startPage', '200'::jsonb,
  'the same-day progress row keeps its movement start');
select is(tests.log_row((select body from base), 'Same Day Finish', current_date - 3) -> 'endPage', '280'::jsonb,
  'and its movement end');
select is(tests.log_row((select body from base), 'Same Day Finish', current_date - 3) -> 'finished', 'true'::jsonb,
  'and is marked finished');

select ok(not tests.log_has((select body from base), 'Hidden Finish'),
  'a hidden entry''s finish event is excluded');
select ok(not tests.log_has((select body from base), 'Old Finish'),
  'a finish outside the seven-day window is excluded');
select ok(not tests.log_has((select body from base), 'DNF Day') or
          tests.log_row((select body from base), 'DNF Day', current_date) is null,
  'an abandoned read adds no finish event on its ended_on');
select is(tests.log_row((select body from base), 'DNF Day', current_date - 2) -> 'finished', 'false'::jsonb,
  'a DNF progress day is not finished');
select is(tests.log_row((select body from base), 'DNF Day', current_date - 2) -> 'startPage', '10'::jsonb,
  'a DNF progress day keeps its start');
select is(tests.log_row((select body from base), 'DNF Day', current_date - 2) -> 'endPage', '40'::jsonb,
  'a DNF progress day keeps its end');

select ok((
  with rows as (select (e ->> 'day')::date as day, row_number() over () as rn
                  from jsonb_array_elements((select body from base)) e)
  select not exists (select 1 from rows a join rows b on b.rn = a.rn + 1 where b.day > a.day)),
  'rows are ordered newest day first');
select is(tests.log_day_titles((select body from base), current_date),
  array(select title from (values
    ('Page Finish', :'page_s'::uuid),
    ('Percent Finish', :'percent_s'::uuid)) v(title, sid) order by sid desc),
  'same-day finish rows are ordered by session id descending');
select is(tests.log_day_titles((select body from base), current_date - 2),
  array(select title from (values
    ('Page Finish', :'page_s'::uuid),
    ('Latest Day Finish', :'latest_s'::uuid),
    ('No Progress Finish', :'noprogress_s'::uuid),
    ('DNF Day', :'dnf_s'::uuid)) v(title, sid) order by sid desc),
  'mixed finish and progress rows on a day follow session id descending');

select ok(position(:'page_s' in (select body::text from base)) = 0
          and position(:'page_entry' in (select body::text from base)) = 0
          and position(:'old_s' in (select body::text from base)) = 0,
  'no session or entry id leaks');
select ok(position('Secret review text' in (select body::text from base)) = 0
          and position('Bored' in (select body::text from base)) = 0
          and position('progress_updated_at' in (select body::text from base)) = 0,
  'no review text, DNF reason or timestamp leaks');
select ok(position('"outcome"' in (select body::text from base)) = 0
          and position('"session_id"' in (select body::text from base)) = 0
          and position('"entry_id"' in (select body::text from base)) = 0,
  'no internal key leaks');

-- --------------------------------------------------------------- switches

select tests.act_as(:'ida');
select public.set_social_sections('{"finished": false}');
reset role;
select tests.act_as(:'ana');
select is(jsonb_array_length(public.member_reading_log(:'ida')), 1,
  'show_finished off drops finished finish events and finished progress days');
select ok(not tests.log_has(public.member_reading_log(:'ida'), 'Page Finish')
          and not tests.log_has(public.member_reading_log(:'ida'), 'Percent Finish')
          and not tests.log_has(public.member_reading_log(:'ida'), 'Latest Day Finish'),
  'no finished finish event or progress row remains');
select is(tests.log_row(public.member_reading_log(:'ida'), 'DNF Day', current_date - 2) -> 'finished', 'false'::jsonb,
  'the DNF progress row still carries finished false');

select tests.act_as(:'ida');
select public.set_social_sections('{"finished": true, "abandoned": false}');
reset role;
select tests.act_as(:'ana');
select is(jsonb_array_length(public.member_reading_log(:'ida')), 9,
  'show_abandoned off drops only the DNF progress day (finish events stay)');
select ok(not tests.log_has(public.member_reading_log(:'ida'), 'DNF Day'),
  'the abandoned read is absent');

select tests.act_as(:'ida');
select public.set_social_sections('{"finished": true, "abandoned": true, "reading": true}');
reset role;
select tests.act_as(:'ana');

-- --------------------------------------------------------------- window and limit

select is(jsonb_array_length(public.member_reading_log(:'ida', 1)), 2,
  'p_days 1 keeps only today''s two finish events');
select ok(tests.log_has(public.member_reading_log(:'ida', 1), 'Page Finish')
          and tests.log_has(public.member_reading_log(:'ida', 1), 'Percent Finish'),
  'today''s finish events are in the p_days 1 window');
select ok(not tests.log_has(public.member_reading_log(:'ida', 1), 'Same Day Finish'),
  'older finish events fall outside p_days 1');
select is(jsonb_array_length(public.member_reading_log(:'ida', 0)), 2,
  'p_days below 1 clamps to 1');
select is(tests.log_row(public.member_reading_log(:'ida', 30), 'Old Finish', current_date - 8) -> 'finished', 'true'::jsonb,
  'p_days 30 includes an older finish event on its ended_on');
select is(tests.log_row(public.member_reading_log(:'ida', 30), 'Old Finish', current_date - 8) -> 'endPage', '50'::jsonb,
  'the older finish event carries its stored final progress');
select ok(not tests.log_has(public.member_reading_log(:'ida', 30), 'Hidden Finish'),
  'the hidden finish event stays out in a wider window');

select is(jsonb_array_length(public.member_reading_log(:'ida', 7, 1)), 1,
  'a limit of 1 returns one row');
select is(public.member_reading_log(:'ida', 7, 1) -> 0 ->> 'day', current_date::text,
  'a limit of 1 starts at the newest day (finish rows count toward the cap)');
select is(public.member_reading_log(:'ida', 7, 1) -> 0 -> 'finished', 'true'::jsonb,
  'the capped newest row is the finish event');
select is(public.member_reading_log(:'ida', 7, 3),
  (select jsonb_agg(e order by ord)
     from jsonb_array_elements(public.member_reading_log(:'ida', 7, 60)) with ordinality x(e, ord)
    where ord <= 3),
  'a smaller limit keeps the first rows of the full log unchanged and in order');
select is(jsonb_array_length(public.member_reading_log(:'ida', 7, 0)), 1,
  'a limit below 1 clamps to 1');

select * from finish();
rollback;
