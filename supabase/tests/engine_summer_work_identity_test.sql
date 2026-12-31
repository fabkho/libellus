-- Engine Summer work identity repair and stale-save pin:
--   supabase test db
--
-- The verified catalogue object (no member data) is repaired by private.repair_book_work_identity into
-- the canonical Open Library work, then two synthetic members on the two editions see it in both_read
-- in both directions. Replayed old-key/empty/weak enrich_save payloads cannot revert the key or mapping;
-- a fresh canonical save still works; normal unpinned enrichment is unchanged. Edge cases exercise the
-- same repair routine with synthetic identifiers: absent, already correct, mismatch, conflict, partial.

begin;
select plan(50);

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

insert into public.works (id, title, openlibrary_key, first_year)
values (:'old_work'::uuid, 'Engine Summer', :'old_key', 2013),
       (:'new_work'::uuid, 'Engine Summer', :'new_key', 1979);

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
  :'old_key', :'new_key', :'old_work'::uuid, :'new_work'::uuid),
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
  :'old_key', :'new_key', :'old_work'::uuid, :'new_work'::uuid),
  'already_correct', 'a repeated call is a deliberate no-op');
select is(
  (select jsonb_build_array(work_id, openlibrary_work_key, matched_by)
     from private.book_identity_pins where book_id = :'target_book'::uuid),
  jsonb_build_array(:'new_work'::uuid, :'new_key', 'openlibrary'),
  'the canonical identity is pinned');

-- ------------------------------------------------------- after the repair

select tests.act_as(:'owner_id');
select is(
  (select array_agg(r -> 'book' ->> 'title')
     from jsonb_array_elements(public.both_read(:'friend_id'::uuid)) r),
  array['Engine Summer'], 'after repair both_read includes the shared work for the owner');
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
  (select r -> 'hers' ->> 'endedOn' from jsonb_array_elements(public.both_read(:'owner_id'::uuid)) r limit 1),
  '2026-10-26', 'the peer edition and date stay as stored');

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

-- A fresh canonical payload for the pinned Book still saves.
select is(
  (select public.enrich_save(format($${
     "book": {
       "id": "%s", "matchedBy": "openlibrary", "status": "enriched", "mapVersion": 1,
       "sources": ["openlibrary"], "signals": [],
       "work": {"openlibrary": "%s", "title": "Engine Summer", "year": 1979},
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

-- --------------------------------------------------- edge cases of the repair

reset role;
-- Synthetic fixture for the edge cases.
insert into public.works (id, title, openlibrary_key)
values ('10000000-0000-4000-8000-000000000011', 'Synthetic Work', 'OL991001W'),
       ('10000000-0000-4000-8000-000000000012', 'Synthetic Work', 'OL991002W');
insert into public.books (id, title, authors, source, format, isbn13, apple_id, openlibrary_work_key, checked_at)
values ('10000000-0000-4000-8000-000000000021', 'Synthetic Book', array['Synthetic Author'],
        'apple', 'ebook', '9780000010012', '990000002', 'OL991001W', now());
insert into public.book_works (book_id, work_id, matched_by)
values ('10000000-0000-4000-8000-000000000021', '10000000-0000-4000-8000-000000000011', 'openlibrary');

-- Canonical work key mismatch.
update public.works set openlibrary_key = 'OL991099W' where id = '10000000-0000-4000-8000-000000000012';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_canonical_work_mismatch', 'a canonical work with the wrong key fails closed');
update public.works set openlibrary_key = 'OL991002W' where id = '10000000-0000-4000-8000-000000000012';

-- Fingerprint mismatch.
update public.books set isbn13 = '9780000010029' where id = '10000000-0000-4000-8000-000000000021';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_book_mismatch', 'a changed ISBN fingerprint fails closed');
update public.books set isbn13 = '9780000010012' where id = '10000000-0000-4000-8000-000000000021';

-- Partial state (new key, old mapping).
update public.books set openlibrary_work_key = 'OL991002W' where id = '10000000-0000-4000-8000-000000000021';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_partial_state', 'a half-converted row fails closed instead of being treated as done');
update public.books set openlibrary_work_key = 'OL991001W' where id = '10000000-0000-4000-8000-000000000021';

-- Mapping matched_by mismatch (must preserve openlibrary, not repair a title link).
update public.book_works set matched_by = 'title' where book_id = '10000000-0000-4000-8000-000000000021';
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_mapping_mismatch', 'a non-openlibrary mapping fails closed');
update public.book_works set matched_by = 'openlibrary' where book_id = '10000000-0000-4000-8000-000000000021';

-- Another catalogue row holding the legacy key conflicts.
insert into public.books (id, title, authors, source, format, isbn13, openlibrary_work_key, checked_at)
values ('10000000-0000-4000-8000-000000000022', 'Legacy Holder', array['Synthetic Author'],
        'openlibrary', 'paperback', '9780000010036', 'OL991001W', now());
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_work_key_conflict', 'another catalogue row holding the legacy key fails closed');
delete from public.books where id = '10000000-0000-4000-8000-000000000022';

-- A room keyed to the old work conflicts.
insert into public.rooms (kind, work_key, book_id)
values ('notes', 'w:10000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000021');
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_room_conflict', 'a persistent room on the old work fails closed');
delete from public.rooms where book_id = '10000000-0000-4000-8000-000000000021';

-- Absent target is a deliberate no-op, with no pin created.
select is(private.repair_book_work_identity(
  '20000000-0000-4000-8000-000000000001'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid),
  'absent', 'an absent target is a no-op');
select is((select count(*)::int from private.book_identity_pins where book_id = '20000000-0000-4000-8000-000000000001'), 0,
  'and creates no pin');

-- The synthetic fixture repairs and becomes already correct.
select is(private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid),
  'repaired', 'the synthetic fixture repairs');
select is((select openlibrary_work_key from public.books where id = '10000000-0000-4000-8000-000000000021'),
  'OL991002W', 'with its work key changed');
select results_eq(
  $$select work_id, matched_by from public.book_works where book_id = '10000000-0000-4000-8000-000000000021'$$,
  $$values ('10000000-0000-4000-8000-000000000012'::uuid, 'openlibrary'::text)$$,
  'and its mapping repointed');
select is(
  (select jsonb_build_array(work_id, openlibrary_work_key, matched_by)
     from private.book_identity_pins where book_id = '10000000-0000-4000-8000-000000000021'),
  jsonb_build_array('10000000-0000-4000-8000-000000000012'::uuid, 'OL991002W', 'openlibrary'),
  'and its pin recorded');
select is(private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991001W', 'OL991002W',
  '10000000-0000-4000-8000-000000000011'::uuid, '10000000-0000-4000-8000-000000000012'::uuid),
  'already_correct', 'a second synthetic call is a no-op');

-- Same old/new work is invalid.
select throws_ok($$select private.repair_book_work_identity(
  '10000000-0000-4000-8000-000000000021'::uuid, 'apple'::public.book_source, 'ebook'::public.book_format,
  '9780000010012', 'OL991002W', 'OL991002W',
  '10000000-0000-4000-8000-000000000012'::uuid, '10000000-0000-4000-8000-000000000012'::uuid)$$,
  '23514', 'repair_arguments_invalid', 'identical old/new identities are refused');

reset role;
select * from finish();
rollback;
