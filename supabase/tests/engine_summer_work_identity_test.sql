-- Engine Summer work identity repair and stale-save pin:
--   supabase test db
--
-- The verified catalogue object (no member data) is repaired by private.repair_book_work_identity into
-- the canonical Open Library work, then two synthetic members on the two editions see it in both_read
-- in both directions, with peer editions/dates and a second overlap for ordering/rank. Replayed old-key,
-- empty, weak and mixed-identifier enrich_save payloads cannot revert the key or mapping or write shared
-- works/authors/series; a fresh canonical save still works; normal unpinned enrichment is unchanged.
-- The write-boundary pin rejects old-body book_works/key edits and stale old-key rooms; claims carry a
-- token so a stale rejected save cannot erase a newer claim. Edge cases exercise the same repair routine
-- with synthetic identifiers: absent, already correct, mismatch, drift, conflict, partial.

begin;
select plan(130);

create schema if not exists tests;
insert into public.invite_codes (code, label, max_uses) values ('T-SUMMER-IDENTITY', 'engine summer identity test', 10);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SUMMER-IDENTITY', 'name', p_name)), now(), now(), now());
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

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.member('owner@engine-summer.pgtap.test', 'Owner') as owner_id \gset
select tests.member('friend@engine-summer.pgtap.test', 'Friend') as friend_id \gset

-- The verified catalogue identifiers (catalogue IDs/fingerprint only; members above are synthetic).
\set target_book 'cd48237a-0942-4526-958b-5a1d8a51e495'
\set old_work '85c9966a-e8a8-4eb7-a7f7-02475f6c6ea4'
\set new_work 'd72190c9-1d1e-4f1c-bc26-90688d11a2e1'
\set old_key 'OL35684359W'
\set new_key 'OL482569W'
\set target_isbn '9780575082953'

insert into public.works (id, title, openlibrary_key, wikidata_id, first_year)
values (:'old_work'::uuid, 'Engine Summer', :'old_key', null, 2013),
       (:'new_work'::uuid, 'Engine Summer', :'new_key', 'Q5377731', 1979);

insert into public.books (
  id, title, authors, source, format, isbn13, apple_id, openlibrary_edition_key, openlibrary_work_key,
  published_year, cover_url, cover_thumbhash, cover_dominant, cover_secondary, checked_at
) values (
  :'target_book'::uuid, 'Engine Summer', array['John Crowley'], 'apple', 'ebook', :'target_isbn', '990000001',
  null, :'old_key', 2013, 'https://covers.openlibrary.org/b/id/2101-L.jpg', 'thumb-1', '#112233', '#445566', now()
);
insert into public.book_works (book_id, work_id, matched_by)
values (:'target_book'::uuid, :'old_work'::uuid, 'openlibrary');

-- A second edition already on the canonical work (synthetic catalogue row).
insert into public.books (
  id, title, authors, source, format, isbn13, openlibrary_edition_key, openlibrary_work_key, published_year, checked_at
) values (
  'a0000000-0000-4000-8000-000000000002', 'Engine Summer', array['John Crowley'], 'openlibrary', 'paperback',
  '9780000002029', 'OL990002M', :'new_key', 2013, now()
);
insert into public.book_works (book_id, work_id, matched_by)
values ('a0000000-0000-4000-8000-000000000002', :'new_work'::uuid, 'openlibrary');

-- A decoy work for the canonical-OL + other-Wikidata mixed payload.
insert into public.works (id, title, wikidata_id)
values ('40000000-0000-4000-8000-000000000001', 'Other Work', 'Q990009999');

-- A third book and work for the unpinned enrich_save control.
insert into public.works (id, title, openlibrary_key)
values ('30000000-0000-4000-8000-000000000001', 'Another Work', 'OL991005W');
insert into public.books (id, title, authors, source, format, isbn13, checked_at)
values ('30000000-0000-4000-8000-000000000002', 'Another Book', array['Another Author'], 'apple', 'ebook',
        '9780000010043', now());

-- Enrichment state that the repair must leave untouched.
insert into public.book_enrichment (book_id, status, sources, signals, map_version, enriched_at)
values (:'target_book'::uuid, 'enriched', array['apple', 'openlibrary'],
        '[{"source":"apple","value":"Sci-Fi"}]'::jsonb, 1, timestamptz '2026-10-08 12:00:00+00');

-- The two members finished the two editions; neither is hidden. Two synthetic members, no production data.
select tests.act_as(:'owner_id');
select (public.add_to_library(
  jsonb_build_object('title', 'Engine Summer', 'authors', jsonb_build_array('John Crowley'),
                     'source', 'apple', 'isbn13', :'target_isbn'), 'reading', date '2026-10-05')).id as owner_entry \gset
select public.finish_reading(:'owner_entry', date '2026-10-26', 18, 'Owner review');
select tests.act_as(:'friend_id');
select (public.add_to_library(
  jsonb_build_object('title', 'Engine Summer', 'authors', jsonb_build_array('John Crowley'),
                     'source', 'openlibrary', 'isbn13', '9780000002029'), 'reading', date '2026-10-18')).id as friend_entry \gset
select public.finish_reading(:'friend_entry', date '2026-11-01', 18, 'Friend review');

reset role;
select book_id as owner_engine_book from public.library_entries where id = :'owner_entry' \gset
select book_id as friend_engine_book from public.library_entries where id = :'friend_entry' \gset
insert into public.follows (follower_id, followee_id, accepted_at)
values (:'owner_id'::uuid, :'friend_id'::uuid, now()), (:'friend_id'::uuid, :'owner_id'::uuid, now());
update public.social_settings set private = false, show_finished = true, show_year = true, show_ratings = true
 where member_id in (:'owner_id'::uuid, :'friend_id'::uuid);

-- ------------------------------------------------------- before the repair

