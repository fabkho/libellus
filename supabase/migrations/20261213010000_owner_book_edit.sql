-- The instance owner edits a shared Catalogue Book by ISBN (Settings → Edit book).
--
-- owner_book_for_isbn(isbn) finds the shared row by a valid ISBN-10 or ISBN-13
-- (hyphens and spaces ignored); owner_book_update(id, payload) changes only the
-- cover, title and edition facts the owner sent. Both raise not_owner (42501)
-- for anyone else. A missing or private Book is book_not_found; an unknown ISBN
-- lookup answers no row. Members gain no direct write to books.
--
-- books.owner_edited_fields records which fields the owner has explicitly set.
-- The catalogue check and the Apple cover upgrade respect that marker, so a
-- later source run cannot replace an owner's edit; fields she did not edit keep
-- their existing fill-only-null behaviour. The enrich function itself writes
-- works, authors and genres, not these book columns, and books_enrich only queues
-- inserts. The Open Library function is a read-only proxy.
--
-- A shared cover normally has to be on private.cover_allowed's host list. An
-- owner may instead choose any https URL up to 2000 characters; the broadened
-- books_cover_url_allowed constraint permits that only once cover_url is in
-- owner_edited_fields. Existing rows have no marker and satisfy the old,
-- validated constraint, so this migration changes no existing row.

alter table public.books
  add column owner_edited_fields text[];

comment on column public.books.owner_edited_fields is
  'Fields the instance owner explicitly set through owner_book_update. Catalogue checks and cover upgrades preserve these; null on every existing row.';

alter table public.books drop constraint books_cover_url_allowed;
alter table public.books
  add constraint books_cover_url_allowed check (
    source = 'manual'
    or cover_url is null
    or private.cover_allowed(cover_url)
    or (
      coalesce('cover_url' = any (owner_edited_fields), false)
      and cover_url ~ '^https://\S+$'
      and char_length(cover_url) <= 2000
    )
  ) not valid;
alter table public.books validate constraint books_cover_url_allowed;

-- ------------------------------------------------------------- the owner's read

