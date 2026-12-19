CREATE OR REPLACE FUNCTION private.shelf_book_json(p_book books)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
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
$function$
;
