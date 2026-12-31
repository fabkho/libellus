-- Friends social, D1: show_progress / show_follows settings and member_profile progress
-- (docs/plans/friends-social-progress-follows.md §4.1–4.3, owner defaults on):
--   supabase test db
--
-- Both new switches default on, including for members with no settings row (private.social_of's
-- positional row); the owner writes them through set_social_sections and reads them in
-- sections.progress / sections.follows. member_profile's reading rows carry progress only when
-- show_progress is on: {page, percent, total} with total coalesce(page_count_override, page_count),
-- one unit at a time, null for untracked, no progress days or session ids. follows counts are
-- null when show_follows is off. Hidden entries stay out and the closed shape is unchanged.
-- Assertions ask about rows this test made.

begin;
select plan(46);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-SOCIAL-PROGRESS', 'social progress test', 20);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SOCIAL-PROGRESS', 'name', p_name)), now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.act_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;

create or replace function tests.snap(p_title text, p_pages integer default null)
returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'title', p_title, 'authors', jsonb_build_array('An Author'),
    'source', 'apple', 'apple_id', (9710000000 + floor(random() * 9999999))::bigint::text,
    'page_count', p_pages))
$$;

create or replace function tests.reading_row(p_profile jsonb, p_title text)
returns jsonb language sql as $$
  select e from jsonb_array_elements(coalesce(p_profile -> 'reading', '[]')) e
   where e -> 'book' ->> 'title' = p_title limit 1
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
  ('ada',  tests.member('ada@progress.pgtap.test', 'Ada')),
  ('ben',  tests.member('ben@progress.pgtap.test', 'Ben')),
  ('priv', tests.member('priv@progress.pgtap.test', 'Priv'));

-- ------------------------------------------------------------------ settings columns

select has_column('public', 'social_settings', 'show_progress', 'show_progress exists');
select has_column('public', 'social_settings', 'show_follows', 'show_follows exists');
select is(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'social_settings' and column_name = 'show_progress'),
  'true', 'show_progress defaults on');
select is(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'social_settings' and column_name = 'show_follows'),
  'true', 'show_follows defaults on');

-- private.social_of with no settings row: the positional row must carry the new columns last.
select is((private.social_of((select id from ids where name = 'ada'))).member_id,
  (select id from ids where name = 'ada'), 'social_of fallback keeps the member');
select is((private.social_of((select id from ids where name = 'ada'))).private, false, 'fallback is public');
select is((private.social_of((select id from ids where name = 'ada'))).show_reading, true, 'fallback sections on');
select is((private.social_of((select id from ids where name = 'ada'))).show_progress, true, 'fallback show_progress on');
select is((private.social_of((select id from ids where name = 'ada'))).show_follows, true, 'fallback show_follows on');
select is((private.social_of((select id from ids where name = 'ada'))).follow_token, null, 'fallback has no link yet');

select tests.act_as((select id from ids where name = 'ada'));
select is(public.my_social() -> 'sections' -> 'progress', 'true'::jsonb, 'my_social exposes progress on');
select is(public.my_social() -> 'sections' -> 'follows', 'true'::jsonb, 'my_social exposes follows on');
select is(public.set_social_sections('{"progress": false}') -> 'sections' -> 'progress', 'false'::jsonb,
  'progress can be switched off');
select is(public.set_social_sections('{"progress": false}') -> 'sections' -> 'follows', 'true'::jsonb,
  'follows stays on');
select is(public.set_social_sections('{"follows": false}') -> 'sections' -> 'follows', 'false'::jsonb,
  'follows can be switched off');
select is(public.set_social_sections('{"progress": true, "follows": true}') -> 'sections',
  '{"reading": true, "want": true, "finished": true, "ratings": true, "reviews": true, "abandoned": true, "year": true, "progress": true, "follows": true}'::jsonb,
  'both switches round-trip and the older ones stay');
select throws_ok($$ select public.set_social_sections('{"diary": true}') $$, '22023', 'social_sections_invalid',
  'an unknown section is still refused');
select throws_ok($$ select public.set_social_sections('{"progress": "no"}') $$, '22023', 'social_sections_invalid',
  'a non-boolean progress switch is refused');
select throws_ok($$ select public.set_social_sections('{"follows": 1}') $$, '22023', 'social_sections_invalid',
  'a non-boolean follows switch is refused');

-- ------------------------------------------------------------------ member_profile progress

-- Ada (public): Dune (page, 300), Emma (percent, override 320 over 400), Kindred (untracked, 300),
-- No Total (percent, no page count), Secret (hidden), and a want.
select (public.add_to_library(tests.snap('Dune', 300), 'reading', current_date - 3)).id as dune \gset
select (public.add_to_library(tests.snap('Emma', 400), 'reading', current_date - 3)).id as emma \gset
select (public.add_to_library(tests.snap('Kindred', 300), 'reading', current_date - 3)).id as kindred \gset
select (public.add_to_library(tests.snap('No Total', null), 'reading', current_date - 3)).id as nototal \gset
select (public.add_to_library(tests.snap('Secret', 300), 'reading', current_date - 3)).id as secret \gset
select (public.add_to_library(tests.snap('Want Book', 200), 'want_to_read')).id as want \gset

