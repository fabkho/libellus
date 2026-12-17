-- Her chapter by hand was the one write in the notes room that asked nothing of the caller:
-- set_note_chapter took any notes-room UUID and any chapter number from any signed-in member. Two
-- things wrong with that. A member who held no entry of the Work could still write her own
-- note_positions row in a room, and could tell a live notes room from a dead UUID by the answer
-- (not_found against success). And the argument check ran against the room's chapter count:
-- invalid_chapter said p_chapter was past the last chapter, so a member without the Book could walk
-- the number up and read the exact chapter count of any Book's notes room — the same
-- refusal-granularity leak that 20261211010000_set_book_chapter_count.sql closed for the count
-- itself.
--
-- The gate is the one its siblings have had all along (post_note, book_notes, set_book_chapters,
-- set_book_chapter_count): private.has_work — the caller holds an entry of the Work in her Library.
-- The checks come in the sibling order, the room looked up first and the argument judged last, so a
-- member without the Book gets exactly one answer whatever she asks for and never reaches the
-- count-dependent invalid_chapter. What the write touches does not change (her own note_positions
-- row only), so this is a gate added, not a rewrite. The chapter sheet was already drawn only for a
-- writer (docs/parity.md, *Notes page*), so no screen changes: the database now refuses what the
-- page never offered.
--
--   public.set_note_chapter(p_room uuid, p_chapter integer, p_finished boolean default false) returns jsonb
--
-- Refusals, as stable messages (the client maps by message): not_signed_in 42501; not_found PT404
-- (no such notes room); notes_need_book PT403 (no entry of the Work in her Library — the same
-- message and code post_note refuses a writer without the Book with); invalid_chapter 22023
-- (p_chapter outside 1..the room's parts, now reachable only by a member who holds the Book). The
-- answer is unchanged: private.note_chapter's shape.

create or replace function public.set_note_chapter(p_room uuid, p_chapter integer, p_finished boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_room   public.rooms;
  v_parts  integer;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_room from public.rooms r where r.id = p_room and r.kind = 'notes';
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if not private.has_work(v_caller, v_room.work_key) then
    raise exception 'notes_need_book' using errcode = 'PT403';
  end if;
  select count(*)::integer into v_parts from public.room_sections s where s.room_id = p_room and s.kind = 'part';

  if coalesce(p_finished, false) then
    insert into public.note_positions as p (room_id, member_id, hand_chapter, hand_finished, updated_at)
    values (p_room, v_caller, null, true, now())
    on conflict (room_id, member_id) do update set hand_chapter = null, hand_finished = true, updated_at = now();
  elsif p_chapter is null then
    delete from public.note_positions where room_id = p_room and member_id = v_caller;
  elsif p_chapter between 1 and v_parts then
    insert into public.note_positions as p (room_id, member_id, hand_chapter, hand_finished, updated_at)
    values (p_room, v_caller, p_chapter::smallint, false, now())
    on conflict (room_id, member_id) do update set hand_chapter = excluded.hand_chapter, hand_finished = false,
                                                  updated_at = now();
  else
    raise exception 'invalid_chapter' using errcode = '22023';
  end if;

  return private.note_chapter(v_caller, p_room);
end;
$$;