select tests.act_as(:'owner_id');
select is(jsonb_array_length(public.both_read(:'friend_id'::uuid)), 0,
  'before repair the two editions do not match for the owner');
select tests.act_as(:'friend_id');
select is(jsonb_array_length(public.both_read(:'owner_id'::uuid)), 0,
  'nor in the reverse direction');

-- ------------------------------------------------------- the guarded repair

reset role;
select is(private.repair_book_work_identity(
  :'target_book'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format, :'target_isbn',
  :'old_key', :'new_key', :'old_work'::uuid, :'new_work'::uuid, 'Q5377731'),
  'repaired', 'the verified catalogue object is repaired');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'only the openlibrary work key becomes canonical');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'the mapping is repointed to the canonical work, preserving matched_by openlibrary');
select is(
  (select jsonb_build_object(
     'source', source, 'format', format, 'isbn13', isbn13, 'edition', openlibrary_edition_key,
     'title', title, 'authors', authors, 'year', published_year, 'cover_url', cover_url,
     'thumbhash', cover_thumbhash, 'dominant', cover_dominant, 'secondary', cover_secondary)
     from public.books where id = :'target_book'::uuid),
  jsonb_build_object(
    'source', 'apple', 'format', 'ebook', 'isbn13', :'target_isbn', 'edition', null,
    'title', 'Engine Summer', 'authors', jsonb_build_array('John Crowley'), 'year', 2013,
    'cover_url', 'https://covers.openlibrary.org/b/id/2101-L.jpg', 'thumbhash', 'thumb-1',
    'dominant', '#112233', 'secondary', '#445566'),
  'edition key, source, format, cover and title/author/year facts stay untouched');
select is((select count(*)::int from public.works where id in (:'old_work'::uuid, :'new_work'::uuid)), 2,
  'no work is merged or deleted');
select is((select openlibrary_key from public.works where id = :'old_work'::uuid), :'old_key',
  'the old work row and its key remain');
select is((select jsonb_build_object('openlibrary', openlibrary_key, 'wikidata', wikidata_id)
             from public.works where id = :'new_work'::uuid),
  jsonb_build_object('openlibrary', :'new_key', 'wikidata', 'Q5377731'),
  'the canonical work keeps its verified OL key and Wikidata item');
select is(
  (select jsonb_build_object('status', status, 'sources', sources, 'signals', signals,
                             'map_version', map_version, 'enriched_at', enriched_at)
     from public.book_enrichment where book_id = :'target_book'::uuid),
  jsonb_build_object('status', 'enriched', 'sources', array['apple', 'openlibrary'],
                     'signals', '[{"source":"apple","value":"Sci-Fi"}]'::jsonb,
                     'map_version', 1, 'enriched_at', timestamptz '2026-10-08 12:00:00+00'),
  'enrichment timestamps, sources and signals are untouched by the repair');
select is(
  (select s.review from public.reading_sessions s join public.library_entries e on e.id = s.entry_id
    where e.member_id = :'owner_id'::uuid and e.book_id = :'target_book'::uuid and s.outcome = 'finished'),
  'Owner review', 'the owner''s review stays on her ebook session');
select is((select count(*)::int from public.library_entries where book_id in (:'target_book'::uuid, 'a0000000-0000-4000-8000-000000000002')), 2,
  'both library entries remain');
select is(private.repair_book_work_identity(
  :'target_book'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format, :'target_isbn',
  :'old_key', :'new_key', :'old_work'::uuid, :'new_work'::uuid, 'Q5377731'),
  'already_correct', 'a repeated call is a deliberate no-op');
select is(
  (select jsonb_build_array(work_id, openlibrary_work_key, wikidata_id, matched_by)
     from private.book_identity_pins where book_id = :'target_book'::uuid),
  jsonb_build_array(:'new_work'::uuid, :'new_key', 'Q5377731', 'openlibrary'),
  'the canonical identity is pinned');

-- ------------------------------------------- write-boundary pin and room guard

select throws_ok(
  format($$update public.books set openlibrary_work_key = %L where id = %L$$, :'old_key', :'target_book'::uuid),
  '23514', 'pinned_book_key_change', 'the write boundary blocks changing the pinned Book work key');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'and the canonical key stays after the blocked update');
select throws_ok(
  format($$update public.book_works set work_id = %L where book_id = %L$$, :'old_work'::uuid, :'target_book'::uuid),
  '23514', 'pinned_book_work_mismatch', 'old-body update of the pinned mapping is blocked');
select throws_ok(
  format($$update public.book_works set matched_by = 'isbn' where book_id = %L$$, :'target_book'::uuid),
  '23514', 'pinned_book_work_mismatch', 'changing the pinned matched_by is blocked too');
select throws_ok(
  format($$update public.book_works set book_id = %L where book_id = %L$$,
         '30000000-0000-4000-8000-000000000002', :'target_book'::uuid),
  '23514', 'pinned_book_work_rekey', 'rekeying the pinned mapping to another Book is blocked');
select throws_ok(
  format($$delete from public.book_works where book_id = %L$$, :'target_book'::uuid),
  '23514', 'pinned_book_work_delete', 'old-body delete of the pinned mapping is blocked');
select throws_ok(
  format($$insert into public.book_works (book_id, work_id, matched_by) values (%L, %L, 'openlibrary')$$,
         :'target_book'::uuid, :'old_work'::uuid),
  '23514', 'pinned_book_work_mismatch', 'old-body insert of the legacy mapping is blocked');
select throws_ok(
  format($$delete from public.books where id = %L$$, :'target_book'::uuid),
  '23514', 'pinned_book_delete', 'deleting the pinned Book is blocked');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'the canonical mapping survives every old-body write attempt');
