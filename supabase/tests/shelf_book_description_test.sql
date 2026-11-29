-- A friend's shelf shows a Book's back (20261129010000_shelf_book_description.sql):
--   supabase test db
--
-- `private.reading_page_book_json` (the Book JSON of every social answer — feed,
-- member_profile, member_finished via `social_book_json`, the public reading page)
-- carries the blurb, gated by `private.description_shown` exactly as the record's
-- own copy gates it: only once the catalogue check has read the Book at its source.
-- An unchecked Book hands out no description; a Book that is not shown stays
-- `unverified` with nothing at all.

begin;
select plan(9);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-SHELF-DESC-1', 'shelf description test', 10);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SHELF-DESC-1', 'name', p_name)), now(), now(), now());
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

create or replace function tests.snap(p_title text)
returns jsonb language sql as $$
  select jsonb_build_object('title', p_title, 'authors', jsonb_build_array('An Author'), 'source', 'apple',
                            'apple_id', (9800000000 + floor(random() * 99999999))::bigint::text)
$$;

create or replace function tests.finished(p_title text, p_ended date)
returns uuid language plpgsql as $$
declare v_entry uuid;
begin
  v_entry := (public.add_to_library(tests.snap(p_title), 'reading', p_ended - 3)).id;
  perform public.finish_reading(v_entry, p_ended, 16, null);
  return v_entry;
end;
$$;

-- The Book behind one of this test's entries, by the entry's title.
create or replace function tests.book_of(p_title text)
returns uuid language sql security definer as $$
  select b.id from public.books b where b.title = p_title order by b.created_at desc limit 1
$$;

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

create temporary table ids (name text primary key, id uuid) on commit drop;
grant all on ids to authenticated, anon;

update private.social_config set settle_window = interval '0';

insert into ids values
  ('ada', tests.member('ada@shelf-desc.pgtap.test', 'Ada')),
  ('ben', tests.member('ben@shelf-desc.pgtap.test', 'Ben'));

-- Ada has three finished Books: one checked with a blurb, one unchecked with a
-- legacy blurb, one the check failed on.
select tests.act_as((select id from ids where name = 'ada'));
insert into ids values
  ('e_checked', tests.finished('Checked Book', date '2026-02-01')),
  ('e_open', tests.finished('Open Book', date '2026-02-02')),
  ('e_failed', tests.finished('Failed Book', date '2026-02-03'));

reset role;

-- The blurbs, as the catalogue check's save would leave them.
update public.books set description = 'Blurb of Checked Book', checked_at = now() where id = tests.book_of('Checked Book');
update public.books set description = 'Blurb of Open Book' where id = tests.book_of('Open Book');
update public.books set description = 'Blurb of Failed Book', checked_at = now(), check_failed = true where id = tests.book_of('Failed Book');

-- Ben follows her; her account stays private, so only he sees her.
insert into public.follows (follower_id, followee_id, accepted_at) values
  ((select id from ids where name = 'ben'), (select id from ids where name = 'ada'), now());

-- ------------------------------------------------------- what her follower reads
select tests.act_as((select id from ids where name = 'ben'));

select is(
  (select item -> 'book' ->> 'description' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Checked Book'),
  'Blurb of Checked Book',
  'a checked Book hands its description to her follower (the back Regal draws)');

select is(
  (select item -> 'book' ->> 'description' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Open Book'),
  null,
  'an unchecked Book hands no description (description_shown withholds it)');

select is(
  (select count(*)::int from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Failed Book'),
  0,
  'a Book the check failed on is not shown to a follower at all');

select is(
  (select item -> 'book' ->> 'description' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where (item -> 'book' ->> 'unverified')::boolean is true),
  null,
  'and the unverified row carries no description either');

-- ------------------------------------------------------- the shared Book JSON
-- Superuser again: the private functions are revoked from every role.
reset role;

select is(
  (select private.reading_page_book_json(b) ->> 'description' from public.books b where b.id = tests.book_of('Checked Book')),
  'Blurb of Checked Book',
  'reading_page_book_json carries the blurb of a checked Book');

select is(
  (select private.reading_page_book_json(b) ->> 'description' from public.books b where b.id = tests.book_of('Open Book')),
  null,
  'and withholds it while the Book is unchecked');

select is(
  (select private.reading_page_book_json(b) ->> 'title' from public.books b where b.id = tests.book_of('Checked Book')),
  'Checked Book',
  'the gated blurb changes nothing else: the title still comes through');

select is(
  (select private.social_book_json(b) ->> 'description' from public.books b where b.id = tests.book_of('Checked Book')),
  'Blurb of Checked Book',
  'social_book_json (feed, profile, member_finished) carries it too');

select is(
  (select (private.social_book_json(b) ->> 'manual')::boolean from public.books b where b.id = tests.book_of('Checked Book')),
  false,
  'and still marks whose making it is');

select * from finish();
rollback;
