-- Her own page count when adding a Book as Finished (owner request):
--   supabase test db
--
-- add_to_library takes an optional p_page_count and stores it as
-- library_entries.page_count_override in the same call as the entry and its
-- first read. A count equal to the edition's books.page_count is stored as no
-- override; a count outside 1 … 99999 is progress_invalid; a count with any
-- other Status is session_invalid (only a finished read exposes it). The old
-- 7-argument call keeps working through the default, and sync_write passes the
-- count through for a queued add. add_manual_book keeps taking the Manual
-- book's own p_page_count as its edition count (no extra override argument).
-- Every assertion acts as a signed-in member through `request.jwt.claims` and
-- asks about the rows this test made.

begin;
select plan(31);

create schema if not exists tests;

-- ------------------------------------------------------------------ fixtures

insert into public.invite_codes (code, label, max_uses) values ('T-ADDCOUNT', 'add page count test', 5);

create or replace function tests.member(p_email text)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, '{"invite_code":"T-ADDCOUNT"}'::jsonb, now(), now(), now());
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

select tests.member('ida@addcount.test') as ida_id \gset
select ((now() at time zone 'utc')::date - 1)::date as yesterday \gset

grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.act_as(:'ida_id');

-- ------------------------------------------------- the Catalogue: finished with a count

select lives_ok(
  $$ select public.add_to_library(
       '{"title":"Piranesi","source":"apple","apple_id":"990000070001","page_count":300}',
       'finished', current_date - 9, current_date - 2, 16, 'A house of tides.',
       false, 320) $$,
  'a finished add may carry her own page count');

select results_eq(
  $$ select e.page_count_override, b.page_count, e.status::text
       from public.library_entries e join public.books b on b.id = e.book_id
      where b.apple_id = '990000070001' $$,
  $$ values (320, 300, 'finished'::text) $$,
  'it is her entry''s override, the edition keeps its own count');

select results_eq(
  $$ select s.started_on, s.ended_on, s.outcome::text, s.rating, s.review
       from public.reading_sessions s
       join public.library_entries e on e.id = s.entry_id
       join public.books b on b.id = e.book_id
      where b.apple_id = '990000070001' $$,
  $$ values (current_date - 9, current_date - 2, 'finished', 16::smallint, 'A house of tides.') $$,
  'and the read keeps its days, Rating and review');

select lives_ok(
  $$ select public.add_to_library(
       '{"title":"Equal","source":"apple","apple_id":"990000070002","page_count":300}',
       'finished', null, current_date, null, null, false, 300) $$,
  'a count equal to the edition''s is accepted');

select is(
  (select e.page_count_override from public.library_entries e join public.books b on b.id = e.book_id
    where b.apple_id = '990000070002'),
  null::integer,
  'and stored as no override');

select lives_ok(
  $$ select public.add_to_library(
       p_book => '{"title":"Old call","source":"apple","apple_id":"990000070003","page_count":300}'::jsonb,
       p_status => 'finished', p_ended_on => current_date) $$,
  'an older 7-named-argument call still works');

select is(
  (select e.page_count_override from public.library_entries e join public.books b on b.id = e.book_id
    where b.apple_id = '990000070003'),
  null::integer,
  'and leaves the count following the edition');

select lives_ok(
  $$ select public.add_to_library(
       '{"title":"No edition count","source":"apple","apple_id":"990000070004"}',
       'finished', null, current_date, null, null, false, 222) $$,
  'a Book without an edition count can take her count');

select results_eq(
  $$ select e.page_count_override, b.page_count
       from public.library_entries e join public.books b on b.id = e.book_id
      where b.apple_id = '990000070004' $$,
  $$ values (222, null::integer) $$,
  'as her override, with no edition count underneath');

-- ------------------------------------------------------- the Catalogue: refusals

select throws_ok(
  $$ select public.add_to_library(
       '{"title":"Zero","source":"apple","apple_id":"990000070010","page_count":300}',
       'finished', null, current_date, null, null, false, 0) $$,
  '22023', 'progress_invalid', 'a page count of zero is refused');
select throws_ok(
  $$ select public.add_to_library(
       '{"title":"Huge","source":"apple","apple_id":"990000070011","page_count":300}',
       'finished', null, current_date, null, null, false, 100000) $$,
  '22023', 'progress_invalid', 'a page count over 99999 is refused');
select throws_ok(
  $$ select public.add_to_library(
       '{"title":"Reading with count","source":"apple","apple_id":"990000070012","page_count":300}',
       'reading', current_date, null, null, null, false, 220) $$,
  '22023', 'session_invalid', 'Currently reading cannot take a finished-read page count');
select throws_ok(
  $$ select public.add_to_library(
       '{"title":"Want with count","source":"apple","apple_id":"990000070013","page_count":300}',
       'want_to_read', null, null, null, null, false, 220) $$,
  '22023', 'session_invalid', 'nor can Want to read');
