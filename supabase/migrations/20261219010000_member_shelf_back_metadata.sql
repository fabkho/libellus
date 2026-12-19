-- A friend's shelf prints the rest of the Book's back (docs/parity.md, "A member's shelf"): the
-- drawn back of a Book reads from `isbn13` (the real EAN-13 barcode), `publisher` (the imprint),
-- `genre` (the shelf category) and `description` (the blurb), besides the title and author.
--
-- `private.reading_page_book_json` (the Book JSON of every social answer — feed, member_profile,
-- member_finished via `social_book_json`, the public reading page) already gained the gated blurb
-- (20261129010000_shelf_book_description.sql). It had neither the edition's ISBN and publisher
-- nor a category, so a friend's Book backs were left without the barcode, imprint and genre line.
--
-- This adds:
--   * `isbn13` and `publisher`, gated by `private.description_shown` exactly as the blurb is: only
--     once the catalogue check has read the Book at its source. An unchecked Book hands out no
--     edition facts a member sent.
--   * `genre`: the Book's primary computed genre's English label (`book_genres` rank 1, `genres.label`),
--     the category Regal sets in caps on the back. It is server-computed (never a member's word) and
--     gated by `book_shown` only, as the Book page's own genre list already is.
--
-- The `else` branch keeps every key of the shape, null, as it was: a Book that is not shown stays
-- `unverified` with nothing at all. Every caller of `reading_page_book_json` gains the fields at once.

create or replace function private.reading_page_book_json(p_book public.books)
returns jsonb
language sql
stable
set search_path = pg_catalog, public, private
as $$
  select case when private.book_shown(p_book) then
    jsonb_build_object(
      'id', p_book.id,
      'title', p_book.title,
      'authors', to_jsonb(p_book.authors),
      'published_year', p_book.published_year,
      -- Withheld until the server's check has read the Book at its source (private.description_shown).
      'isbn13', case when private.description_shown(p_book) then p_book.isbn13 end,
      'publisher', case when private.description_shown(p_book) then p_book.publisher end,
      -- The shelf category, first ranked computed genre's English label.
      'genre', (select g.label
                  from public.book_genres bg
                  join public.genres g on g.id = bg.genre_id
                 where bg.book_id = p_book.id
                 order by bg.rank
                 limit 1),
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
      'isbn13', null,
      'publisher', null,
      'genre', null,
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
