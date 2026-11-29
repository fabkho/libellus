-- A friend's shelf shows a Book's back (docs/parity.md, "A member's shelf"): Regal draws the
-- blurb and the barcode panel from the document's `description`, which `dressed()`
-- (web/app/data/memberShelf.ts) reads from the member lists. The member lists never
-- carried one: `private.reading_page_book_json` (the Book JSON of every social answer —
-- feed, member_profile, member_finished via `social_book_json`, the public reading page
-- and its cards) had no `description` in its shown branch.
--
-- This adds it, gated exactly as the record's own copy is
-- (20261025020000_catalogue_check.sql): `private.description_shown` — only once the
-- catalogue check has read the Book at its source. An unchecked Book hands out no
-- description; a Book that is not shown stays `unverified` with nothing at all, as
-- before. The `else` branch is unchanged.
--
-- Every caller of `reading_page_book_json` gains the gated blurb at once; that is
-- intended — each of those surfaces shows the same Book, and each back should read
-- the same way. No narrower function, no flag.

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
