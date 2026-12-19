-- Corrections to 20261219010000_member_shelf_back_metadata.sql after review:
--
-- 1. `publisher` is not source-verified today: `catalogue_book_for` keeps the member's snapshot
--    `publisher`, and `catalogue_check_save` keeps that stored value when the source gives none (as
--    Apple always does). Add `public.books.publisher_verified`, set only when the source check (or the
--    instance owner's edit) wrote the imprint; the shelf projection withholds an unverified publisher.
-- 2. The back-cover metadata belongs only to `member_finished`, the friend shelf page's answer.
--    Revert `private.reading_page_book_json` to its pre-20261219010000 shape (the shared feed,
--    profile preview, recent likes, both-read, reading page and cards use it), and add
--    `private.shelf_book_json` that `member_finished` alone calls. This keeps the genre lookup and
--    the extra fields off unrelated answers.

alter table public.books
  add column if not exists publisher_verified boolean not null default false;

comment on column public.books.publisher_verified is
  'The publisher is from the catalogue source check or the instance owner''s edit, never only a member''s snapshot; social shelf answers withhold the imprint until true.';

-- ------------------------------------------------------------ source check marks the imprint

create or replace function public.catalogue_check_save(p_book uuid, p_result jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_book        public.books;
  v_title       text;
  v_authors     text[];
  v_description text;
  v_cover       text;
  v_publisher   text;
  v_language    text;
  v_format      public.book_format;
  v_pages       integer;
  v_year        integer;
  v_max_year    integer := extract(year from now())::integer + 1;
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object' then
    raise exception 'result_invalid' using errcode = '22023';
  end if;

  if jsonb_typeof(p_result -> 'title') = 'string' then
    v_title := btrim(p_result ->> 'title');
  end if;
  if v_title is null or char_length(v_title) not between 1 and 500 then
    raise exception 'result_invalid' using errcode = '22023';
  end if;

  select * into v_book
    from public.books b
   where b.id = p_book and b.owner_id is null and b.checked_at is null
     for update;
  if not found then
    delete from private.catalogue_check_state where book_id = p_book;
    return false;
  end if;

  -- The source's record must be this Book's: the first member's title is the key the check was
  -- asked by (a real ISBN with another Book's id would otherwise write the other Book under it).
  if not private.catalogue_title_forms(v_book.title) && private.catalogue_title_forms(v_title) then
    perform public.catalogue_check_mismatch(p_book);
    return false;
  end if;

  if jsonb_typeof(p_result -> 'authors') = 'array'
     and jsonb_array_length(p_result -> 'authors') between 1 and 20
     and not exists (select 1 from jsonb_array_elements(p_result -> 'authors') a
                      where jsonb_typeof(a) <> 'string' or char_length(btrim(a #>> '{}')) not between 1 and 200) then
    select array_agg(btrim(a #>> '{}') order by n) into v_authors
      from jsonb_array_elements(p_result -> 'authors') with ordinality as t(a, n);
  end if;

  if jsonb_typeof(p_result -> 'description') = 'string'
     and char_length(p_result ->> 'description') <= 10000 then
    v_description := nullif(btrim(p_result ->> 'description'), '');
  end if;

  if jsonb_typeof(p_result -> 'cover_url') = 'string'
     and char_length(p_result ->> 'cover_url') <= 500
     and (p_result ->> 'cover_url') !~ '[[:space:]]'
     -- The one allow-list (20261022010000): a cover off it is no cover (the books CHECK would refuse the whole update).
     and private.cover_allowed(p_result ->> 'cover_url') then
    v_cover := p_result ->> 'cover_url';
  end if;

  if jsonb_typeof(p_result -> 'publisher') = 'string'
     and char_length(btrim(p_result ->> 'publisher')) between 1 and 200 then
    v_publisher := btrim(p_result ->> 'publisher');
  end if;

  if jsonb_typeof(p_result -> 'language') = 'string' and (p_result ->> 'language') ~ '^[a-z]{2,3}$' then
    v_language := p_result ->> 'language';
  end if;

  if jsonb_typeof(p_result -> 'format') = 'string'
     and (p_result ->> 'format') in ('hardcover', 'paperback', 'ebook', 'audiobook') then
    v_format := (p_result ->> 'format')::public.book_format;
  end if;

  -- Pages and year: the source's when it has them, else the Book's own, if plausible.
  if jsonb_typeof(p_result -> 'page_count') = 'number' and (p_result ->> 'page_count') ~ '^[0-9]{1,5}$'
     and (p_result ->> 'page_count')::integer between 1 and 10000 then
    v_pages := (p_result ->> 'page_count')::integer;
  elsif v_book.page_count between 1 and 10000 then
    v_pages := v_book.page_count;
  end if;

  if jsonb_typeof(p_result -> 'published_year') = 'number' and (p_result ->> 'published_year') ~ '^[0-9]{1,4}$'
     and (p_result ->> 'published_year')::integer between 1000 and v_max_year then
    v_year := (p_result ->> 'published_year')::integer;
  elsif v_book.published_year between 1000 and v_max_year then
    v_year := v_book.published_year;
  end if;

  update public.books b
     set title = case when 'title' = any (b.owner_edited_fields) then b.title else v_title end,
         authors = coalesce(v_authors, b.authors, '{}'),
         description = v_description,
         -- One Book, one cover: the Book's own cover stays, the source's only fills a missing one (as
         -- fill_book_covers does). Its hash and colours stay with it; a filled cover has none yet.
         cover_url = coalesce(b.cover_url, v_cover),
         cover_thumbhash = case when b.cover_url is not null then b.cover_thumbhash end,
         cover_dominant = case when b.cover_url is not null then b.cover_dominant end,
         cover_secondary = case when b.cover_url is not null then b.cover_secondary end,
         publisher = case when 'publisher' = any (b.owner_edited_fields) then b.publisher else coalesce(v_publisher, b.publisher) end,
         publisher_verified = case
           when 'publisher' = any (b.owner_edited_fields) then true
           when v_publisher is not null then true
           else b.publisher_verified
         end,
         language = case when 'language' = any (b.owner_edited_fields) then b.language else coalesce(v_language, b.language) end,
         format = coalesce(v_format, b.format),
         page_count = case when 'page_count' = any (b.owner_edited_fields) then b.page_count else v_pages end,
         published_year = case when 'published_year' = any (b.owner_edited_fields) then b.published_year else v_year end,
         checked_at = now(),
         check_failed = false
   where b.id = p_book;

  delete from private.catalogue_check_state where book_id = p_book;
  return true;
end;
$$
;

-- ------------------------------------------------------------ owner's edit marks the imprint

create or replace function public.owner_book_update(p_book_id uuid, p_payload jsonb)
returns table(id uuid, title text, authors text[], isbn13 text, isbn10 text, cover_url text, cover_thumbhash text, cover_dominant text, cover_secondary text, published_year smallint, page_count integer, publisher text, language text)
language plpgsql
security definer
set search_path TO ''
as $$
#variable_conflict use_column
declare
  v_book          public.books;
  v_fields        text[] := '{}';
  v_cover         boolean := false;
  v_cover_url     text;
  v_thumbhash     text;
  v_dominant      text;
  v_secondary     text;
  v_title         text;
  v_year          smallint;
  v_pages         integer;
  v_publisher     text;
  v_language      text;
  v_has_title     boolean := false;
  v_has_year      boolean := false;
  v_has_pages     boolean := false;
  v_has_publisher boolean := false;
  v_has_language  boolean := false;
begin
  if not private.is_instance_owner() then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'book_invalid' using errcode = '22023';
  end if;

  select * into v_book from public.books b
   where b.id = p_book_id and b.owner_id is null
   for update;
  if not found then
    raise exception 'book_not_found' using errcode = 'P0002';
  end if;

  -- The four cover columns are one group. A non-null URL replaces the group;
  -- missing/null image descriptions become null rather than describing the old
  -- picture. A null/omitted URL leaves the whole group unchanged.
  v_cover := p_payload ? 'cover_url' and jsonb_typeof(p_payload -> 'cover_url') is distinct from 'null';
  if v_cover then
    if jsonb_typeof(p_payload -> 'cover_url') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_cover_url := btrim(p_payload ->> 'cover_url');
    if v_cover_url !~ '^https://\S+$' or char_length(v_cover_url) > 2000 then
      raise exception 'book_invalid' using errcode = '22023';
    end if;

    if p_payload ? 'cover_thumbhash' and jsonb_typeof(p_payload -> 'cover_thumbhash') is distinct from 'null'
       and jsonb_typeof(p_payload -> 'cover_thumbhash') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_thumbhash := nullif(btrim(p_payload ->> 'cover_thumbhash'), '');
    if v_thumbhash is not null and (char_length(v_thumbhash) > 200 or v_thumbhash !~ '^[A-Za-z0-9+/=]+$') then
      raise exception 'book_invalid' using errcode = '22023';
    end if;

    if p_payload ? 'cover_dominant' and jsonb_typeof(p_payload -> 'cover_dominant') is distinct from 'null'
       and jsonb_typeof(p_payload -> 'cover_dominant') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    if p_payload ? 'cover_secondary' and jsonb_typeof(p_payload -> 'cover_secondary') is distinct from 'null'
       and jsonb_typeof(p_payload -> 'cover_secondary') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_dominant := lower(nullif(btrim(p_payload ->> 'cover_dominant'), ''));
    v_secondary := lower(nullif(btrim(p_payload ->> 'cover_secondary'), ''));
    if (v_dominant is not null and v_dominant !~ '^#[0-9a-f]{6}$')
       or (v_secondary is not null and v_secondary !~ '^#[0-9a-f]{6}$') then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_fields := array_append(v_fields, 'cover_url');
  elsif (p_payload ? 'cover_thumbhash' and jsonb_typeof(p_payload -> 'cover_thumbhash') is distinct from 'null')
     or (p_payload ? 'cover_dominant' and jsonb_typeof(p_payload -> 'cover_dominant') is distinct from 'null')
     or (p_payload ? 'cover_secondary' and jsonb_typeof(p_payload -> 'cover_secondary') is distinct from 'null') then
    raise exception 'book_invalid' using errcode = '22023';
  end if;

  if p_payload ? 'title' and jsonb_typeof(p_payload -> 'title') is distinct from 'null' then
    if jsonb_typeof(p_payload -> 'title') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_title := btrim(p_payload ->> 'title');
    if char_length(v_title) not between 1 and 500 then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_has_title := true;
    v_fields := array_append(v_fields, 'title');
  end if;

  if p_payload ? 'published_year' and jsonb_typeof(p_payload -> 'published_year') is distinct from 'null' then
    if jsonb_typeof(p_payload -> 'published_year') <> 'number'
       or (p_payload ->> 'published_year') !~ '^[0-9]{1,4}$'
       or (p_payload ->> 'published_year')::integer not between 1 and 2100 then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_year := (p_payload ->> 'published_year')::smallint;
    v_has_year := true;
    v_fields := array_append(v_fields, 'published_year');
  end if;

  if p_payload ? 'page_count' and jsonb_typeof(p_payload -> 'page_count') is distinct from 'null' then
    if jsonb_typeof(p_payload -> 'page_count') <> 'number'
       or (p_payload ->> 'page_count') !~ '^[0-9]{1,5}$'
       or (p_payload ->> 'page_count')::integer not between 1 and 99999 then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_pages := (p_payload ->> 'page_count')::integer;
    v_has_pages := true;
    v_fields := array_append(v_fields, 'page_count');
  end if;

  if p_payload ? 'publisher' and jsonb_typeof(p_payload -> 'publisher') is distinct from 'null' then
    if jsonb_typeof(p_payload -> 'publisher') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_publisher := btrim(p_payload ->> 'publisher');
    if char_length(v_publisher) not between 1 and 500 then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_has_publisher := true;
    v_fields := array_append(v_fields, 'publisher');
  end if;

  if p_payload ? 'language' and jsonb_typeof(p_payload -> 'language') is distinct from 'null' then
    if jsonb_typeof(p_payload -> 'language') <> 'string' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_language := lower(btrim(p_payload ->> 'language'));
    if v_language !~ '^[a-z]{2,3}$' then
      raise exception 'book_invalid' using errcode = '22023';
    end if;
    v_has_language := true;
    v_fields := array_append(v_fields, 'language');
  end if;

  if cardinality(v_fields) = 0 then
    return query
      select b.id, b.title, b.authors, b.isbn13, b.isbn10,
             b.cover_url, b.cover_thumbhash, b.cover_dominant, b.cover_secondary,
             b.published_year, b.page_count, b.publisher, b.language
        from public.books b where b.id = p_book_id;
    return;
  end if;

  update public.books b
     set cover_url = case when v_cover then v_cover_url else b.cover_url end,
         cover_thumbhash = case when v_cover then v_thumbhash else b.cover_thumbhash end,
         cover_dominant = case when v_cover then v_dominant else b.cover_dominant end,
         cover_secondary = case when v_cover then v_secondary else b.cover_secondary end,
         title = case when v_has_title then v_title else b.title end,
         published_year = case when v_has_year then v_year else b.published_year end,
         page_count = case when v_has_pages then v_pages else b.page_count end,
         publisher = case when v_has_publisher then v_publisher else b.publisher end,
         publisher_verified = case when v_has_publisher then true else b.publisher_verified end,
         language = case when v_has_language then v_language else b.language end,
         owner_edited_fields = array(select distinct unnest(coalesce(b.owner_edited_fields, '{}') || v_fields))
   where b.id = p_book_id;

  return query
    select b.id, b.title, b.authors, b.isbn13, b.isbn10,
           b.cover_url, b.cover_thumbhash, b.cover_dominant, b.cover_secondary,
           b.published_year, b.page_count, b.publisher, b.language
      from public.books b where b.id = p_book_id;
end;
$$
;
comment on function public.owner_book_update(p_book_id uuid, p_payload jsonb) is 'The instance owner''s edit of a shared Catalogue Book: only non-null cover/title/year/pages/publisher/language input is applied. The cover URL replaces its hash and colours as one group. Raises not_owner, book_not_found or book_invalid; no other table is written.';

-- ------------------------------------------------------------ shared social Book JSON

create or replace function private.reading_page_book_json(p_book public.books)
returns jsonb
language sql
stable
set search_path to pg_catalog, public, private
as $$
  select case when private.book_shown(p_book) then
    jsonb_build_object(
      'id', p_book.id,
      'title', p_book.title,
      'authors', to_jsonb(p_book.authors),
      'published_year', p_book.published_year,
      -- Withheld until the server's check has read it at its source (private.description_shown),
      -- as `member_reading_record` already withholds it.
      'description', case when private.description_shown(p_book) then p_book.description end,
      'cover_url', case when private.cover_shown(p_book) then p_book.cover_url end,
      'cover_thumbhash', case when private.cover_shown(p_book) then p_book.cover_thumbhash end,
      'cover_dominant', case when private.cover_shown(p_book) then p_book.cover_dominant end,
      'cover_secondary', case when private.cover_shown(p_book) then p_book.cover_secondary end,
      -- Our own copy of that cover (20261108010000, docs/plans/owned-covers.md §4): the image is
      -- c/<cover_key>/<width> for each of cover_widths. Gated as the URL is: a hidden cover hides its key too.
      'cover_key', case when private.cover_shown(p_book) then p_book.cover_key end,
      'cover_widths', case when private.cover_shown(p_book) then p_book.cover_widths end
    )
  else
    jsonb_build_object(
      'id', p_book.id,
      'title', null,
      'authors', '[]'::jsonb,
      'published_year', null,
      'cover_url', null,
      'cover_thumbhash', null,
      'cover_dominant', null,
      'cover_secondary', null,
      'cover_key', null,
      'cover_widths', null,
      'description', null,
      'unverified', true
    )
  end
$$;

revoke all on function private.reading_page_book_json(public.books) from public, anon, authenticated;

-- ------------------------------------------------------------ shelf-only Book JSON

create or replace function private.shelf_book_json(p_book public.books)
returns jsonb
language sql
stable
set search_path = pg_catalog, public, private
as $$
  select case when private.book_shown(p_book) then
    private.social_book_json(p_book) || jsonb_build_object(
      -- The three extra back-cover fields: only member_finished (the friend shelf page) asks for
      -- this projection; feed, profile preview, recent likes, both-read and public pages do not.
      'isbn13', case when private.description_shown(p_book) then p_book.isbn13 end,
      'publisher', case when private.description_shown(p_book) and p_book.publisher_verified then p_book.publisher end,
      'genre', (select g.label
                  from public.book_genres bg
                  join public.genres g on g.id = bg.genre_id
                 where bg.book_id = p_book.id
                 order by bg.rank
                 limit 1)
    )
  else
    private.social_book_json(p_book) || jsonb_build_object(
      'isbn13', null,
      'publisher', null,
      'genre', null
    )
  end
$$;

revoke all on function private.shelf_book_json(public.books) from public, anon, authenticated;

-- ------------------------------------------------------------ member_finished uses it

create or replace function public.member_finished(p_member uuid, p_after jsonb default null::jsonb, p_limit integer default 100)
returns jsonb
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public', 'private', 'pg_temp'
as $function$
declare
  v_caller uuid := auth.uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 100), 1), 150);
  v_s      public.social_settings;
  v_result jsonb;
  v_day    date;
  v_at     timestamptz;
  v_entry  uuid;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  -- A JSON null is no cursor (the first page), whether it arrives as SQL null or as jsonb 'null'. Anything
  -- else must be { day: date, at: timestamp, entry: uuid }; a value that is not is after_invalid, as
  -- book_readers refuses one.
  if p_after is not null and jsonb_typeof(p_after) <> 'null' then
    if jsonb_typeof(p_after) <> 'object'
       or jsonb_typeof(p_after -> 'day') is distinct from 'string'
       or jsonb_typeof(p_after -> 'at') is distinct from 'string'
       or jsonb_typeof(p_after -> 'entry') is distinct from 'string' then
      raise exception 'after_invalid' using errcode = '22023';
    end if;
    begin
      v_day := (p_after ->> 'day')::date;
      v_at := (p_after ->> 'at')::timestamptz;
      v_entry := (p_after ->> 'entry')::uuid;
    exception when others then
      raise exception 'after_invalid' using errcode = '22023';
    end;
  end if;

  -- Her profile's two questions, in its order: nobody she cannot see, and no finished read while her
  -- *Finished* switch is off (null, as member_want answers with Want to read off).
  if not private.visible(v_caller, p_member) then
    return null;
  end if;
  v_s := private.social_of(p_member);
  if not v_s.show_finished then
    return null;
  end if;

  with closed as (
    select e.id as entry_id, e.book_id, s.id as session_id, s.ended_on, s.created_at,
           s.rating, s.review, s.review_spoilers
      from public.library_entries e
      join public.reading_sessions s on s.entry_id = e.id and s.outcome = 'finished'
     where e.member_id = p_member and not e.hidden
  ), latest as (
    -- One row per entry: her latest finished read of it, as `member_profile` has it.
    select distinct on (c.entry_id) c.*
      from closed c
     order by c.entry_id, c.ended_on desc nulls last, c.created_at desc
  ), keyed as (
    -- The sort key as one value, so the keyset compares a single day (a read with no end date sorts last,
    -- the sentinel is the earliest day there is).
    select l.*, coalesce(l.ended_on, date '0001-01-01') as dk
      from latest l
  ), page as (
    select k.*, row_number() over (order by k.dk desc, k.created_at desc, k.entry_id) as n
      from keyed k
     where v_day is null
        or k.dk < v_day
        or (k.dk = v_day and (k.created_at < v_at or (k.created_at = v_at and k.entry_id > v_entry)))
     order by k.dk desc, k.created_at desc, k.entry_id
     limit v_limit + 1
  )
  select jsonb_build_object(
           'total', (select count(*) from keyed),
           'items', coalesce((select jsonb_agg(
                        jsonb_build_object(
                          'book', private.shelf_book_json(b),
                          'endedOn', g.ended_on,
                          'rating', case when v_s.show_ratings then g.rating end,
                          'review', case when v_s.show_reviews then g.review end,
                          'sessionId', g.session_id,
                          'spoilers', (v_s.show_reviews and g.review is not null and g.review_spoilers),
                          'folded', (v_s.show_reviews and g.review is not null
                                     and private.review_folded(v_caller, p_member, g.book_id, g.review_spoilers)),
                          'likes', private.like_count(g.session_id),
                          'liked', private.liked_by(v_caller, g.session_id)
                        ) order by g.n)
                      from page g
                      join public.books b on b.id = g.book_id
                     where g.n <= v_limit), '[]'::jsonb),
           'next', (select jsonb_build_object('day', g.dk::text, 'at', g.created_at, 'entry', g.entry_id)
                      from page g
                     where g.n = v_limit and exists (select 1 from page h where h.n > v_limit))
         )
    into v_result;

  return v_result;
end;
$function$
;
comment on function public.member_finished(p_member uuid, p_after jsonb, p_limit integer) is 'Her whole finished history as member_profile''s finished rows, in its order (ended_on desc nulls last, created_at desc, entry_id), one per Library entry, and behind its guards: private.visible, her Finished switch (null with it off) and not library_entries.hidden. A keyset page (next = the next p_after), 100 by default and 150 at most; total is how many rows she has.';