select throws_ok(
  format($$insert into public.rooms (kind, work_key, book_id) values ('notes', %L, %L)$$,
         'w:' || :'old_work', :'target_book'::uuid),
  '23514', 'notes_room_identity_mismatch',
  'a stale old-key notes room cannot be inserted after the repair');
select tests.act_as(:'owner_id');
select is(public.set_book_chapters(:'target_book'::uuid, 2) ->> 'workKey', 'w:' || :'new_work',
  'the room writer uses the canonical work key after the repair');
reset role;
select is((select work_key from public.rooms where book_id = :'target_book'::uuid), 'w:' || :'new_work',
  'and inserts the room under the current identity');

-- ------------------------------------------------------- after the repair

select tests.act_as(:'owner_id');
select is(
  (select array_agg(r -> 'book' ->> 'title')
     from jsonb_array_elements(public.both_read(:'friend_id'::uuid)) r),
  array['Engine Summer'], 'after repair both_read includes the shared work for the owner');
select is(
  (select r -> 'book' ->> 'id' from jsonb_array_elements(public.both_read(:'friend_id'::uuid)) r limit 1),
  :'friend_engine_book', 'the peer edition is the friend''s paperback Book');
select is(
  (select r -> 'hers' ->> 'endedOn' from jsonb_array_elements(public.both_read(:'friend_id'::uuid)) r limit 1),
  '2026-11-01', 'with the peer''s finish date');
select is(
  (select array_agg(r -> 'book' ->> 'title')
     from jsonb_array_elements(public.both_read(:'friend_id'::uuid, 2026)) r),
  array['Engine Summer'], 'and it is present in the matching year');
select is(public.both_read(:'friend_id'::uuid, 2025), '[]'::jsonb,
  'a non-matching year still excludes it');
select tests.act_as(:'friend_id');
select is(
  (select array_agg(r -> 'book' ->> 'title')
     from jsonb_array_elements(public.both_read(:'owner_id'::uuid)) r),
  array['Engine Summer'], 'and in the reverse direction');
select is(
  (select r -> 'book' ->> 'id' from jsonb_array_elements(public.both_read(:'owner_id'::uuid)) r limit 1),
  :'owner_engine_book', 'in reverse the peer edition is the owner''s ebook Book');
select is(
  (select r -> 'hers' ->> 'endedOn' from jsonb_array_elements(public.both_read(:'owner_id'::uuid)) r limit 1),
  '2026-10-26', 'with the owner''s finish date');

reset role;
-- A second shared overlap with crossing peer dates: owner sees it after Engine Summer, the friend
-- sees it first, proving the peer ordering/rank and each direction's peer edition.
insert into public.works (id, title, openlibrary_key, first_year)
values ('50000000-0000-4000-8000-000000000001', 'Second Overlap', 'OL991010W', 2020);
insert into public.books (id, title, authors, source, format, isbn13, openlibrary_work_key, checked_at)
values ('a0000000-0000-4000-8000-000000000010', 'Second Overlap', array['Second Author'], 'openlibrary', 'paperback',
        '9780000002010', 'OL991010W', now()),
       ('a0000000-0000-4000-8000-000000000011', 'Second Overlap', array['Second Author'], 'openlibrary', 'hardcover',
        '9780000002119', 'OL991010W', now());
insert into public.book_works (book_id, work_id, matched_by)
values ('a0000000-0000-4000-8000-000000000010', '50000000-0000-4000-8000-000000000001', 'openlibrary'),
       ('a0000000-0000-4000-8000-000000000011', '50000000-0000-4000-8000-000000000001', 'openlibrary');
select tests.act_as(:'owner_id');
select (public.add_to_library(
  jsonb_build_object('title', 'Second Overlap', 'authors', jsonb_build_array('Second Author'),
                     'source', 'openlibrary', 'isbn13', '9780000002010'), 'reading', date '2026-11-30')).id as owner_second_entry \gset
select public.finish_reading(:'owner_second_entry', date '2026-12-01', 15, 'Owner second');
reset role;
select book_id as owner_second_book from public.library_entries where id = :'owner_second_entry' \gset
select tests.act_as(:'friend_id');
select (public.add_to_library(
  jsonb_build_object('title', 'Second Overlap', 'authors', jsonb_build_array('Second Author'),
                     'source', 'openlibrary', 'isbn13', '9780000002119'), 'reading', date '2026-08-31')).id as friend_second_entry \gset
select public.finish_reading(:'friend_second_entry', date '2026-09-01', 15, 'Friend second');
reset role;
select book_id as friend_second_book from public.library_entries where id = :'friend_second_entry' \gset
select tests.act_as(:'owner_id');
select is(
  (select array_agg(r -> 'book' ->> 'title' order by ord)
     from jsonb_array_elements(public.both_read(:'friend_id'::uuid)) with ordinality t(r, ord)),
  array['Engine Summer', 'Second Overlap'],
  'the owner sees the friend''s newer finish first and the earlier overlap second');
select is(
  (select array_agg(r -> 'book' ->> 'id' order by ord)
     from jsonb_array_elements(public.both_read(:'friend_id'::uuid)) with ordinality t(r, ord)),
  array[:'friend_engine_book', :'friend_second_book'],
  'with the friend''s editions as the peer books in rank order');
select tests.act_as(:'friend_id');
select is(
  (select array_agg(r -> 'book' ->> 'title' order by ord)
     from jsonb_array_elements(public.both_read(:'owner_id'::uuid)) with ordinality t(r, ord)),
  array['Second Overlap', 'Engine Summer'],
  'the friend sees the owner''s newer finish first, so the rank order reverses');
select is(
  (select array_agg(r -> 'book' ->> 'id' order by ord)
     from jsonb_array_elements(public.both_read(:'owner_id'::uuid)) with ordinality t(r, ord)),
  array[:'owner_second_book', :'owner_engine_book'],
  'with the owner''s editions as the peer books in rank order');

