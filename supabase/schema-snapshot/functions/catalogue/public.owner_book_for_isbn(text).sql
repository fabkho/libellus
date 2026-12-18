CREATE OR REPLACE FUNCTION public.owner_book_for_isbn(p_isbn text)
 RETURNS TABLE(id uuid, title text, authors text[], isbn13 text, isbn10 text, cover_url text, cover_thumbhash text, cover_dominant text, cover_secondary text, published_year smallint, page_count integer, publisher text, language text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
comment on function public.owner_book_for_isbn(p_isbn text) is 'The instance owner''s shared Catalogue Book by valid ISBN-10 or ISBN-13, ignoring hyphens and spaces. No match answers no row; invalid input and every non-owner call are refused.';
