-- Back-fill for a friend's shelf back (docs/parity.md, "A member's shelf"; extends
-- 20261219010000_member_shelf_back_metadata.sql):
--   * One-time backfill: existing catalogue rows that were checked at their source (or whose
--     publisher the instance owner edited) get `publisher_verified = true` when they carry a
--     non-blank publisher. Until now `publisher_verified` was only written by the newer
--     `catalogue_check_save`/`owner_book_update`, so every older source-checked row stayed false
--     and no friend shelf printed an imprint. The owner explicitly approved this UPDATE for
--     existing catalogue rows. `check_unknown`, `check_failed`, unchecked and manual rows are not
--     marked verified.
--   * `private.shelf_book_json` now returns the Book's stored `isbn13` whenever
--     `private.book_shown(p_book)` is true, no longer gated by `private.description_shown`.
--     Unchecked and `check_unknown` Books are shown, so their barcode is no longer lost; failed /
--     mismatched Books are not shown and still get every back field null. `publisher` stays gated
--     by `description_shown` and `publisher_verified`; `genre` is unchanged, and the `else` branch
--     keeps every key null. No other function, table or column changes.

update public.books b
   set publisher_verified = true
 where b.publisher_verified = false
   and b.owner_id is null
   and b.publisher is not null
   and btrim(b.publisher) <> ''
   and (
     'publisher' = any (coalesce(b.owner_edited_fields, '{}'::text[]))
     or (b.checked_at is not null and not b.check_failed and not b.check_unknown)
   );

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
      'isbn13', p_book.isbn13,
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