-- -------------------------------------------- stale/empty enrichment replay

reset role;
set local role service_role;
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary", "wikidata"], "signals": [],
       "work": {"openlibrary": "%s", "title": "Engine Summer", "year": 2013},
       "authors": [{"position": 1, "author": {"openlibrary": "OL990009001A", "name": "Duplicate Author"}}],
       "genres": []
     }}$$, :'target_book'::uuid, :'old_key')::jsonb) ->> 'work'),
  :'new_work', 'a replayed old-key payload keeps the pinned work in its answer');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'and cannot revert the canonical work key');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'nor the book_works mapping');
select is(
  (select jsonb_build_object('status', status, 'sources', sources, 'signals', signals,
                             'map_version', map_version, 'enriched_at', enriched_at)
     from public.book_enrichment where book_id = :'target_book'::uuid),
  jsonb_build_object('status', 'enriched', 'sources', array['apple', 'openlibrary'],
                     'signals', '[{"source":"apple","value":"Sci-Fi"}]'::jsonb,
                     'map_version', 1, 'enriched_at', timestamptz '2026-10-08 12:00:00+00'),
  'nor the stored enrichment row');
select is((select count(*)::int from public.book_authors where book_id = :'target_book'::uuid), 0,
  'the stale payload does not link its duplicate author to the Book');
select is((select count(*)::int from public.work_authors where work_id = :'new_work'::uuid), 0,
  'nor pollute the canonical work with that author');

select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "not_found", "mapVersion": 1,
       "sources": [], "signals": [], "work": null, "authors": [], "genres": []
     }}$$, :'target_book'::uuid)::jsonb) ->> 'work'),
  :'new_work', 'an empty/not-found payload also keeps the pinned work');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'and cannot drop the mapping');
select is(
  (select jsonb_build_object('status', status, 'enriched_at', enriched_at)
     from public.book_enrichment where book_id = :'target_book'::uuid),
  jsonb_build_object('status', 'enriched', 'enriched_at', timestamptz '2026-10-08 12:00:00+00'),
  'nor demote its enrichment status');
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"title": "Engine Summer"}, "authors": [], "genres": []
     }}$$, :'target_book'::uuid)::jsonb) ->> 'work'),
  :'new_work', 'a weak work payload without its verified key also keeps the pin');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'the key is still canonical after every stale replay');

-- P1: conflicting identifiers and top-level shared writes are rejected as a whole.
select is(
  (select public.enrich_save(format($${
     "authors": [{"openlibrary": "OL990009101A", "name": "Top Level Stale Author"}],
     "series": [{"openlibrary": "OL990009101L", "name": "Stale Series"}],
     "works": [{"openlibrary": "%s", "wikidata": "Q5377731", "title": "Stale Work", "year": 2013}],
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary", "wikidata"], "signals": [],
       "work": {"openlibrary": "%s", "wikidata": "Q5377731", "title": "Stale Work", "year": 2013,
         "authors": [{"openlibrary": "OL990009101A", "name": "Top Level Stale Author"}],
         "series": [{"series": {"openlibrary": "OL990009101L", "name": "Stale Series"}, "position": 1, "source": "wikidata"}]},
       "authors": [{"position": 1, "author": {"openlibrary": "OL990009101A", "name": "Top Level Stale Author"}}],
       "genres": []
     }}$$, :'old_key', :'target_book'::uuid, :'old_key')::jsonb) ->> 'work'),
  :'new_work', 'a legacy-OL + canonical-Wikidata mixed payload is rejected');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'the mixed legacy-OL payload leaves the book key canonical');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'and leaves the canonical mapping alone');
select is(
  (select jsonb_build_object('title', title, 'openlibrary', openlibrary_key, 'wikidata', wikidata_id,
                             'year', first_year, 'fetched', fetched_at)
     from public.works where id = :'new_work'::uuid),
  jsonb_build_object('title', 'Engine Summer', 'openlibrary', :'new_key', 'wikidata', 'Q5377731',
                     'year', 1979, 'fetched', null),
  'the canonical work metadata is untouched by the mixed payload');
select is(
  (select jsonb_build_object('title', title, 'openlibrary', openlibrary_key, 'year', first_year)
     from public.works where id = :'old_work'::uuid),
  jsonb_build_object('title', 'Engine Summer', 'openlibrary', :'old_key', 'year', 2013),
  'and the legacy work metadata is untouched');
select is((select count(*)::int from public.authors where openlibrary_key = 'OL990009101A'), 0,
  'the rejected payload writes no top-level author');
select is((select count(*)::int from public.series where openlibrary_key = 'OL990009101L'), 0,
  'nor a top-level series');
select is((select count(*)::int from public.works where title = 'Stale Work'), 0,
  'nor a top-level work');
select is((select count(*)::int from public.work_authors wa join public.authors a on a.id = wa.author_id
            where wa.work_id in (:'old_work'::uuid, :'new_work'::uuid) and a.openlibrary_key = 'OL990009101A'), 0,
  'and attaches no stale author to either Engine Summer work');
select is((select count(*)::int from public.work_series ws join public.series s on s.id = ws.series_id
            where ws.work_id in (:'old_work'::uuid, :'new_work'::uuid) and s.openlibrary_key = 'OL990009101L'), 0,
  'nor a stale series');

