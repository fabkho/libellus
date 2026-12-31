CREATE OR REPLACE FUNCTION private.repair_book_work_identity(p_book uuid, p_source book_source, p_format book_format, p_isbn13 text, p_old_work_key text, p_new_work_key text, p_old_work_id uuid, p_new_work_id uuid, p_new_work_wikidata text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_book public.books;
  v_work public.book_works;
  v_old_key text;
  v_canonical_key text;
  v_canonical_wikidata text;
  v_rows integer;
begin
  if p_book is null or p_old_work_id is null or p_new_work_id is null
     or p_old_work_id = p_new_work_id
     or p_old_work_key is null or p_new_work_key is null
     or p_old_work_key = p_new_work_key
     or p_new_work_wikidata is null
     or p_new_work_wikidata !~ '^Q[1-9][0-9]{0,11}$' then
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

  -- Fingerprint both work identities under the locks: the legacy work key, the canonical OL key and
  -- its expected Wikidata item.
  select w.openlibrary_key into v_old_key from public.works w where w.id = p_old_work_id;
  if not found then
    raise exception 'repair_old_work_missing' using errcode = '23514';
  end if;
  if v_old_key is distinct from p_old_work_key then
    raise exception 'repair_old_work_mismatch' using errcode = '23514';
  end if;
  select w.openlibrary_key, w.wikidata_id into v_canonical_key, v_canonical_wikidata
    from public.works w where w.id = p_new_work_id;
  if not found
     or v_canonical_key is distinct from p_new_work_key
     or v_canonical_wikidata is distinct from p_new_work_wikidata then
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
    insert into private.book_identity_pins (book_id, work_id, openlibrary_work_key, wikidata_id, matched_by)
    values (p_book, p_new_work_id, p_new_work_key, p_new_work_wikidata, 'openlibrary')
    on conflict (book_id) do update
      set work_id = excluded.work_id,
          openlibrary_work_key = excluded.openlibrary_work_key,
          wikidata_id = excluded.wikidata_id,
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

  insert into private.book_identity_pins (book_id, work_id, openlibrary_work_key, wikidata_id, matched_by)
  values (p_book, p_new_work_id, p_new_work_key, p_new_work_wikidata, 'openlibrary')
  on conflict (book_id) do update
    set work_id = excluded.work_id,
        openlibrary_work_key = excluded.openlibrary_work_key,
        wikidata_id = excluded.wikidata_id,
        matched_by = excluded.matched_by;

  return 'repaired';
end;
$function$
;
comment on function private.repair_book_work_identity(p_book uuid, p_source book_source, p_format book_format, p_isbn13 text, p_old_work_key text, p_new_work_key text, p_old_work_id uuid, p_new_work_id uuid, p_new_work_wikidata text) is 'Guarded transactional repair of one Catalogue Book''s work key and book_works mapping, plus its private.book_identity_pins row. Verifies both work keys and the canonical Wikidata item under locks. Absent/already-correct are no-ops; mismatches and conflicts raise.';
