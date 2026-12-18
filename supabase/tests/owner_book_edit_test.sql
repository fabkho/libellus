-- The owner's shared-Book editor (20261213010000_owner_book_edit.sql):
--   supabase test db
--
-- ISBN-10/-13 lookup (including hyphens, spaces and a lower-case x), owner-only
-- reads and writes, partial payloads, validation, private Books, and the sticky
-- rule against enrich_save, catalogue_check_* and fill_book_covers. All rows are
-- synthetic and the transaction rolls back.

begin;
select plan(91);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-OWNBK', 'owner book edit test', 10);

create or replace function tests.member(p_email text)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, '{"invite_code":"T-OWNBK"}'::jsonb, now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.name_owner(p_id uuid)
returns void language sql security definer as $$
  update private.instance_owner set owner_id = p_id
$$;

grant usage on schema tests to public;
grant execute on all functions in schema tests to public;

create temp table ids (name text primary key, id uuid not null) on commit drop;
grant select on ids to public;
insert into ids select 'ada', tests.member('ownbk-ada@libellus.test');
insert into ids select 'bo', tests.member('ownbk-bo@libellus.test');

with b as (
  insert into public.books (title, authors, isbn13, isbn10, cover_url, cover_thumbhash,
                            cover_dominant, cover_secondary, published_year, page_count,
                            publisher, language, source)
  values ('T-OWNBK shared', array['A. Writer'], '9780141036144', '0141036141',
          'https://covers.openlibrary.org/b/id/1-L.jpg', 'b2xk', '#112233', '#445566',
          2001, 320, 'Old Publisher', 'en', 'openlibrary')
  returning id
)
insert into ids select 'shared', id from b;

with b as (
  insert into public.books (title, authors, isbn13, source)
  values ('T-OWNBK covers', array['A. Writer'], '9783161484100', 'openlibrary')
  returning id
)
insert into ids select 'covers', id from b;

with b as (
  insert into public.books (title, authors, isbn13, publisher, source)
  values ('T-OWNBK mismatch', array['A. Writer'], '9780306406157', 'Before', 'openlibrary')
  returning id
)
insert into ids select 'mismatch', id from b;

with b as (
  insert into public.books (title, authors, isbn13, isbn10, source)
  values ('T-OWNBK x', array['A. Writer'], '9780804429573', '080442957X', 'openlibrary')
  returning id
)
insert into ids select 'x', id from b;

with b as (
  insert into public.books (title, authors, isbn13, source, owner_id)
  values ('T-OWNBK private', array['B. Writer'], '9781861972712', 'manual', (select id from ids where name = 'bo'))
  returning id
)
insert into ids select 'private', id from b;

insert into public.library_entries (member_id, book_id)
select (select id from ids where name = 'bo'), id from ids where name in ('shared', 'covers');

-- Grants and the owner gate.
select ok(not has_function_privilege('anon', 'public.owner_book_for_isbn(text)', 'execute'), 'anon cannot look up a Book');
select ok(not has_function_privilege('anon', 'public.owner_book_update(uuid, jsonb)', 'execute'), 'anon cannot update a Book');
select ok(has_function_privilege('authenticated', 'public.owner_book_for_isbn(text)', 'execute'), 'the lookup checks the owner inside');
select ok(has_function_privilege('authenticated', 'public.owner_book_update(uuid, jsonb)', 'execute'), 'the update checks the owner inside');

select tests.name_owner((select id from ids where name = 'ada'));
select tests.act_as((select id from ids where name = 'bo'));
select throws_ok($$select * from public.owner_book_for_isbn('9780141036144')$$, '42501', 'not_owner', 'a member cannot look up the shared Book');
select throws_ok($$select * from public.owner_book_update((select id from ids where name = 'shared'), '{"title":"No"}')$$, '42501', 'not_owner', 'a member cannot update the shared Book');
reset role;
select throws_ok($$insert into public.books (title, source, apple_id, cover_url) values ('T-OWNBK evil', 'apple', '990000100001', 'https://evil.example/p.gif')$$, '23514', null, 'an unmarked off-list cover is still refused by the table');

select tests.act_as((select id from ids where name = 'ada'));