-- Canonical OL + another work's Wikidata must not mutate that other work via Wikidata precedence.
select is(
  (select public.enrich_save(format($${
     "authors": [{"openlibrary": "OL990009102A", "name": "Other Stale Author"}],
     "series": [{"openlibrary": "OL990009102L", "name": "Other Stale Series"}],
     "works": [{"wikidata": "Q990009999", "title": "Mutated Other Work", "year": 1800}],
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary", "wikidata"], "signals": [],
       "work": {"openlibrary": "%s", "wikidata": "Q990009999", "title": "Mutated Other Work", "year": 1800,
         "authors": [{"openlibrary": "OL990009102A", "name": "Other Stale Author"}]},
       "authors": [{"position": 1, "author": {"openlibrary": "OL990009102A", "name": "Other Stale Author"}}],
       "genres": []
     }}$$, :'target_book'::uuid, :'new_key')::jsonb) ->> 'work'),
  :'new_work', 'a canonical-OL + other-Wikidata mixed payload is rejected');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'the mixed other-Wikidata payload leaves the book key canonical');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'and leaves the canonical mapping alone');
select is(
  (select jsonb_build_object('title', title, 'wikidata', wikidata_id, 'openlibrary', openlibrary_key,
                             'year', first_year, 'fetched', fetched_at)
     from public.works where id = '40000000-0000-4000-8000-000000000001'),
  jsonb_build_object('title', 'Other Work', 'wikidata', 'Q990009999', 'openlibrary', null,
                     'year', null, 'fetched', null),
  'the other work is not mutated before the identifier check');
select is(
  (select jsonb_build_object('title', title, 'openlibrary', openlibrary_key, 'wikidata', wikidata_id,
                             'year', first_year, 'fetched', fetched_at)
     from public.works where id = :'new_work'::uuid),
  jsonb_build_object('title', 'Engine Summer', 'openlibrary', :'new_key', 'wikidata', 'Q5377731',
                     'year', 1979, 'fetched', null),
  'and the canonical work metadata is untouched');
select is((select count(*)::int from public.authors where openlibrary_key = 'OL990009102A'), 0,
  'the rejected payload writes no author');
select is((select count(*)::int from public.series where openlibrary_key = 'OL990009102L'), 0,
  'nor series');
select is((select count(*)::int from public.works where title = 'Mutated Other Work'), 0,
  'nor work');
select is((select count(*)::int from public.work_authors wa join public.authors a on a.id = wa.author_id
            where wa.work_id in (:'old_work'::uuid, :'new_work'::uuid, '40000000-0000-4000-8000-000000000001'::uuid)
              and a.openlibrary_key = 'OL990009102A'), 0,
  'and attaches no author to either Engine Summer work or the other work');

-- A plain legacy-key payload with top-level shared writes is rejected before those writes too.
select is(
  (select public.enrich_save(format($${
     "authors": [{"openlibrary": "OL990009103A", "name": "Third Stale Author"}],
     "series": [{"openlibrary": "OL990009103L", "name": "Third Stale Series"}],
     "works": [{"openlibrary": "%s", "title": "Third Stale Work", "year": 2014}],
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "%s", "title": "Third Stale Work", "year": 2014},
       "authors": [{"position": 1, "author": {"openlibrary": "OL990009103A", "name": "Third Stale Author"}}],
       "genres": []
     }}$$, :'old_key', :'target_book'::uuid, :'old_key')::jsonb) ->> 'work'),
  :'new_work', 'a plain stale payload with top-level writes is rejected');
select is((select count(*)::int from public.authors where openlibrary_key = 'OL990009103A'), 0,
  'the rejected top-level payload writes no author');
select is((select count(*)::int from public.series where openlibrary_key = 'OL990009103L'), 0,
  'nor series');
select is((select count(*)::int from public.works where title = 'Third Stale Work'), 0,
  'nor work');

-- P1: a valid canonical book.work plus a conflicting top-level works[] item still rejects the whole
-- payload before any shared write (the author-bibliography path).
select is(
  (select public.enrich_save(format($${
     "authors": [{"openlibrary": "OL990009201A", "name": "Mixed Stale Author"}],
     "series": [{"openlibrary": "OL990009201L", "name": "Mixed Stale Series"}],
     "works": [{"openlibrary": "%s", "wikidata": "Q990009999", "title": "Mutated Other Work", "year": 1800,
                "authors": [{"openlibrary": "OL990009201A", "name": "Mixed Stale Author"}]}],
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary", "wikidata"], "signals": [],
       "work": {"openlibrary": "%s", "wikidata": "Q5377731", "title": "Engine Summer", "year": 1979,
         "authors": [{"openlibrary": "OL990009201A", "name": "Mixed Stale Author"}]},
       "authors": [{"position": 1, "author": {"openlibrary": "OL990009201A", "name": "Mixed Stale Author"}}],
       "genres": []
     }}$$, :'new_key', :'target_book'::uuid, :'new_key')::jsonb) ->> 'work'),
  :'new_work', 'a valid canonical book.work with a conflicting top-level works[] item is rejected');
select is(
  (select jsonb_build_object('title', title, 'wikidata', wikidata_id, 'openlibrary', openlibrary_key,
                             'year', first_year, 'fetched', fetched_at)
     from public.works where id = '40000000-0000-4000-8000-000000000001'),
  jsonb_build_object('title', 'Other Work', 'wikidata', 'Q990009999', 'openlibrary', null,
                     'year', null, 'fetched', null),
  'the conflicting works[] item does not mutate the other work');
select is(
  (select jsonb_build_object('title', title, 'openlibrary', openlibrary_key, 'wikidata', wikidata_id,
                             'year', first_year, 'fetched', fetched_at)
     from public.works where id = :'new_work'::uuid),
  jsonb_build_object('title', 'Engine Summer', 'openlibrary', :'new_key', 'wikidata', 'Q5377731',
                     'year', 1979, 'fetched', null),
  'nor the canonical work');
select is((select count(*)::int from public.authors where openlibrary_key = 'OL990009201A'), 0,
  'the conflicting payload writes no top-level author');
select is((select count(*)::int from public.series where openlibrary_key = 'OL990009201L'), 0,
  'nor series');
