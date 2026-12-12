-- A member corrects a Book's chapter count (docs/plans/book-notes.md, 2.2 "Removing": only chapters
-- at the end that hold no note from anyone — a typo of 430 is fixable; a used chapter is never
-- deleted). Until now the count could only ever go up: set_book_chapters is create-only
-- (chapters_already_set), add_book_chapters appends, and the one function that lowers it,
-- owner_set_chapter_count, is gated on private.is_instance_owner(). This is the same resize rule
-- the owner's function implements, for the members the rule was written for.
--
--   public.set_book_chapter_count(p_book uuid, p_count integer) returns jsonb
--
-- The permission checks are set_book_chapters' exactly (the same refusals in the same order, same
-- codes), the resize is owner_set_chapter_count's exactly, and the room's lock is the one
-- add_book_chapters takes, so a concurrent add cannot race it. The moderation log is the owner's
-- tool and stays the owner's: this writes nothing but the sections.
--
-- Refusals, as stable messages (the client maps by message): not_signed_in 42501; not_found PT404
-- (a Book that is not hers, or one whose chapters nobody has made yet); notes_unavailable 22023 (a
-- Manual book, no Work); invalid_count 22023 (p_count outside 1..300); notes_need_book PT403 (no
-- entry of the Work in her Library); chapter_has_notes PT409 (below the highest chapter holding a
-- note — anyone's, a tombstone included: the chapter was used, so it is never deleted).
--
-- The answer is owner_set_chapter_count's shape, {"chapterCount": p_count, "was": <parts before>},
-- and a no-op (p_count = the count there is) is not an error: nothing changes, not even the rate
-- budget ('chapters', 20 a day, the same bucket set_book_chapters and add_book_chapters draw on, so
-- making and correcting share one budget).

create or replace function public.set_book_chapter_count(p_book uuid, p_count integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_owner  uuid;
  v_key    text;
  v_room   public.rooms;
  v_parts  integer;
  v_used   integer;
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
  select coalesce(max(s.position), 0)::integer into v_used
    from public.room_messages m
    join public.room_sections s on s.id = m.section_id
   where s.room_id = v_room.id and s.kind = 'part';
  if p_count < v_used then
    raise exception 'chapter_has_notes' using errcode = 'PT409';
  end if;

  if p_count <> v_parts then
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
$$;

-- Signed-in members only, as every notes RPC.
revoke all on function public.set_book_chapter_count(uuid, integer) from public, anon;
grant execute on function public.set_book_chapter_count(uuid, integer) to authenticated;
