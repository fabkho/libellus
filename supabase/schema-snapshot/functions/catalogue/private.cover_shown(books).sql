CREATE OR REPLACE FUNCTION private.cover_shown(p_book books)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$
;