select is((select count(*)::int from public.work_authors wa join public.authors a on a.id = wa.author_id
            where wa.work_id in (:'old_work'::uuid, :'new_work'::uuid, '40000000-0000-4000-8000-000000000001'::uuid)
              and a.openlibrary_key = 'OL990009201A'), 0,
  'nor links the stale author to any work');
select is(
  (select public.enrich_save(format($${
     "works": [{"openlibrary": "OL990009998W", "wikidata": "Q5377731", "title": "Mutated Engine Summer",
                "year": 1800}],
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary", "wikidata"], "signals": [],
       "work": {"openlibrary": "%s", "wikidata": "Q5377731", "title": "Engine Summer", "year": 1979},
       "authors": [], "genres": []
     }}$$, :'target_book'::uuid, :'new_key')::jsonb) ->> 'work'),
  :'new_work', 'a top-level item pairing the pinned Wikidata with another OL key is rejected too');
select is((select count(*)::int from public.works where openlibrary_key = 'OL990009998W'), 0,
  'and writes no work for the conflicting OL key');
select is(
  (select jsonb_build_object('title', title, 'year', first_year, 'fetched', fetched_at)
     from public.works where id = :'new_work'::uuid),
  jsonb_build_object('title', 'Engine Summer', 'year', 1979, 'fetched', null),
  'nor mutates the pinned work');

-- A fresh canonical payload (both verified identifiers) for the pinned Book still saves.
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "%s", "wikidata": "Q5377731", "title": "Engine Summer", "year": 1979},
       "authors": [{"position": 1, "author": {"openlibrary": "OL990001A", "name": "John Crowley"}}],
       "genres": []
     }}$$, :'target_book'::uuid, :'new_key')::jsonb) ->> 'work'),
  :'new_work', 'a fresh canonical payload saves against the canonical work');
select results_eq(
  format($$select work_id, matched_by from public.book_works where book_id = %L$$, :'target_book'::uuid),
  format($$values (%L::uuid, 'openlibrary'::text)$$, :'new_work'::uuid),
  'and preserves the pinned matched_by');
select is(
  (select jsonb_build_object('status', status, 'sources', sources, 'map_version', map_version)
     from public.book_enrichment where book_id = :'target_book'::uuid),
  jsonb_build_object('status', 'enriched', 'sources', array['openlibrary'], 'map_version', 1),
  'and updates the enrichment row normally');
select is((select count(*)::int from public.book_authors where book_id = :'target_book'::uuid), 1,
  'and links the canonical author');
select is((select count(*)::int from public.work_authors where work_id = :'new_work'::uuid), 1,
  'and the canonical work gets that author');

-- An unpinned Book is still enriched normally.
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "OL991005W", "title": "Another Work", "year": 2000},
       "authors": [{"position": 1, "author": {"openlibrary": "OL991005A", "name": "Another Author"}}],
       "genres": []
     }}$$, '30000000-0000-4000-8000-000000000002')::jsonb) ->> 'work'),
  '30000000-0000-4000-8000-000000000001', 'an unpinned Book still saves its work');
select results_eq(
  $$select work_id, matched_by from public.book_works where book_id = '30000000-0000-4000-8000-000000000002'$$,
  $$values ('30000000-0000-4000-8000-000000000001'::uuid, 'openlibrary'::text)$$,
  'with the mapping the payload asked for');
select is(
  (select jsonb_build_object('status', status, 'sources', sources)
     from public.book_enrichment where book_id = '30000000-0000-4000-8000-000000000002'),
  jsonb_build_object('status', 'enriched', 'sources', array['openlibrary']),
  'and stores its enrichment row');

-- -------------------------------------------- claim tokens and stale acknowledgements

reset role;
delete from private.enrich_queue where book_id = :'target_book';
insert into private.enrich_queue (book_id, reason) values (:'target_book', 'refresh');
set local role service_role;
select (public.enrich_claim_with_token(1, interval '5 minutes', :'target_book'::uuid) -> 0 ->> 'claim_token') as claim_one \gset
reset role;
update private.enrich_queue set claimed_until = now() - interval '1 minute' where book_id = :'target_book';
set local role service_role;
select (public.enrich_claim_with_token(1, interval '5 minutes', :'target_book'::uuid) -> 0 ->> 'claim_token') as claim_two \gset
select is(
  (select public.enrich_save(format($${
     "claimToken": "%s",
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "%s", "title": "Engine Summer", "year": 2013},
       "authors": [], "genres": []
     }}$$, :'claim_one', :'target_book'::uuid, :'old_key')::jsonb) ->> 'work'),
  :'new_work', 'a stale worker save after reconnect returns the pinned work');
select is((select openlibrary_work_key from public.books where id = :'target_book'::uuid), :'new_key',
  'and cannot revert the canonical key');
reset role;
select is(
  (select claim_token::text from private.enrich_queue where book_id = :'target_book'::uuid),
  :'claim_two', 'the stale rejected save leaves the newer claim row intact');
select ok((select claimed_until is not null from private.enrich_queue where book_id = :'target_book'::uuid),
  'with its lease still recorded');
set local role service_role;
select is(
  (select public.enrich_save(format($${
     "claimToken": "%s",
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "%s", "wikidata": "Q5377731", "title": "Engine Summer", "year": 1979},
       "authors": [], "genres": []
     }}$$, :'claim_two', :'target_book'::uuid, :'new_key')::jsonb) ->> 'work'),
  :'new_work', 'the current claim still saves with its own token');
reset role;
select is((select count(*)::int from private.enrich_queue where book_id = :'target_book'::uuid), 0,
  'and its acknowledgement clears its own queue row');

