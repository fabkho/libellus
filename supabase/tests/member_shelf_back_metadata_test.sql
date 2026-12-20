-- A friend's shelf prints the rest of a Book's back (20261219010000_member_shelf_back_metadata.sql,
-- 20261220010000_member_shelf_back_fill.sql):
--   supabase test db
--
-- `private.shelf_book_json` — used only by `member_finished`, the friend shelf page's answer —
-- carries the edition's `isbn13`, its source-verified `publisher` and its primary computed
-- `genre` label, besides the shared blurb. The stored ISBN is shown whenever the Book is shown
-- (unchecked and unknown Books included); the publisher stays gated by `description_shown` and
-- `publisher_verified`. A failed Book is not shown and keeps all three back fields null.
-- The shared `reading_page_book_json` (feed, profile preview, recent likes, both-read, public
-- reading page and cards) carries none of those three fields.

begin;
select plan(30);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-SHELF-META-1', 'shelf back metadata test', 10);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SHELF-META-1', 'name', p_name)), now(), now(), now());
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
  ('ada', tests.member('ada@shelf-meta.pgtap.test', 'Ada')),
  ('ben', tests.member('ben@shelf-meta.pgtap.test', 'Ben'));

-- Ada has five finished Books: two checked at their source (one where the source says no
-- publisher, as Apple does, and one where the source names an imprint), one unchecked, one the
-- check missed (`check_unknown`) and one the check failed on. All carry member-sent edition
-- facts; the source check and its provenance decide what a follower sees.
select tests.act_as((select id from ids where name = 'ada'));
insert into ids values
  ('e_checked', tests.finished('Checked Book', date '2026-02-01')),
  ('e_imprint', tests.finished('Imprint Book', date '2026-02-02')),
  ('e_open', tests.finished('Open Book', date '2026-02-03')),
  ('e_unknown', tests.finished('Unknown Book', date '2026-02-04')),
  ('e_failed', tests.finished('Failed Book', date '2026-02-05'));

reset role;

update public.books set publisher = 'Faber & Faber', isbn13 = '9780000000002' where id = tests.book_of('Checked Book');
update public.books set publisher = 'Untrusted Press', isbn13 = '9780000000019' where id = tests.book_of('Imprint Book');
update public.books set publisher = 'Untrusted Press', isbn13 = '9780000000026' where id = tests.book_of('Open Book');
update public.books set publisher = 'Untrusted Press', isbn13 = '9780000000033' where id = tests.book_of('Unknown Book');

-- The real check-save path, not a checked_at write: a source that names no publisher (Apple)
-- cannot make the member's snapshot imprint source-verified.
select is(
  public.catalogue_check_save(tests.book_of('Checked Book'), jsonb_build_object(
    'title', 'Checked Book', 'description', 'Blurb of Checked Book')),
  true,
  'the check-save for Checked Book runs');
select is(
  public.catalogue_check_save(tests.book_of('Imprint Book'), jsonb_build_object(
    'title', 'Imprint Book', 'publisher', 'Penguin Random House')),
  true,
  'the check-save for Imprint Book runs');

select is(
  (select publisher_verified from public.books where id = tests.book_of('Checked Book')),
  false,
  'a source with no publisher leaves the member-sent imprint unverified');
select is(
  (select publisher_verified from public.books where id = tests.book_of('Imprint Book')),
  true,
  'a source publisher marks the imprint verified');
select is(public.catalogue_check_miss(tests.book_of('Unknown Book')), true,
  'the check misses Unknown Book (checked, unknown, no description)');
select is(public.catalogue_check_mismatch(tests.book_of('Failed Book')), true,
  'the check fails Failed Book (mismatch)');
select ok(
  (select checked_at is not null and check_unknown and not check_failed and description is null
     from public.books where id = tests.book_of('Unknown Book')),
  'Unknown Book is checked and unknown, with its stored ISBN kept');
-- Keep stored-looking fields on the failed row to prove the projection withholds them.
update public.books set publisher = 'Untrusted Press', isbn13 = '9780000000040' where id = tests.book_of('Failed Book');

-- Two computed genres: the first ranked is the shelf category.
insert into public.book_genres (book_id, genre_id, rank, source, confidence, map_version) values
  (tests.book_of('Checked Book'), 'sci-fi', 1, 'wikidata', 1, 1),
  (tests.book_of('Checked Book'), 'fantasy', 2, 'apple', 0.9, 1),
  (tests.book_of('Open Book'), 'horror', 1, 'wikidata', 1, 1),
  (tests.book_of('Failed Book'), 'fantasy', 1, 'wikidata', 1, 1);

-- Ben follows her; her account stays private, so only he sees her.
insert into public.follows (follower_id, followee_id, accepted_at) values
  ((select id from ids where name = 'ben'), (select id from ids where name = 'ada'), now());