-- Lookup, in both ISBN forms and with punctuation.
select is((select id from public.owner_book_for_isbn('9780141036144')), (select id from ids where name = 'shared'), 'ISBN-13 finds the shared row');
select is((select id from public.owner_book_for_isbn('978-0-14-103614-4')), (select id from ids where name = 'shared'), 'hyphens are ignored');
select is((select id from public.owner_book_for_isbn(' 978 0 14 103614 4 ')), (select id from ids where name = 'shared'), 'spaces are ignored');
select is((select id from public.owner_book_for_isbn('0141036141')), (select id from ids where name = 'shared'), 'ISBN-10 finds the same row');
select is((select id from public.owner_book_for_isbn('0-14-103614-1')), (select id from ids where name = 'shared'), 'ISBN-10 accepts hyphens');
select is((select id from public.owner_book_for_isbn('0-8044-2957-x')), (select id from ids where name = 'x'), 'a lower-case x is uppercased');
select is((select count(*)::int from public.owner_book_for_isbn('9780545010221')), 0, 'an unknown valid ISBN answers no row');
select is((select count(*)::int from public.owner_book_for_isbn('9781861972712')), 0, 'a private Book is not returned');
select throws_ok($$select * from public.owner_book_for_isbn('not-an-isbn')$$, 'P0002', 'book_not_found', 'an invalid ISBN is refused');
select is((select title from public.owner_book_for_isbn('9780141036144')), 'T-OWNBK shared', 'the row carries its title');
select is((select authors from public.owner_book_for_isbn('9780141036144')), array['A. Writer']::text[], 'and its authors');
select is((select cover_dominant from public.owner_book_for_isbn('9780141036144')), '#112233', 'and its cover colours');

-- Null, omitted and unknown fields change nothing.
select is((select title from public.owner_book_update((select id from ids where name = 'shared'), '{"title":null,"published_year":null,"page_count":null,"publisher":null,"language":null,"cover_url":null,"authors":["Changed"],"isbn13":"9780545010221"}')), 'T-OWNBK shared', 'null and unknown fields leave the row unchanged');
reset role;
select ok((select owner_edited_fields is null from public.books where id = (select id from ids where name = 'shared')), 'a no-op sets no sticky marker');
select tests.act_as((select id from ids where name = 'ada'));