-- P3: stale tokenized saves/failures cannot overwrite a newer result or clear/delete its claim.
reset role;
delete from private.enrich_queue where book_id = '30000000-0000-4000-8000-000000000002';
delete from public.book_enrichment where book_id = '30000000-0000-4000-8000-000000000002';
insert into private.enrich_queue (book_id, reason)
values ('30000000-0000-4000-8000-000000000002', 'refresh');
set local role service_role;
select (public.enrich_claim_with_token(1, interval '5 minutes',
  '30000000-0000-4000-8000-000000000002'::uuid) -> 0 ->> 'claim_token') as token_a \gset
reset role;
update private.enrich_queue set claimed_until = now() - interval '1 minute'
 where book_id = '30000000-0000-4000-8000-000000000002';
set local role service_role;
select (public.enrich_claim_with_token(1, interval '5 minutes',
  '30000000-0000-4000-8000-000000000002'::uuid) -> 0 ->> 'claim_token') as token_b \gset
select is(
  (select public.enrich_save(format($${
     "claimToken": "%s",
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "OL991005W", "title": "Stale Overwrite", "year": 1999},
       "authors": [], "genres": []
     }}$$, :'token_a', '30000000-0000-4000-8000-000000000002')::jsonb) ->> 'work'),
  '30000000-0000-4000-8000-000000000001',
  'a stale tokenized save before the newer save returns the current work');
reset role;
select is((select title from public.works where id = '30000000-0000-4000-8000-000000000001'),
  'Another Work', 'and does not write the stale result');
select is((select count(*)::int from public.book_enrichment
            where book_id = '30000000-0000-4000-8000-000000000002'), 0,
  'nor book enrichment');
select is((select claim_token::text from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), :'token_b',
  'leaving the newer claim intact');
set local role service_role;
select is(
  (select public.enrich_save(format($${
     "claimToken": "%s",
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "OL991005W", "title": "Fresh Result", "year": 2005},
       "authors": [], "genres": []
     }}$$, :'token_b', '30000000-0000-4000-8000-000000000002')::jsonb) ->> 'work'),
  '30000000-0000-4000-8000-000000000001', 'the current tokenized claim saves its result');
select is(
  (select public.enrich_save(format($${
     "claimToken": "%s",
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "OL991005W", "title": "Stale After Ack", "year": 1998},
       "authors": [], "genres": []
     }}$$, :'token_a', '30000000-0000-4000-8000-000000000002')::jsonb) ->> 'work'),
  '30000000-0000-4000-8000-000000000001',
  'a stale tokenized save after the newer ack returns the current work');
reset role;
select is((select title from public.works where id = '30000000-0000-4000-8000-000000000001'),
  'Fresh Result', 'and leaves the newer saved result untouched');
select is((select count(*)::int from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), 0,
  'nor resurrects the acknowledged queue row');

reset role;
insert into private.enrich_queue (book_id, reason, attempts)
values ('30000000-0000-4000-8000-000000000002', 'refresh', 5);
set local role service_role;
select (public.enrich_claim_with_token(1, interval '5 minutes',
  '30000000-0000-4000-8000-000000000002'::uuid) -> 0 ->> 'claim_token') as fail_token_a \gset
reset role;
update private.enrich_queue set claimed_until = now() - interval '1 minute'
 where book_id = '30000000-0000-4000-8000-000000000002';
set local role service_role;
select (public.enrich_claim_with_token(1, interval '5 minutes',
  '30000000-0000-4000-8000-000000000002'::uuid) -> 0 ->> 'claim_token') as fail_token_b \gset
reset role;
update private.enrich_queue set attempts = 6
 where book_id = '30000000-0000-4000-8000-000000000002';
set local role service_role;
select public.enrich_failed_with_token('30000000-0000-4000-8000-000000000002', 'stale failure', :'fail_token_a'::uuid);
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "OL991005W", "title": "Legacy Overwrite", "year": 2004},
       "authors": [], "genres": []
     }}$$, '30000000-0000-4000-8000-000000000002')::jsonb) ->> 'work'),
  '30000000-0000-4000-8000-000000000001',
  'a tokenless legacy save returns the current work while a tokenized claim exists');
select public.enrich_failed('30000000-0000-4000-8000-000000000002', 'legacy stale failure');
reset role;
select is((select count(*)::int from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), 1,
  'stale tokenized and tokenless failures leave the newer claim row');
select is((select claim_token::text from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), :'fail_token_b',
  'with the newer claim token');
select ok((select claimed_until is not null from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'),
  'and its lease');
select is((select title from public.works where id = '30000000-0000-4000-8000-000000000001'),
  'Fresh Result', 'and the tokenless legacy save did not overwrite the newer result');
select is((select status from public.book_enrichment
            where book_id = '30000000-0000-4000-8000-000000000002'), 'enriched',
  'nor did the stale failures mark it failed');
set local role service_role;
select public.enrich_failed_with_token('30000000-0000-4000-8000-000000000002', 'current failure', :'fail_token_b'::uuid);
reset role;
select is((select count(*)::int from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), 0,
  'the current tokenized failure at attempt six clears only its own row');

-- Legacy workers keep a safe path: enrich_claim leaves claim_token null and tokenless save acks it.
reset role;
insert into private.enrich_queue (book_id, reason, claim_token)
values ('30000000-0000-4000-8000-000000000002', 'refresh', gen_random_uuid());
set local role service_role;
select count(*) as legacy_claim_count
  from public.enrich_claim(1, interval '5 minutes', '30000000-0000-4000-8000-000000000002'::uuid) \gset
reset role;
select is(:'legacy_claim_count'::int, 1, 'legacy enrich_claim still returns a due Book');
select is((select claim_token from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), null,
  'with a null token for old workers, clearing any previous tokenized claim');
set local role service_role;
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "OL991005W", "title": "Legacy Result", "year": 2001},
       "authors": [], "genres": []
     }}$$, '30000000-0000-4000-8000-000000000002')::jsonb) ->> 'work'),
  '30000000-0000-4000-8000-000000000001', 'a legacy tokenless save stores its result');
