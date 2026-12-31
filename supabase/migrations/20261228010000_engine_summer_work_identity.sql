-- Engine Summer: join the owner's Apple ebook row to the canonical Open Library work
-- OL482569W, and pin the corrected identity so a stale enrichment save cannot undo it.
--
-- The verified catalogue row:
--   books.id = cd48237a-0942-4526-958b-5a1d8a51e495
--   source = apple, format = ebook, isbn13 = 9780575082953,
--   openlibrary_edition_key is null, openlibrary_work_key = OL35684359W,
--   book_works.work_id = 85c9966a-e8a8-4eb7-a7f7-02475f6c6ea4, matched_by = openlibrary
-- and the canonical work:
--   works.id = d72190c9-1d1e-4f1c-bc26-90688d11a2e1, works.openlibrary_key = OL482569W.
--
-- Only books.openlibrary_work_key and that book_works.work_id change. Edition key, covers, reviews,
-- sessions, library entries, enrichment timestamps, work rows, authors, series and rooms are not
-- touched. The rewrite is guarded and transactional: an absent target is a deliberate no-op, an
-- already-correct target is a no-op (still pinned), and any mismatched state or conflict fails closed.
-- A pin in private.book_identity_pins makes public.enrich_save ignore stale/empty/old-key book work
-- payloads for the pinned Book, so an in-flight enrichment response cannot put the mapping back.
--
-- Data touch: at most one books row (openlibrary_work_key) and one book_works row (work_id); one pin
-- row only when the verified catalogue object exists. Schema: one private table, one private repair
-- function, and public.enrich_save replaced with the pin check.

set local lock_timeout = '5s';

-- --------------------------------------------------------------- identity pins

-- A verified canonical work identity for a Catalogue Book. Only a guarded migration inserts these;
-- service_role writes through enrich_save, which honours the pin. No client role may read or write.
create table private.book_identity_pins (
  book_id              uuid primary key references public.books (id) on delete cascade,
  work_id              uuid not null references public.works (id) on delete restrict,
  openlibrary_work_key text not null check (openlibrary_work_key ~ '^OL[1-9][0-9]{0,11}W$'),
  matched_by           text not null check (matched_by in ('openlibrary', 'isbn')),
  created_at           timestamptz not null default now()
);

comment on table private.book_identity_pins is
  'Verified canonical work identity for a Catalogue Book (guarded migrations only). enrich_save keeps '
  'this book_works mapping and ignores stale/empty/conflicting payloads for the pinned Book.';

revoke all on private.book_identity_pins from public, anon, authenticated, service_role;

-- ------------------------------------------------------ guarded repair routine

