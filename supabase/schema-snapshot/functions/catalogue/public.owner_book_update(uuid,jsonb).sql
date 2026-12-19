CREATE OR REPLACE FUNCTION public.owner_book_update(p_book_id uuid, p_payload jsonb)
 RETURNS TABLE(id uuid, title text, authors text[], isbn13 text, isbn10 text, cover_url text, cover_thumbhash text, cover_dominant text, cover_secondary text, published_year smallint, page_count integer, publisher text, language text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
comment on function public.owner_book_update(p_book_id uuid, p_payload jsonb) is 'The instance owner''s edit of a shared Catalogue Book: only non-null cover/title/year/pages/publisher/language input is applied. The cover URL replaces its hash and colours as one group. Raises not_owner, book_not_found or book_invalid; no other table is written.';