-- ------------------------------------------------------- what her follower reads
select tests.act_as((select id from ids where name = 'ben'));

select is(
  (select item -> 'book' ->> 'isbn13' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Checked Book'),
  '9780000000002',
  'a checked Book hands its ISBN-13 to her follower (the back''s barcode)');

select is(
  (select item -> 'book' ->> 'publisher' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Checked Book'),
  null,
  'the member-sent publisher stays off her follower''s shelf when the source named none');

select is(
  (select item -> 'book' ->> 'description' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Checked Book'),
  'Blurb of Checked Book',
  'the source-checked blurb is on the shelf');

select is(
  (select item -> 'book' ->> 'genre' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Checked Book'),
  'Science fiction',
  'and its first-ranked computed genre label (the shelf category)');

select is(
  (select item -> 'book' ->> 'publisher' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Imprint Book'),
  'Penguin Random House',
  'a source-verified imprint reaches her follower');

select is(
  (select item -> 'book' ->> 'genre' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Open Book'),
  'Horror',
  'genre is server-computed and reaches a follower even before the source check');

select is(
  (select item -> 'book' ->> 'isbn13' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Open Book'),
  '9780000000026',
  'an unchecked Book hands its stored ISBN-13 to her follower (book_shown, not description_shown)');

select is(
  (select item -> 'book' ->> 'publisher' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Open Book'),
  null,
  'and no publisher either');

select is(
  (select item -> 'book' ->> 'isbn13' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Unknown Book'),
  '9780000000033',
  'a check_unknown Book still hands its stored ISBN-13 to her follower');

select is(
  (select item -> 'book' ->> 'description' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Unknown Book'),
  null,
  'but its description stays withheld');

select is(
  (select item -> 'book' ->> 'publisher' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'title' = 'Unknown Book'),
  null,
  'and its member-sent publisher stays withheld');

select is(
  (select item -> 'book' ->> 'isbn13' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'id' = tests.book_of('Failed Book')::text),
  null,
  'a failed Book''s stored ISBN-13 stays off her follower''s shelf');

select is(
  (select item -> 'book' ->> 'publisher' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'id' = tests.book_of('Failed Book')::text),
  null,
  'so does its publisher');

select is(
  (select item -> 'book' ->> 'genre' from jsonb_array_elements(public.member_finished((select id from ids where name = 'ada')) -> 'items') item
   where item -> 'book' ->> 'id' = tests.book_of('Failed Book')::text),
  null,
  'and its computed genre');

-- The profile preview uses the shared Book JSON: it must not gain the shelf-only fields.
select ok(
  not ((select item -> 'book' from jsonb_array_elements(public.member_profile((select id from ids where name = 'ada')) -> 'finished') item
        where item -> 'book' ->> 'title' = 'Checked Book') ? 'isbn13'),
  'member_profile''s finished Book has no shelf ISBN key');
select ok(
  not ((select item -> 'book' from jsonb_array_elements(public.member_profile((select id from ids where name = 'ada')) -> 'finished') item
        where item -> 'book' ->> 'title' = 'Checked Book') ? 'publisher'),
  'and no shelf publisher key');
select ok(
  not ((select item -> 'book' from jsonb_array_elements(public.member_profile((select id from ids where name = 'ada')) -> 'finished') item
        where item -> 'book' ->> 'title' = 'Checked Book') ? 'genre'),
  'and no shelf genre key');

-- ------------------------------------------------------- the shared Book JSON stays lean
reset role;

select ok(
  not (private.reading_page_book_json((select b from public.books b where b.id = tests.book_of('Checked Book'))) ? 'isbn13'),
  'reading_page_book_json carries no ISBN (shared feed, reading page, cards)');
select ok(
  not (private.reading_page_book_json((select b from public.books b where b.id = tests.book_of('Checked Book'))) ? 'publisher'),
  'and no publisher');
select ok(
  not (private.reading_page_book_json((select b from public.books b where b.id = tests.book_of('Checked Book'))) ? 'genre'),
  'and no genre');
select is(
  (select private.shelf_book_json(b) ->> 'publisher' from public.books b where b.id = tests.book_of('Checked Book')),
  null,
  'shelf_book_json withholds an unverified publisher');
select is(
  (select private.shelf_book_json(b) ->> 'publisher' from public.books b where b.id = tests.book_of('Imprint Book')),
  'Penguin Random House',
  'and carries a source-verified one');
select is(
  (select private.shelf_book_json(b) ->> 'isbn13' from public.books b where b.id = tests.book_of('Open Book')),
  '9780000000026',
  'shelf_book_json carries an unchecked Book''s stored ISBN');

select * from finish();
rollback;