-- Repairs the verified catalogue object's work key and mapping, then pins the canonical identity.
-- Arguments make the guard exerciseable with synthetic fixtures in pgTAP; the migration calls it with
-- the verified catalogue constants only. Returns 'absent', 'already_correct' or 'repaired'.
-- Locks in a fixed order: target books row, both referenced works rows ordered by id, book_works row.
create function private.repair_book_work_identity(
  p_book uuid,
  p_source public.book_source,
  p_format public.book_format,
  p_isbn13 text,
  p_old_work_key text,
  p_new_work_key text,
  p_old_work_id uuid,
  p_new_work_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_book public.books;
  v_work public.book_works;
  v_canonical_key text;
  v_rows integer;
begin
  if p_book is null or p_old_work_id is null or p_new_work_id is null
     or p_old_work_id = p_new_work_id
     or p_old_work_key is null or p_new_work_key is null
     or p_old_work_key = p_new_work_key then
    raise exception 'repair_arguments_invalid' using errcode = '23514';
  end if;

  perform set_config('lock_timeout', '5s', true);

  -- 1. The target Book, if this instance has one (an unrelated instance is a deliberate no-op).
  select b.* into v_book from public.books b where b.id = p_book for update;
  if not found then
    return 'absent';
  end if;

  -- 2. Both referenced works, in a stable id order.
  perform 1 from public.works w where w.id in (p_old_work_id, p_new_work_id) order by w.id for update;

  -- 3. The target mapping.
  select bw.* into v_work from public.book_works bw where bw.book_id = p_book for update;

  if not exists (select 1 from public.works w where w.id = p_old_work_id) then
    raise exception 'repair_old_work_missing' using errcode = '23514';
  end if;
  select w.openlibrary_key into v_canonical_key from public.works w where w.id = p_new_work_id;
  if v_canonical_key is distinct from p_new_work_key then
    raise exception 'repair_canonical_work_mismatch' using errcode = '23514';
  end if;

  -- The catalogue object's fingerprint; a changed row is not this repair.
  if v_book.owner_id is not null
     or v_book.source is distinct from p_source
     or v_book.format is distinct from p_format
     or v_book.isbn13 is distinct from p_isbn13
     or v_book.openlibrary_edition_key is not null then
    raise exception 'repair_book_mismatch' using errcode = '23514';
  end if;

  -- Already converted completely: no data write, just make sure the pin is present.
  if v_book.openlibrary_work_key = p_new_work_key then
    if v_work.book_id is null or v_work.work_id is distinct from p_new_work_id
       or v_work.matched_by is distinct from 'openlibrary' then
      raise exception 'repair_partial_state' using errcode = '23514';
    end if;
    insert into private.book_identity_pins (book_id, work_id, openlibrary_work_key, matched_by)
    values (p_book, p_new_work_id, p_new_work_key, 'openlibrary')
    on conflict (book_id) do update
      set work_id = excluded.work_id,
          openlibrary_work_key = excluded.openlibrary_work_key,
          matched_by = excluded.matched_by;
    return 'already_correct';
  end if;

  if v_book.openlibrary_work_key is distinct from p_old_work_key then
    raise exception 'repair_work_key_mismatch' using errcode = '23514';
  end if;
  if v_work.book_id is null or v_work.work_id is distinct from p_old_work_id
     or v_work.matched_by is distinct from 'openlibrary' then
    raise exception 'repair_mapping_mismatch' using errcode = '23514';
  end if;

  -- Conflicts: another catalogue row holding the legacy key, or a persistent room keyed to this
  -- Book or either work UUID. Neither is migrated silently.
  if exists (select 1 from public.books b
              where b.id <> p_book and b.openlibrary_work_key = p_old_work_key) then
    raise exception 'repair_work_key_conflict' using errcode = '23514';
  end if;
  if exists (select 1 from public.rooms r
              where r.book_id = p_book
                 or r.work_key in ('b:' || p_book::text,
                                   'w:' || p_old_work_id::text,
                                   'w:' || p_new_work_id::text)) then
    raise exception 'repair_room_conflict' using errcode = '23514';
  end if;

  update public.books b
     set openlibrary_work_key = p_new_work_key
   where b.id = p_book
     and b.owner_id is null
     and b.source = p_source
     and b.format is not distinct from p_format
     and b.isbn13 is not distinct from p_isbn13
     and b.openlibrary_edition_key is null
     and b.openlibrary_work_key = p_old_work_key;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'repair_book_update_count' using errcode = '23514';
  end if;

  update public.book_works bw
     set work_id = p_new_work_id
   where bw.book_id = p_book
     and bw.work_id = p_old_work_id
     and bw.matched_by = 'openlibrary';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'repair_mapping_update_count' using errcode = '23514';
  end if;

  insert into private.book_identity_pins (book_id, work_id, openlibrary_work_key, matched_by)
  values (p_book, p_new_work_id, p_new_work_key, 'openlibrary')
  on conflict (book_id) do update
    set work_id = excluded.work_id,
        openlibrary_work_key = excluded.openlibrary_work_key,
        matched_by = excluded.matched_by;

  return 'repaired';
end;
$$;

comment on function private.repair_book_work_identity(uuid, public.book_source, public.book_format, text, text, text, uuid, uuid) is
  'Guarded transactional repair of one Catalogue Book''s work key and book_works mapping, plus its '
  'private.book_identity_pins row. Absent/already-correct are no-ops; mismatches and conflicts raise.';

revoke all on function private.repair_book_work_identity(uuid, public.book_source, public.book_format, text, text, text, uuid, uuid)
  from public, anon, authenticated, service_role;

-- --------------------------------------------------- enrich_save with the pin

create or replace function public.enrich_save(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_book jsonb := p_payload -> 'book';
  v_book_id uuid := (p_payload -> 'book' ->> 'id')::uuid;
  v_work uuid;
  v_author uuid;
  v_authors uuid[] := '{}';
  v_pin private.book_identity_pins;
  v_pinned boolean := false;
  v_pin_work public.works;
  v_payload_work jsonb;
begin
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'authors', '[]')) loop
    v_author := private.enrich_author(v_item);
    if v_author is not null then
      v_authors := v_authors || v_author;
    end if;
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'series', '[]')) loop
    perform private.enrich_series(v_item);
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'works', '[]')) loop
    perform private.enrich_work(v_item);
  end loop;

  if v_book_id is null then
    return jsonb_build_object('authors', to_jsonb(v_authors));
  end if;
  if not exists (select 1 from public.books where id = v_book_id and owner_id is null) then
    delete from private.enrich_queue where book_id = v_book_id;
    return jsonb_build_object('book', null);
  end if;

  select * into v_pin from private.book_identity_pins where book_id = v_book_id;
  v_pinned := found;

  if v_pinned then
    select * into v_pin_work from public.works where id = v_pin.work_id;
    v_payload_work := v_book -> 'work';
    -- A stale/old-key/empty/weak payload must not replace the canonical mapping, authors, genres or
    -- enrichment row. Accept only a payload that names the pinned work by its verified key.
    if jsonb_typeof(v_payload_work) <> 'object'
       or not (
         (nullif(v_payload_work ->> 'openlibrary', '') is not null
          and nullif(v_payload_work ->> 'openlibrary', '') = coalesce(v_pin_work.openlibrary_key, v_pin.openlibrary_work_key))
         or (nullif(v_payload_work ->> 'wikidata', '') is not null
             and v_pin_work.wikidata_id is not null
             and nullif(v_payload_work ->> 'wikidata', '') = v_pin_work.wikidata_id)
       ) then
      delete from private.enrich_queue where book_id = v_book_id;
      return jsonb_build_object(
        'book', v_book_id,
        'work', v_pin.work_id,
        'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                      from public.book_authors a where a.book_id = v_book_id));
    end if;
    v_work := private.enrich_work(v_payload_work);
    if v_work is distinct from v_pin.work_id then
      delete from private.enrich_queue where book_id = v_book_id;
      return jsonb_build_object(
        'book', v_book_id,
        'work', v_pin.work_id,
        'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                      from public.book_authors a where a.book_id = v_book_id));
    end if;
  elsif jsonb_typeof(v_book -> 'work') = 'object' then
    v_work := private.enrich_work(v_book -> 'work');
  end if;

  delete from public.book_works where book_id = v_book_id;
  if v_work is not null then
    insert into public.book_works (book_id, work_id, matched_by)
    values (v_book_id, v_work,
            case when v_pinned then v_pin.matched_by else coalesce(v_book ->> 'matchedBy', 'openlibrary') end);
  end if;

  v_authors := '{}';
  delete from public.book_authors where book_id = v_book_id;
  for v_item in select * from jsonb_array_elements(coalesce(v_book -> 'authors', '[]')) loop
    v_author := private.enrich_author(v_item -> 'author');
    if v_author is not null then
      insert into public.book_authors (book_id, position, author_id)
      values (v_book_id, (v_item ->> 'position')::smallint, v_author)
      on conflict (book_id, position) do nothing;
      v_authors := v_authors || v_author;
      if v_work is not null then
        insert into public.work_authors (work_id, author_id, position)
        values (v_work, v_author, (v_item ->> 'position')::smallint)
        on conflict (work_id, author_id) do nothing;
      end if;
    end if;
  end loop;

  if jsonb_typeof(v_book -> 'genres') = 'array' then
    delete from public.book_genres where book_id = v_book_id;
    insert into public.book_genres (book_id, genre_id, rank, source, confidence, map_version)
    select v_book_id, g ->> 'genre', (g ->> 'rank')::smallint, g ->> 'source', (g ->> 'confidence')::real,
           (v_book ->> 'mapVersion')::integer
      from jsonb_array_elements(v_book -> 'genres') g;
  end if;

  insert into public.book_enrichment (book_id, status, sources, signals, map_version, enriched_at)
  values (v_book_id,
          coalesce(v_book ->> 'status', 'enriched'),
          array(select jsonb_array_elements_text(coalesce(v_book -> 'sources', '[]'))),
          coalesce(v_book -> 'signals', '[]'),
          (v_book ->> 'mapVersion')::integer,
          now())
  on conflict (book_id) do update
    set status = excluded.status, sources = excluded.sources, signals = excluded.signals,
        map_version = excluded.map_version, enriched_at = excluded.enriched_at;

  delete from private.enrich_queue where book_id = v_book_id;
  return jsonb_build_object('book', v_book_id, 'work', v_work, 'authors', to_jsonb(v_authors));
end;
$$;

revoke all on function public.enrich_save(jsonb) from public, anon, authenticated;
grant execute on function public.enrich_save(jsonb) to service_role;

-- ------------------------------------------------------------ the one row

do $$
declare
  v_status text;
begin
  v_status := private.repair_book_work_identity(
    'cd48237a-0942-4526-958b-5a1d8a51e495'::uuid,
    'apple'::public.book_source,
    'ebook'::public.book_format,
    '9780575082953',
    'OL35684359W',
    'OL482569W',
    '85c9966a-e8a8-4eb7-a7f7-02475f6c6ea4'::uuid,
    'd72190c9-1d1e-4f1c-bc26-90688d11a2e1'::uuid
  );
  if v_status = 'repaired' then
    raise notice 'Engine Summer work identity repaired and pinned';
  elsif v_status = 'already_correct' then
    raise notice 'Engine Summer work identity already canonical; pinned';
  else
    raise notice 'Engine Summer work identity target absent; no-op';
  end if;
end;
$$;