reset role;
select is((select count(*)::int from private.enrich_queue
            where book_id = '30000000-0000-4000-8000-000000000002'), 0,
  'and acknowledges the legacy claim');

-- --------------------------------------------------- edge cases of the repair

reset role;
-- Synthetic fixture for the edge cases.
insert into public.works (id, title, openlibrary_key)
values ('10000000-0000-4000-8000-000000000011', 'Synthetic Work', 'OL991001W');
insert into public.works (id, title, openlibrary_key, wikidata_id)
values ('10000000-0000-4000-8000-000000000012', 'Synthetic Work', 'OL991002W', 'Q991002');
insert into public.books (id, title, authors, source, format, isbn13, apple_id, openlibrary_work_key, checked_at)
values ('10000000-0000-4000-8000-000000000021', 'Synthetic Book', array['Synthetic Author'],
        'apple', 'ebook', '9780000010012', '990000002', 'OL991001W', now());
insert into public.book_works (book_id, work_id, matched_by)
values ('10000000-0000-4000-8000-000000000021', '10000000-0000-4000-8000-000000000011', 'openlibrary');

-- Legacy work key drift.
update public.works set openlibrary_key = 'OL991098W' where id = '10000000-0000-4000-8000-000000000011';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_old_work_mismatch', 'a legacy work with a drifted OL key fails closed');
update public.works set openlibrary_key = 'OL991001W' where id = '10000000-0000-4000-8000-000000000011';

-- Canonical Wikidata drift.
update public.works set wikidata_id = 'Q991099' where id = '10000000-0000-4000-8000-000000000012';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_canonical_work_mismatch', 'a canonical work with drifted Wikidata fails closed');
update public.works set wikidata_id = 'Q991002' where id = '10000000-0000-4000-8000-000000000012';

-- Canonical work key mismatch.
update public.works set openlibrary_key = 'OL991099W' where id = '10000000-0000-4000-8000-000000000012';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_canonical_work_mismatch', 'a canonical work with the wrong key fails closed');
update public.works set openlibrary_key = 'OL991002W' where id = '10000000-0000-4000-8000-000000000012';

-- Fingerprint mismatch.
update public.books set isbn13 = '9780000010029' where id = '10000000-0000-4000-8000-000000000021';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_book_mismatch', 'a changed ISBN fingerprint fails closed');
update public.books set isbn13 = '9780000010012' where id = '10000000-0000-4000-8000-000000000021';

-- Partial state (new key, old mapping).
update public.books set openlibrary_work_key = 'OL991002W' where id = '10000000-0000-4000-8000-000000000021';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_partial_state', 'a half-converted row fails closed instead of being treated as done');
update public.books set openlibrary_work_key = 'OL991001W' where id = '10000000-0000-4000-8000-000000000021';

-- Mapping matched_by mismatch (must preserve openlibrary, not repair a title link).
update public.book_works set matched_by = 'title' where book_id = '10000000-0000-4000-8000-000000000021';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_mapping_mismatch', 'a non-openlibrary mapping fails closed');
update public.book_works set matched_by = 'openlibrary' where book_id = '10000000-0000-4000-8000-000000000021';

-- Another catalogue row holding the legacy key conflicts.
insert into public.books (id, title, authors, source, format, isbn13, openlibrary_work_key, checked_at)
values ('10000000-0000-4000-8000-000000000022', 'Legacy Holder', array['Synthetic Author'],
        'openlibrary', 'paperback', '9780000010036', 'OL991001W', now());
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_work_key_conflict', 'another catalogue row holding the legacy key fails closed');
delete from public.books where id = '10000000-0000-4000-8000-000000000022';

-- A room keyed to the old work conflicts.
insert into public.rooms (kind, work_key, book_id)
values ('notes', 'w:10000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000021');
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_room_conflict', 'a persistent room on the old work fails closed');
delete from public.rooms where book_id = '10000000-0000-4000-8000-000000000021';

-- Absent target is a deliberate no-op, with no pin created.
select is(private.repair_book_work_identity(
  '20000000-0000-4000-8000-000000000001'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002'),
  'absent', 'an absent target is a no-op');
select is((select count(*)::int from private.book_identity_pins where book_id = '20000000-0000-4000-8000-000000000001'), 0,
  'and creates no pin');

-- The synthetic fixture repairs and becomes already correct.
select is(private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002'),
  'repaired', 'the synthetic fixture repairs');
select is((select openlibrary_work_key from public.books where id = '10000000-0000-4000-8000-000000000021'),
  'OL991002W', 'with its work key changed');
select results_eq(
  $$select work_id, matched_by from public.book_works where book_id = '10000000-0000-4000-8000-000000000021'$$,
  $$values ('10000000-0000-4000-8000-000000000012'::uuid, 'openlibrary'::text)$$,
  'and its mapping repointed');
select is(
  (select jsonb_build_array(work_id, openlibrary_work_key, wikidata_id, matched_by)
     from private.book_identity_pins where book_id = '10000000-0000-4000-8000-000000000021'),
  jsonb_build_array('10000000-0000-4000-8000-000000000012'::uuid, 'OL991002W', 'Q991002', 'openlibrary'),
  'and its pin recorded');
select is(private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002'),
  'already_correct', 'a second synthetic call is a no-op');

-- Same old/new work is invalid.
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991002W', 'OL991002W',
  '10000000-0000-4000-8000-000000000012'::uuid, '10000000-0000-4000-8000-000000000012'::uuid, 'Q991002')$$,
  '23514', 'repair_arguments_invalid', 'identical old/new identities are refused');

reset role;
select * from finish();
rollback;