create function public.owner_book_for_isbn(p_isbn text)
returns table (
  id                uuid,
  title             text,
  authors           text[],
  isbn13            text,
  isbn10            text,
  cover_url         text,
  cover_thumbhash   text,
  cover_dominant    text,
  cover_secondary   text,
  published_year    smallint,
  page_count        integer,
  publisher         text,
  language          text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_compact text := upper(regexp_replace(coalesce(p_isbn, ''), '[\s-]', '', 'g'));
  v_isbn13  text;
  v_isbn10  text;
  v_body    text;
  v_sum     integer := 0;
  v_check   integer;
  i         integer;
begin
  if not private.is_instance_owner() then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  if not public.isbn_valid(v_compact) then
    raise exception 'book_not_found' using errcode = 'P0002';
  end if;

  if char_length(v_compact) = 13 then
    v_isbn13 := v_compact;
    -- A 978 ISBN-13 also names its ISBN-10, for rows that carry only that.
    if v_isbn13 like '978%' then
      v_body := substr(v_isbn13, 4, 9);
      for i in 1..9 loop
        v_sum := v_sum + substr(v_body, i, 1)::integer * (10 - i);
      end loop;
      v_check := (11 - (v_sum % 11)) % 11;
      v_isbn10 := v_body || case when v_check = 10 then 'X' else v_check::text end;
    end if;
  else
    v_isbn10 := v_compact;
    v_body := '978' || substr(v_compact, 1, 9);
    for i in 1..12 loop
      v_sum := v_sum + substr(v_body, i, 1)::integer * case when i % 2 = 1 then 1 else 3 end;
    end loop;
    v_isbn13 := v_body || ((10 - (v_sum % 10)) % 10)::text;
  end if;

  return query
    select b.id, b.title, b.authors, b.isbn13, b.isbn10,
           b.cover_url, b.cover_thumbhash, b.cover_dominant, b.cover_secondary,
           b.published_year, b.page_count, b.publisher, b.language
      from public.books b
     where b.owner_id is null
       and ((v_isbn13 is not null and b.isbn13 = v_isbn13)
         or (v_isbn10 is not null and b.isbn10 = v_isbn10))
     order by case when b.isbn13 = v_isbn13 then 0 else 1 end, b.created_at, b.id
     limit 1;
end;
$$;

comment on function public.owner_book_for_isbn(text) is
  'The instance owner''s shared Catalogue Book by valid ISBN-10 or ISBN-13, ignoring hyphens and spaces. No match answers no row; invalid input and every non-owner call are refused.';

revoke all on function public.owner_book_for_isbn(text) from public, anon;
grant execute on function public.owner_book_for_isbn(text) to authenticated;

-- ------------------------------------------------------------ the owner's write

create function public.owner_book_update(p_book_id uuid, p_payload jsonb)
returns table (
  id                uuid,
  title             text,
  authors           text[],
  isbn13            text,
  isbn10            text,
  cover_url         text,
  cover_thumbhash   text,
  cover_dominant    text,
  cover_secondary   text,
  published_year    smallint,
  page_count        integer,
  publisher         text,
  language          text
)
language plpgsql
volatile
security definer
set search_path = ''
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
         language = case when v_has_language then v_language else b.language end,
         owner_edited_fields = array(select distinct unnest(coalesce(b.owner_edited_fields, '{}') || v_fields))
   where b.id = p_book_id;

  return query
    select b.id, b.title, b.authors, b.isbn13, b.isbn10,
           b.cover_url, b.cover_thumbhash, b.cover_dominant, b.cover_secondary,
           b.published_year, b.page_count, b.publisher, b.language
      from public.books b where b.id = p_book_id;
end;
$$;

comment on function public.owner_book_update(uuid, jsonb) is
  'The instance owner''s edit of a shared Catalogue Book: only non-null cover/title/year/pages/publisher/language input is applied. The cover URL replaces its hash and colours as one group. Raises not_owner, book_not_found or book_invalid; no other table is written.';

revoke all on function public.owner_book_update(uuid, jsonb) from public, anon;
grant execute on function public.owner_book_update(uuid, jsonb) to authenticated;

-- ------------------------------------------------- sticky against catalogue check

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
$$;

create or replace function public.catalogue_check_mismatch(p_book uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_found boolean;
begin
  -- An owner's edit is not evidence that the ISBN names another Book. Keep the
  -- row and every key visible as stored rather than clearing its ISBN and hiding
  -- it as unverified; untouched rows keep the original mismatch rule.
  update public.books
     set checked_at = now(), check_failed = false, check_unknown = true, description = null
   where id = p_book and owner_id is null and checked_at is null
     and coalesce(cardinality(owner_edited_fields), 0) > 0;
  v_found := found;
  if v_found then
    delete from private.catalogue_check_state where book_id = p_book;
    return true;
  end if;

  update public.books
     set checked_at = now(), check_failed = true, description = null,
         isbn13 = null, isbn10 = null, apple_id = null,
         openlibrary_edition_key = null, openlibrary_work_key = null
   where id = p_book and owner_id is null and checked_at is null
     and coalesce(cardinality(owner_edited_fields), 0) = 0;
  v_found := found;
  delete from private.catalogue_check_state where book_id = p_book;
  return v_found;
end;
$$;

-- -------------------------------------------------- sticky against cover upgrades

create or replace function public.fill_book_covers(p_covers jsonb)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member uuid := auth.uid();
  v_item   jsonb;
  v_url    text;
  v_hash   text;
  v_dom    text;
  v_sec    text;
  v_old    text;
  v_id     uuid;
  v_done   integer := 0;
begin
  if v_member is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_covers is null or jsonb_typeof(p_covers) <> 'array' or jsonb_array_length(p_covers) > 200 then
    raise exception 'covers_invalid' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_covers) loop
    v_url  := nullif(btrim(v_item ->> 'cover_url'), '');
    v_hash := nullif(btrim(v_item ->> 'cover_thumbhash'), '');
    v_dom  := lower(nullif(btrim(v_item ->> 'cover_dominant'), ''));
    v_sec  := lower(nullif(btrim(v_item ->> 'cover_secondary'), ''));
    v_old  := nullif(btrim(v_item ->> 'replaces'), '');
    continue when v_url is null or char_length(v_url) > 500 or not private.cover_allowed(v_url);
    -- An upgrade (`replaces`: the cover the caller saw on the Book) is only ever Apple's artwork, the larger cover.
    continue when v_old is not null and v_url !~* '^https://([a-z0-9-]+\.)+mzstatic\.com(/|$)';
    -- What describes the picture goes with it only when it is well formed; the cover itself does not need it.
    if v_hash is not null and (char_length(v_hash) > 200 or v_hash !~ '^[A-Za-z0-9+/=]+$') then v_hash := null; end if;
    if v_dom is not null and v_dom !~ '^#[0-9a-f]{6}$' then v_dom := null; end if;
    if v_sec is not null and v_sec !~ '^#[0-9a-f]{6}$' then v_sec := null; end if;
    if v_dom is null or v_sec is null then v_dom := null; v_sec := null; end if;

    v_id := null;
    if nullif(v_item ->> 'book_id', '') is not null then
      begin
        v_id := (v_item ->> 'book_id')::uuid;
      exception when invalid_text_representation then
        continue;
      end;
    elsif nullif(v_item ->> 'isbn13', '') is not null then
      select b.id into v_id from public.books b
       where b.owner_id is null and b.isbn13 = regexp_replace(v_item ->> 'isbn13', '[^0-9]', '', 'g');
    end if;
    continue when v_id is null;

    update public.books b
       set cover_url = v_url,
           cover_thumbhash = v_hash,
           cover_dominant = v_dom,
           cover_secondary = v_sec
     where b.id = v_id
       and b.owner_id is null
       -- No cover yet, or (an upgrade) exactly the one the caller replaces: a cover another member upgraded meanwhile stays.
       and (b.cover_url is null or (v_old is not null and b.cover_url = v_old))
       and (v_old is null or not coalesce('cover_url' = any (b.owner_edited_fields), false))
       and exists (select 1 from public.library_entries e where e.book_id = b.id and e.member_id = v_member);
    if found then
      v_done := v_done + 1;
    end if;
  end loop;
  return v_done;
end;
$$;

-- An owner-approved host outside the source allow-list is shown on the same
-- social surfaces as an allowed cover. Google and Hardcover keep their own
-- attribution rules because their URLs are already on private.cover_allowed.
create or replace function private.cover_shown(p_book public.books)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select coalesce(
    (private.cover_allowed(p_book.cover_url)
     and p_book.cover_url !~* '^https://assets\.hardcover\.app(/|$)'
     and p_book.cover_url !~* '^https://books\.google\.com/')
    or (
      not private.cover_allowed(p_book.cover_url)
      and 'cover_url' = any (p_book.owner_edited_fields)
      and p_book.cover_url ~ '^https://\S+$'
      and char_length(p_book.cover_url) <= 2000
    ),
    false)
$$;
