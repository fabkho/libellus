-- A member corrects a Book's chapter count — while the Book has no note at all.
--
-- The rule (the owner decided it on 7 December 2026; it supersedes docs/plans/book-notes.md 2.2
-- "Removing" and the per-chapter rule an earlier draft of this file implemented): the gate is the
-- Book's, not a chapter's. While no chapter of the Book's room holds a single public.room_messages row
-- — anyone's, any audience, a tombstone included — any member with the Book may set the count freely,
-- down or up, removing or adding chapters at the end. Only a row on a 'part' section counts: a note on
-- the room's one 'end' section (*The whole book*) is not in a chapter, and a count change only moves that
-- section's position, never a row of it; a row whose section_id is null belongs to no chapter either, so
-- the join through public.room_sections drops it and it does not block. The moment a part holds one, no
-- member may change the count at all, in either direction; the instance owner always may, through
-- public.owner_set_chapter_count (unchanged: keyed on the room, logged, and still never below the
-- highest chapter holding a note).
--
-- This is the deliberate answer to the concern written into 20261116010000_book_notes.sql:36-39: a
-- member function that removes chapters "would tell her [a chapter with a note] exists", because
-- whether a chapter holds one may depend on notes she cannot see. The owner overruled that concern on
-- purpose: under this gate a refusal no longer depends on where a note is or on which count is asked
-- for, so it says exactly one thing — a chapter of this Book holds a note — and a member probing counts
-- learns nothing about any chapter. The per-chapter rule an earlier draft of this file had did leak:
-- probing counts binary-searched the highest chapter holding a note.
--
--   public.set_book_chapter_count(p_book uuid, p_count integer) returns jsonb
--
-- The permission checks are set_book_chapters' exactly (the same refusals in the same order, same
-- codes), the resize is owner_set_chapter_count's exactly, and the room's lock is the one
-- add_book_chapters takes, so a concurrent add cannot race it. The moderation log is the owner's tool
-- and stays the owner's: this writes nothing but the sections.
--
-- Refusals, as stable messages (the client maps by message): not_signed_in 42501; not_found PT404
-- (a Book that is not hers, or one whose chapters nobody has made yet); notes_unavailable 22023 (a
-- Manual book, no Work); invalid_count 22023 (p_count outside 1..300); notes_need_book PT403 (no
-- entry of the Work in her Library); chapter_has_notes PT409 (a chapter of the Book holds a note, so its
-- chapter count is no member's to change — the message and its code are the ones the per-chapter rule
-- used, the rule behind them is not).
--
-- The answer is owner_set_chapter_count's shape, {"chapterCount": p_count, "was": <parts before>},
-- and a no-op (p_count = the count there is) is not an error — it changes nothing, so it is not the
-- edit the gate refuses, and it does not draw on the rate budget ('chapters', 20 a day, the same
-- bucket set_book_chapters and add_book_chapters draw on, so making and correcting share one budget).
--
-- The page says which of the two she may do: private.notes_page gained "chapterEdit" (below), so the
-- sheet a later slice draws is offered exactly where one of the two calls would be accepted. That
-- function is defined in the applied 20261116010000_book_notes.sql, which is never edited: the whole
-- definition is repeated here with the one field it gained.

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
$$;

-- Signed-in members only, as every notes RPC.
revoke all on function public.set_book_chapter_count(uuid, integer) from public, anon;
grant execute on function public.set_book_chapter_count(uuid, integer) to authenticated;

-- The Notes page of a Work for this viewer (book_notes' answer, and set/add_book_chapters'), with the
-- field the chapter sheet reads: "chapterEdit" is
--   'free'     — no chapter of the room holds a note and she has the Book: set_book_chapter_count takes
--                it (a note on the 'end' section, or on no section, does not close it — the gate above);
--   'override' — the caller is the instance owner: owner_set_chapter_count takes it, whatever is there
--                (it is keyed on the room and asks for nothing else, so it is offered to the owner even
--                without an entry of the Work — 'free' is tried first, the simpler call);
--   null       — neither call would be accepted.
-- Computed here, next to "canWrite", so the sheet cannot offer what the database refuses.
-- One assumption, kept rather than restructured: 'override' asks private.is_instance_owner(), which reads
-- auth.uid(), while 'free' uses p_viewer. The two agree because every caller passes auth.uid() (book_notes,
-- set_book_chapters and add_book_chapters); a caller serving a different viewer would need a viewer-taking
-- owner test.
create or replace function private.notes_page(p_viewer uuid, p_work_key text, p_room uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_me       jsonb;
  v_chapter  integer;
  v_finished boolean;
  v_parts    integer;
  v_notes    boolean;
  v_chapters jsonb;
begin
  if p_room is null then
    return jsonb_build_object('workKey', p_work_key, 'canWrite', private.has_work(p_viewer, p_work_key),
                              'chapterEdit', null, 'room', null);
  end if;

  v_me := private.note_chapter(p_viewer, p_room);
  v_chapter := (v_me ->> 'chapter')::integer;
  v_finished := (v_me ->> 'finished')::boolean;
  select count(*)::integer into v_parts from public.room_sections s where s.room_id = p_room and s.kind = 'part';
  v_notes := exists (select 1 from public.room_messages m
                       join public.room_sections s on s.id = m.section_id
                      where s.room_id = p_room and s.kind = 'part');

  with v as materialized (
    select n.section_id, n.author_id, n.created_at
      from private.visible_notes(p_viewer, p_room) n
     where n.deleted_at is null
  ),
  counts as (
    select v.section_id,
           count(*)::integer as n,
           count(*) filter (where v.author_id <> p_viewer
                              and (c.last_read_at is null or v.created_at > c.last_read_at))::integer as unread
      from v
      left join public.room_cursors c on c.section_id = v.section_id and c.member_id = p_viewer
     group by v.section_id
  ),
  authors as (
    select a.section_id, array_agg(a.author_id order by a.last desc, a.author_id) as ids
      from (select v.section_id, v.author_id, max(v.created_at) as last,
                   row_number() over (partition by v.section_id order by max(v.created_at) desc, v.author_id) as k
              from v group by v.section_id, v.author_id) a
     where a.k <= 3
     group by a.section_id
  ),
  secs as (
    select s.id, s.position, s.kind,
           case when s.kind = 'part' then v_finished or s.position <= v_chapter else v_finished end as open
      from public.room_sections s
     where s.room_id = p_room
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', secs.id,
           'position', secs.position,
           'kind', secs.kind,
           'count', coalesce(counts.n, 0),
           'unread', case when secs.open then coalesce(counts.unread, 0) else 0 end,
           'open', secs.open,
           'faces', case when secs.open and authors.ids is not null
                         then (select jsonb_agg(private.member_card(p_viewer, x.id) order by x.o)
                                 from unnest(authors.ids) with ordinality x(id, o))
                         else '[]'::jsonb end)
         order by secs.position), '[]'::jsonb)
    into v_chapters
    from secs
    left join counts on counts.section_id = secs.id
    left join authors on authors.section_id = secs.id;

  return jsonb_build_object(
    'workKey', p_work_key,
    'canWrite', private.has_work(p_viewer, p_work_key),
    'chapterEdit', case
                     when not v_notes and private.has_work(p_viewer, p_work_key) then 'free'
                     when private.is_instance_owner() then 'override'
                   end,
    'room', jsonb_build_object('id', p_room, 'chapterCount', v_parts, 'me', v_me, 'chapters', v_chapters));
end;
$$;