select public.update_progress(:'dune', 126, null);
select public.update_progress(:'emma', null, null, true, 320);
select public.update_progress(:'emma', null, 40);
select public.update_progress(:'nototal', null, 25);
select public.update_progress(:'secret', 50, null);
select public.set_entry_hidden(:'secret', true);

select tests.act_as((select id from ids where name = 'ben'));
create temporary table prof as select public.member_profile((select id from ids where name = 'ada')) as p;
grant select on prof to authenticated, anon;

select ok((select p ?& array['member','private','state','visible','followsYou','sections','since','counts','follows','reading','want','finished'] from prof),
  'the visible shape keeps every key and adds follows');
select is((select p -> 'sections' -> 'progress' from prof), 'true'::jsonb, 'sections.progress is on by default');
select is((select p -> 'sections' -> 'follows' from prof), 'true'::jsonb, 'sections.follows is on by default');
select is((select p -> 'follows' from prof), '{"following": 0, "followers": 0}'::jsonb,
  'follows counts are numbers when follows is on');
select is((select p -> 'counts' -> 'reading' from prof), '4'::jsonb,
  'reading count excludes the hidden Book');

select is(tests.reading_row((select p from prof), 'Dune') -> 'progress',
  '{"page": 126, "percent": null, "total": 300}'::jsonb, 'a page read reports page, null percent and the book total');
select is(tests.reading_row((select p from prof), 'Emma') -> 'progress',
  '{"page": null, "percent": 40, "total": 320}'::jsonb, 'a percent read reports percent and the override total');
select is(tests.reading_row((select p from prof), 'Kindred') -> 'progress',
  '{"page": null, "percent": null, "total": 300}'::jsonb, 'an untracked read has both values null and the total');
select is(tests.reading_row((select p from prof), 'No Total') -> 'progress',
  '{"page": null, "percent": 25, "total": null}'::jsonb, 'a read without a page count has null total');
select is(tests.key_names(tests.reading_row((select p from prof), 'Dune') -> 'progress'),
  array['page','percent','total'], 'the progress object has exactly page, percent and total');
select ok(tests.reading_row((select p from prof), 'Secret') is null, 'the hidden Book is absent from reading');
select is(tests.reading_row((select p from prof), 'Dune') ->> 'startedOn', (current_date - 3)::text,
  'reading still carries startedOn');
select ok(not (tests.reading_row((select p from prof), 'Dune') ? 'sessionId'), 'reading carries no session id');
select ok(not (tests.reading_row((select p from prof), 'Dune') ? 'days'), 'reading carries no days');
select ok(position('reading_progress_days' in (select p::text from prof)) = 0,
  'the profile never names the progress days table');
select ok(position('progress_updated_at' in (select p::text from prof)) = 0,
  'nor the progress update stamp');

-- show_progress off: the reading list stays, progress becomes null.
select tests.act_as((select id from ids where name = 'ada'));
select public.set_social_sections('{"progress": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(public.member_profile((select id from ids where name = 'ada')) -> 'sections' -> 'progress', 'false'::jsonb,
  'sections.progress says off');
select is(tests.reading_row(public.member_profile((select id from ids where name = 'ada')), 'Dune') -> 'progress',
  'null'::jsonb, 'progress is null when show_progress is off');
select ok(tests.reading_row(public.member_profile((select id from ids where name = 'ada')), 'Dune') -> 'book' ->> 'title' = 'Dune',
  'the book stays on the reading row when progress is off');
select is((select p -> 'counts' -> 'reading' from prof), '4'::jsonb, 'the other sections are unchanged');

-- show_follows off: counts are null, not zero.
select tests.act_as((select id from ids where name = 'ada'));
select public.set_social_sections('{"progress": true, "follows": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(public.member_profile((select id from ids where name = 'ada')) -> 'sections' -> 'follows', 'false'::jsonb,
  'sections.follows says off');
select is(public.member_profile((select id from ids where name = 'ada')) -> 'follows',
  '{"following": null, "followers": null}'::jsonb, 'both follow counts are null when show_follows is off');
select is(tests.reading_row(public.member_profile((select id from ids where name = 'ada')), 'Dune') -> 'progress',
  '{"page": 126, "percent": null, "total": 300}'::jsonb, 'progress still works while follows is off');

-- A private account not followed keeps the closed shape with no new keys.
select tests.act_as((select id from ids where name = 'priv'));
select public.set_private(true);
-- A follow-link visitor is reachable, so she gets the closed card (a stranger gets null).
reset role;
insert into public.follow_link_views (visitor_id, member_id)
values ((select id from ids where name = 'ben'), (select id from ids where name = 'priv'));
select tests.act_as((select id from ids where name = 'ben'));
select is(public.member_profile((select id from ids where name = 'priv')) -> 'visible', 'false'::jsonb,
  'a private stranger sees the closed card');
select is(tests.key_names(public.member_profile((select id from ids where name = 'priv'))),
  array['member','private','state','visible'], 'and only its four keys (no follows or progress)');

-- An unknown UUID is still null; nobody signed in is still refused.
select is(public.member_profile(gen_random_uuid()), null::jsonb, 'an unknown member is null');
select tests.act_anon();
select throws_ok($$ select public.member_profile(gen_random_uuid()) $$, '42501', null,
  'signed out, member_profile is not callable');

select * from finish();
rollback;
