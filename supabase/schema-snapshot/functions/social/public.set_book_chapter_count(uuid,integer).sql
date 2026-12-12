CREATE OR REPLACE FUNCTION public.set_book_chapter_count(p_book uuid, p_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_caller uuid := auth.uid();
  v_owner  uuid;
  v_key    text;
  v_room   public.rooms;
  v_parts  integer;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select b.owner_id into v_owner from public.books b where b.id = p_book;
  if not found or (v_owner is not null and v_owner <> v_caller) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  v_key := private.book_work_key(p_book);
  if v_key is null then
    raise exception 'notes_unavailable' using errcode = '22023';
  end if;
  if p_count is null or p_count not between 1 and 300 then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  if not private.has_work(v_caller, v_key) then
    raise exception 'notes_need_book' using errcode = 'PT403';
  end if;

  -- There is nothing to correct while nobody has made the chapters (set_book_chapters makes them).
  v_room := private.notes_room_for(p_book);
  if v_room.id is null then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  -- The room's lock, the one add_book_chapters takes: a concurrent add or correct waits here.
  perform private.notes_lock('notes_room', v_room.id::text);
  select count(*)::integer into v_parts from public.room_sections s where s.room_id = v_room.id and s.kind = 'part';

  if p_count <> v_parts then
    -- The gate: one note anywhere in the Book's chapters, and no member edits the count (either way).
    -- Book-level, so the answer never says which chapter holds it.
    if exists (select 1 from public.room_messages m
                 join public.room_sections s on s.id = m.section_id
                where s.room_id = v_room.id and s.kind = 'part') then
      raise exception 'chapter_has_notes' using errcode = 'PT409';
    end if;

    perform private.note_rate(v_caller, 'chapters', 20, interval '1 day');
    if p_count > v_parts then
      update public.room_sections set position = (p_count + 1)::smallint where room_id = v_room.id and kind = 'end';
      insert into public.room_sections (room_id, position, kind)
      select v_room.id, k::smallint, 'part' from generate_series(v_parts + 1, p_count) k;
    else
      delete from public.room_sections where room_id = v_room.id and kind = 'part' and position > p_count;
      update public.room_sections set position = (p_count + 1)::smallint where room_id = v_room.id and kind = 'end';
    end if;
  end if;

  return jsonb_build_object('chapterCount', p_count, 'was', v_parts);
end;
$function$
;