-- Only the sent field changes.
select is((select title from public.owner_book_update((select id from ids where name = 'shared'), '{"title":"  Owner title  "}')), 'Owner title', 'a title is trimmed and updated');
select is((select published_year::integer from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 2001, 'an omitted year stays');
select is((select page_count from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 320, 'omitted pages stay');
select is((select publisher from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'Old Publisher', 'an omitted publisher stays');
select is((select cover_url from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'https://covers.openlibrary.org/b/id/1-L.jpg', 'an omitted cover stays');
select is((select isbn13 from public.owner_book_update((select id from ids where name = 'shared'), '{}')), '9780141036144', 'the ISBN is never edited');

-- The cover is one group, including when the host allows no pixel read.
select is((select cover_url from public.owner_book_update((select id from ids where name = 'shared'), '{"cover_url":"https://images.example.test/owner.jpg","cover_thumbhash":"aGFzaA==","cover_dominant":"#AABBCC","cover_secondary":"#DDEEFF"}')), 'https://images.example.test/owner.jpg', 'the owner may choose an https host outside the source allow-list');
select is((select cover_thumbhash from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'aGFzaA==', 'the new thumbhash is stored');
select is((select cover_dominant from public.owner_book_update((select id from ids where name = 'shared'), '{}')), '#aabbcc', 'colours are normalised');
select is((select cover_secondary from public.owner_book_update((select id from ids where name = 'shared'), '{}')), '#ddeeff', 'the secondary colour travels with it');
select is((select title from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'Owner title', 'a cover edit leaves the title alone');
select is((select cover_thumbhash from public.owner_book_update((select id from ids where name = 'shared'), '{"cover_url":"https://images.example.test/no-cors.jpg","cover_thumbhash":null,"cover_dominant":null,"cover_secondary":null}')), null, 'an unreadable new image drops the old thumbhash');
select is((select cover_dominant from public.owner_book_update((select id from ids where name = 'shared'), '{}')), null, 'and its old dominant colour');
select is((select cover_secondary from public.owner_book_update((select id from ids where name = 'shared'), '{}')), null, 'and its old secondary colour');

-- Facts may be sent together or separately.
select is((select published_year::integer from public.owner_book_update((select id from ids where name = 'shared'), '{"published_year":2008,"page_count":400,"publisher":"HarperVoyager","language":"EN"}')), 2008, 'the year is updated');
select is((select page_count from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 400, 'pages are updated');
select is((select publisher from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'HarperVoyager', 'the publisher is updated');
select is((select language from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'en', 'the language is normalised');
select is((select cover_url from public.owner_book_update((select id from ids where name = 'shared'), '{}')), 'https://images.example.test/no-cors.jpg', 'fact edits leave the cover alone');
reset role;
select ok((select owner_edited_fields @> array['cover_url','title','published_year','page_count','publisher','language'] from public.books where id = (select id from ids where name = 'shared')), 'every edited field is marked sticky');
select ok((select private.cover_shown(b) from public.books b where b.id = (select id from ids where name = 'shared')), 'the owner-approved host is shown on social surfaces');
select tests.act_as((select id from ids where name = 'ada'));

-- Validation mirrors the books rules.
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"title":"  "}'), '22023', 'book_invalid', 'a blank title is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), format('{"title":"%s"}', repeat('x', 501))), '22023', 'book_invalid', 'a title over 500 is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"cover_url":"http://images.example.test/a.jpg"}'), '22023', 'book_invalid', 'a non-https cover is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"cover_url":"https://images.example.test/a b.jpg"}'), '22023', 'book_invalid', 'a cover with whitespace is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), format('{"cover_url":"https://images.example.test/%s"}', repeat('x', 2000))), '22023', 'book_invalid', 'a cover over 2000 characters is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"cover_dominant":"#aabbcc"}'), '22023', 'book_invalid', 'cover colours without a URL are refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"cover_url":"https://images.example.test/a.jpg","cover_dominant":"red"}'), '22023', 'book_invalid', 'a non-hex colour is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"published_year":0}'), '22023', 'book_invalid', 'year zero is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"published_year":2101}'), '22023', 'book_invalid', 'a year over 2100 is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"published_year":2008.5}'), '22023', 'book_invalid', 'a fractional year is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"page_count":0}'), '22023', 'book_invalid', 'zero pages is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"page_count":100000}'), '22023', 'book_invalid', 'over 99999 pages is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"publisher":""}'), '22023', 'book_invalid', 'a blank publisher is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), format('{"publisher":"%s"}', repeat('x', 501))), '22023', 'book_invalid', 'a publisher over 500 is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"language":"e"}'), '22023', 'book_invalid', 'a one-letter language is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), '{"language":"engl"}'), '22023', 'book_invalid', 'a four-letter language is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'shared'), 'null'), '22023', 'book_invalid', 'a non-object payload is refused');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', (select id from ids where name = 'private'), '{"title":"No"}'), 'P0002', 'book_not_found', 'a private Book cannot be updated');
select throws_ok(format('select * from public.owner_book_update(%L, %L::jsonb)', gen_random_uuid(), '{"title":"No"}'), 'P0002', 'book_not_found', 'a missing Book cannot be updated');
reset role;
select is((select title from public.books where id = (select id from ids where name = 'shared')), 'Owner title', 'refused payloads change nothing');

-- A later enrich run does not write the owner's cover or facts.
select public.enrich_save(format('{"book":{"id":"%s","status":"enriched","sources":[],"signals":[],"genres":[],"title":"Enrichment title","cover_url":"https://covers.openlibrary.org/b/id/9-L.jpg","published_year":1900,"page_count":1,"publisher":"Enrichment Publisher","language":"de"}}', (select id from ids where name = 'shared'))::jsonb);
select is((select cover_url from public.books where id = (select id from ids where name = 'shared')), 'https://images.example.test/no-cors.jpg', 'enrich_save keeps the owner cover');
select is((select title from public.books where id = (select id from ids where name = 'shared')), 'Owner title', 'enrich_save keeps the owner title');
select is((select publisher from public.books where id = (select id from ids where name = 'shared')), 'HarperVoyager', 'enrich_save keeps the owner facts');

-- A catalogue check preserves each marked field, while its ordinary writes continue.
select ok(public.catalogue_check_save((select id from ids where name = 'shared'), '{"title":"Owner title - Source edition","authors":["Source Writer"],"description":"Source description","cover_url":"https://covers.openlibrary.org/b/id/2-L.jpg","published_year":1999,"page_count":111,"publisher":"Source Publisher","language":"de"}'), 'the source check runs');
select is((select title from public.books where id = (select id from ids where name = 'shared')), 'Owner title', 'the check keeps the owner title');
select is((select cover_url from public.books where id = (select id from ids where name = 'shared')), 'https://images.example.test/no-cors.jpg', 'the check keeps the owner cover');
select is((select published_year::integer from public.books where id = (select id from ids where name = 'shared')), 2008, 'the check keeps the owner year');
select is((select page_count from public.books where id = (select id from ids where name = 'shared')), 400, 'the check keeps the owner pages');
select is((select publisher from public.books where id = (select id from ids where name = 'shared')), 'HarperVoyager', 'the check keeps the owner publisher');
select is((select language from public.books where id = (select id from ids where name = 'shared')), 'en', 'the check keeps the owner language');
select is((select authors from public.books where id = (select id from ids where name = 'shared')), array['Source Writer']::text[], 'an unedited field still takes the source value');