select is_empty(
  $$ select 1 from public.books where apple_id::bigint between 990000070010 and 990000070013 $$,
  'and the refused calls left no Catalogue Book behind');
select is_empty(
  $$ select 1 from public.library_entries e join public.books b on b.id = e.book_id
      where b.apple_id::bigint between 990000070010 and 990000070013 $$,
  'nor an entry');

-- ---------------------------------------------------------------- the grants

select ok(
  has_function_privilege('authenticated',
    'public.add_to_library(jsonb, public.entry_status, date, date, integer, text, boolean, integer)', 'execute'),
  'a signed-in member may call the 8-argument function');
select ok(
  not has_function_privilege('anon',
    'public.add_to_library(jsonb, public.entry_status, date, date, integer, text, boolean, integer)', 'execute'),
  'the anon role may not');
select ok(
  not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'add_to_library' and p.pronargs = 7),
  'the old 7-argument signature is gone (calls resolve to the new one through the default)');

-- ---------------------------------------------------------------- sync_write

select gen_random_uuid() as queued_req \gset
select gen_random_uuid() as equal_req \gset
select gen_random_uuid() as bad_req \gset

select lives_ok(
  format($$ select public.sync_write(%L, 'add_to_library',
    '{"p_book":{"title":"Queued","source":"apple","apple_id":"990000070020","page_count":300},"p_status":"finished","p_ended_on":"%s","p_page_count":333}') $$,
    :'queued_req', current_date),
  'a queued finished add with a page count is applied');

select results_eq(
  $$ select e.page_count_override, b.page_count, e.status::text
       from public.library_entries e join public.books b on b.id = e.book_id
      where b.apple_id = '990000070020' $$,
  $$ values (333, 300, 'finished'::text) $$,
  'and sync_write passes her count through');

select is(
  (public.sync_write(
    :'queued_req', 'add_to_library',
    jsonb_build_object('p_book', jsonb_build_object('title', 'Queued', 'source', 'apple', 'apple_id', '990000070020', 'page_count', 300),
                       'p_status', 'finished', 'p_ended_on', current_date, 'p_page_count', 333)) ->> 'replayed')::boolean,
  true, 'sent again, it is a replay');
select is(
  (select count(*)::integer from public.library_entries e join public.books b on b.id = e.book_id
    where b.apple_id = '990000070020'),
  1, 'and adds only one entry');

select lives_ok(
  format($$ select public.sync_write(%L, 'add_to_library',
    '{"p_book":{"title":"Queued equal","source":"apple","apple_id":"990000070021","page_count":300},"p_status":"finished","p_ended_on":"%s","p_page_count":300}') $$,
    :'equal_req', current_date),
  'a queued count equal to the edition is applied');

select is(
  (select e.page_count_override from public.library_entries e join public.books b on b.id = e.book_id
    where b.apple_id = '990000070021'),
  null::integer, 'and stored as no override');

select throws_ok(
  format($$ select public.sync_write(%L, 'add_to_library',
    '{"p_book":{"title":"Queued zero","source":"apple","apple_id":"990000070022","page_count":300},"p_status":"finished","p_ended_on":"%s","p_page_count":0}') $$,
    :'bad_req', current_date),
  '22023', 'progress_invalid', 'a queued count of zero is refused');
select throws_ok(
  format($$ select public.sync_write(%L, 'add_to_library',
    '{"p_book":{"title":"Queued reading","source":"apple","apple_id":"990000070023","page_count":300},"p_status":"reading","p_started_on":"%s","p_page_count":220}') $$,
    :'bad_req', current_date),
  '22023', 'session_invalid', 'a queued count on Currently reading is refused');
select is_empty(
  $$ select 1 from public.books where apple_id::bigint between 990000070022 and 990000070023 $$,
  'and the refused queued calls left nothing behind');

-- -------------------------------------------------------------- Manual books

select lives_ok(
  $$ select public.add_manual_book('Manual counted', array['Ida'], null, 312, 'finished', null, current_date) $$,
  'a finished Manual book still takes its Pages field as the edition count');

select results_eq(
  $$ select b.page_count, e.page_count_override
       from public.books b join public.library_entries e on e.book_id = b.id
      where b.title = 'Manual counted' $$,
  $$ values (312, null::integer) $$,
  'the total is the Manual book''s own count, without an override');

select lives_ok(
  $$ select public.add_manual_book('Manual uncounted', array['Ida'], null, null, 'finished', null, current_date) $$,
  'and a finished Manual book without Pages has no count');

select results_eq(
  $$ select b.page_count, e.page_count_override
       from public.books b join public.library_entries e on e.book_id = b.id
      where b.title = 'Manual uncounted' $$,
  $$ values (null::integer, null::integer) $$,
  'as before');

select * from finish();
rollback;