-- One marked field stays sticky; every other editable fact still takes the source value.
select tests.act_as((select id from ids where name = 'ada'));
select public.owner_book_update((select id from ids where name = 'x'), '{"title":"T-OWNBK x - Owner edition"}');
reset role;
select is((select owner_edited_fields from public.books where id = (select id from ids where name = 'x')), array['title']::text[], 'only the title is marked sticky');
select throws_ok($$update public.books set cover_url = 'https://evil.example/title-only.jpg' where id = (select id from ids where name = 'x')$$, '23514', null, 'a title-only marker does not authorize an off-list cover');
select ok(public.catalogue_check_save((select id from ids where name = 'x'), '{"title":"T-OWNBK x - Source edition","authors":["Source X Writer"],"description":"Source X description","cover_url":"https://covers.openlibrary.org/b/id/3-L.jpg","published_year":1999,"page_count":222,"publisher":"Source X Publisher","language":"de"}'), 'the partial source check runs');
select is((select title from public.books where id = (select id from ids where name = 'x')), 'T-OWNBK x - Owner edition', 'the conflicting source title does not replace the owner title');
select is((select authors from public.books where id = (select id from ids where name = 'x')), array['Source X Writer']::text[], 'unmarked authors still update');
select is((select cover_url from public.books where id = (select id from ids where name = 'x')), 'https://covers.openlibrary.org/b/id/3-L.jpg', 'an unmarked missing cover still fills');
select is((select published_year::integer from public.books where id = (select id from ids where name = 'x')), 1999, 'an unmarked year still updates');
select is((select page_count from public.books where id = (select id from ids where name = 'x')), 222, 'unmarked pages still update');
select is((select publisher from public.books where id = (select id from ids where name = 'x')), 'Source X Publisher', 'an unmarked publisher still updates');
select is((select language from public.books where id = (select id from ids where name = 'x')), 'de', 'an unmarked language still updates');

-- A mismatch cannot clear the ISBN of a row the owner has edited.
select tests.act_as((select id from ids where name = 'ada'));
select public.owner_book_update((select id from ids where name = 'mismatch'), '{"publisher":"Owner Publisher"}');
reset role;
select ok(public.catalogue_check_mismatch((select id from ids where name = 'mismatch')), 'the mismatch path runs');
select is((select isbn13 from public.books where id = (select id from ids where name = 'mismatch')), '9780306406157', 'the owner-edited row keeps its ISBN');
select ok((select not check_failed and check_unknown from public.books where id = (select id from ids where name = 'mismatch')), 'and stays visible as stored, not unverified');
select is((select publisher from public.books where id = (select id from ids where name = 'mismatch')), 'Owner Publisher', 'and keeps the edited fact');

-- Ordinary null-only fill still works; an upgrade cannot replace an owner cover.
select tests.act_as((select id from ids where name = 'bo'));
select is(public.fill_book_covers(format('[{"book_id":"%s","cover_url":"https://is1-ssl.mzstatic.com/image/thumb/Publication1/1x1bb.jpg"}]', (select id from ids where name = 'covers'))::jsonb), 1, 'an untouched Book still gets a missing cover');
reset role;
select is((select cover_url from public.books where id = (select id from ids where name = 'covers')), 'https://is1-ssl.mzstatic.com/image/thumb/Publication1/1x1bb.jpg', 'the ordinary fill is stored');
select tests.act_as((select id from ids where name = 'ada'));
select public.owner_book_update((select id from ids where name = 'covers'), '{"cover_url":"https://images.example.test/sticky.jpg"}');
select tests.act_as((select id from ids where name = 'bo'));
select is(public.fill_book_covers(format('[{"book_id":"%s","cover_url":"https://is1-ssl.mzstatic.com/image/thumb/Publication2/600x900bb.jpg","replaces":"https://images.example.test/sticky.jpg"}]', (select id from ids where name = 'covers'))::jsonb), 0, 'an Apple upgrade refuses to replace the owner cover');
reset role;
select is((select cover_url from public.books where id = (select id from ids where name = 'covers')), 'https://images.example.test/sticky.jpg', 'the owner cover survives the upgrade');

select finish();
rollback;
