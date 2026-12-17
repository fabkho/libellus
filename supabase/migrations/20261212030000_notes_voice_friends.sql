-- Notes: a voice note at Only me and at Friends (docs/plans/book-notes.md decision 10; docs/parity.md, "Notes, a chapter").
--
-- 20261118010000_notes_private_voice.sql made a voice note the author's own spoken notebook at "Only me": nobody else could ever
-- hear it or know it exists. This migration gives a recording its second audience, **Friends**, chosen per note in the composer as
-- for a text note: the members who may read a Friends note (private.can_see_note: her mutual friends, minus the blocks) may hear its
-- sound. **Everyone stays without voice**: a voice note at `public` is refused (`voice_private_only`, the name the client maps, kept)
-- by post_note_voice and set_note_visibility before anything, by private.room_messages_check, and by the table's check as the
-- backstop. Only me is exactly as it was: a private note's sound is its author's alone.
--
-- What this migration changes (no column, table or index is added, dropped or rewritten; no row is written):
--   checks      room_messages_voice_private is replaced by room_messages_voice_level: a voice note is private or friends.
--   functions   private.note_voice_readable (the storage select rule: the viewers of the live note's row, through
--               private.can_see_note), private.note_json (the voice object to every viewer who may see the note, not only its
--               author), private.room_messages_check (the voice rule), set_note_visibility (widens a voice note to Friends, still
--               refuses Everyone) and post_note_voice (takes the visibility).
--   policy      note_voice_select_author is replaced by note_voice_select_viewers (the same function's new rule). The insert policy
--               and every write path are unchanged (author-only).
--
-- Who may hear what. A Friends voice note is a note like any other at Friends: its row goes to its readers (private.visible_notes /
-- private.can_see_note: her mutual friends, a block on either side takes it away), it counts in the chapter counts and the Book's
-- lines, its quote says "Voice message", and note_messages carries its `voice` object to every reader — while a member who may not
-- see the row still gets nothing of it (the same veiling as a text note). The sound stays in the private bucket `note-voice` (no
-- public URL, ever): the select policy signs it for exactly the readers of the live note's row — its author always, and for a
-- Friends note the same friends who see the row — and for nobody else. The row's viewer set and the policy's are one rule
-- (private.can_see_note), so a note's level is the recording's level and nothing can drift between them.
--
-- Voice answers. post_note_voice takes `p_visibility` (default 'private'): `private` or `friends`, `public` refused with the stable
-- `voice_private_only` (an unknown level is `invalid_visibility`). p_reply_to still answers only her own live note of the same
-- chapter (a voice note is nobody's to answer but hers), and never wider than the note it answers: her private note, whatever its
-- kind, answered at private; or a Friends **voice** note, answered at private or friends. Everything else of the function is as
-- 20261118010000 left it: the same locks, limits, idempotency and refusals. The signature gains one parameter, so the old eight
-- parameter function is dropped and the new one created in this one transaction (a retry under the old call shape posts at Only me,
-- the default).
--
-- Refusals of post_note_voice, as stable messages (the client maps by message): not_signed_in 42501; not_found PT404 (no such room
-- or chapter); notes_need_book PT403; client_id_reused PT409; rate_limited PT429 (the 30 a minute and 300 a day of every note, and
-- 10 voice notes a minute and 100 a day); 22023: invalid_visibility, voice_private_only (she asked for Everyone), client_id_required,
-- voice_invalid (type, length, waveform, or an object name that is not hers), voice_missing (no object at its name), voice_too_large,
-- reply_not_visible (a reply only to her own live note of the chapter: her private one, or a Friends voice note), note_wider_than_parent
-- (an answer wider than the note it answers). Of set_note_visibility: voice_private_only 22023 (she asked for Everyone).
--
-- Safe on a live database: one dropped and re-added check over the small room_messages table (scanned once under the same
-- `lock_timeout` of 5 s as 20261118010000), replaced functions, a dropped and re-created policy and one dropped and re-created
-- function signature; no row is written and nothing else is locked.

set local lock_timeout = '5s';

-- -------------------------------------------------------------------------- the check

-- A voice note is Only me or Friends: Everyone is a text note's audience (the functions say it first, this is the backstop).
alter table public.room_messages drop constraint room_messages_voice_private;
alter table public.room_messages
  add constraint room_messages_voice_level check (kind <> 'voice' or visibility in ('private', 'friends'));

comment on table public.room_messages is
  'Rooms: messages. In a notes room each note has its own visibility (private | friends | public; '
  'members is a buddy room''s), decided for every read by private.can_see_note. A reply is never wider '
  'than the note it answers. A tombstone (deleted_at) keeps its level and nothing it said; moderated = '
  'removed by the owner (the text is in private.note_moderation_log). kind voice (20261118010000): the author''s own '
  'spoken note, Only me or Friends (20261212030000), the sound an object in the private bucket note-voice (voice_*); '
  'its viewers are its listeners.';

comment on column public.room_messages.voice_object is
  'kind voice: the object in the private bucket note-voice, <author>/<room>/<client id>.<m4a|webm|ogg>, told to the viewers of the note. Null otherwise and on a tombstone.';

-- -------------------------------------------------------------------------- the bucket's read rule

-- The select policy: the object is readable for exactly the members who may read the live voice note that points at it (the caller
-- checked in the name's parts and the row, private.can_see_note decides: its author always, the friends of a Friends note, nobody
-- else — a block on either side takes it away). A tombstone points at nothing, so its object cannot be signed even before the sweep
-- has removed it. The name's own author is not asked for here: the row's viewer set is the whole rule.
create or replace function private.note_voice_readable(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_parts  text[] := private.note_voice_parts(p_name);
begin
  if v_caller is null or v_parts is null then
    return false;
  end if;
  return exists (select 1 from public.room_messages m
                   join public.rooms r on r.id = m.room_id
                  where m.author_id = v_parts[1]::uuid and m.client_id = v_parts[3]::uuid
                    and m.voice_object = p_name
                    and m.kind = 'voice' and m.deleted_at is null and m.visibility in ('private', 'friends')
                    and r.kind = 'notes'
                    and private.can_see_note(v_caller, m.id));
end;
$$;

drop policy note_voice_select_author on storage.objects;
create policy note_voice_select_viewers on storage.objects
  for select to authenticated
  using (bucket_id = 'note-voice' and private.note_voice_readable(name));

-- -------------------------------------------------------------------------- the trigger of a note's rules

-- private.room_messages_check as 20261118010000_notes_private_voice.sql left it, one line: a voice note is Only me or Friends
-- (voice_private_only: the functions say it first, the check is the backstop) and a note never changes its kind.
create or replace function private.room_messages_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind   text;
  v_parent public.room_messages;
begin
  select r.kind into v_kind from public.rooms r where r.id = new.room_id;

  if tg_op = 'UPDATE' and new.kind is distinct from old.kind then
    raise exception 'room_message_invalid: a note does not change its kind' using errcode = '23514';
  end if;

  if v_kind = 'notes' then
    if new.visibility = 'members' then
      raise exception 'room_message_invalid: a note is private, friends or public' using errcode = '23514';
    end if;
    if new.section_id is null then
      raise exception 'room_message_invalid: a note is in a chapter' using errcode = '23514';
    end if;
    if new.kind = 'voice' and new.visibility not in ('private', 'friends') then
      raise exception 'voice_private_only' using errcode = '23514';
    end if;
  elsif new.visibility <> 'members' then
    raise exception 'room_message_invalid: a buddy message is for its members' using errcode = '23514';
  elsif new.kind = 'voice' then
    raise exception 'room_message_invalid: a buddy room''s voice is a buddy message' using errcode = '23514';
  end if;

  if new.section_id is not null
     and not exists (select 1 from public.room_sections s where s.id = new.section_id and s.room_id = new.room_id) then
    raise exception 'room_message_invalid: the Section is of another room' using errcode = '23514';
  end if;

  if new.reply_to is not null
     and (tg_op = 'INSERT' or new.reply_to is distinct from old.reply_to
          or new.visibility is distinct from old.visibility
          or new.room_id is distinct from old.room_id or new.section_id is distinct from old.section_id) then
    select * into v_parent from public.room_messages p where p.id = new.reply_to;
    if v_parent.room_id is distinct from new.room_id or v_parent.section_id is distinct from new.section_id then
      raise exception 'room_message_invalid: a reply stays in its thread' using errcode = '23514';
    end if;
    if (new.visibility = 'members') <> (v_parent.visibility = 'members')
       or private.note_level(new.visibility) > private.note_level(v_parent.visibility) then
      raise exception 'note_wider_than_parent' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- -------------------------------------------------------------------------- a note as the API answers it

-- private.note_json as 20261118030000_edit_note.sql left it, one line: `voice` {path, mime, durationMs, peaks} of a live voice note to
-- every viewer who may see the note (the caller checked: note_messages reads only private.visible_notes's rows, the writers answer
-- with their own note), not only its author. A member who may not see the note is never handed this JSON at all (the veiling), and a
-- tombstone keeps no sound.
create or replace function private.note_json(p_viewer uuid, p_note public.room_messages)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_note.id,
    'sectionId', p_note.section_id,
    'clientId', case when p_note.author_id = p_viewer then p_note.client_id end,
    'author', private.member_card(p_viewer, p_note.author_id),
    'mine', p_note.author_id = p_viewer,
    'body', case when p_note.deleted_at is null then p_note.body end,
    'kind', case when p_note.deleted_at is null then 'note'
                 when p_note.moderated then 'moderated'
                 else 'removed' end,
    'visibility', p_note.visibility,
    'effectiveVisibility', case when p_note.visibility = 'public' and not private.notes_public_enabled()
                                then 'friends' else p_note.visibility end,
    'spoiler', p_note.spoiler,
    'createdAt', p_note.created_at,
    'editedAt', case when p_note.deleted_at is null then p_note.edited_at end,
    'quote', case when p_note.reply_to is not null then private.note_quote(p_viewer, p_note.reply_to) end,
    'reactions', case when p_note.deleted_at is not null then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('emoji', x.emoji, 'count', x.n)
                         order by array_position(array['❤️', '😂', '😮', '😢', '🔥', '📚'], x.emoji))
          from (select r.emoji, count(*)::integer as n
                  from public.room_reactions r
                 where r.message_id = p_note.id
                   and (r.member_id = p_viewer or not private.blocked_either(p_viewer, r.member_id))
                 group by r.emoji) x), '[]'::jsonb) end,
    'myReaction', case when p_note.deleted_at is null then
        (select r.emoji from public.room_reactions r where r.message_id = p_note.id and r.member_id = p_viewer) end
  ) || case when p_note.deleted_at is null and p_note.voice_object is not null
            then jsonb_build_object('voice', jsonb_build_object(
                   'path', p_note.voice_object,
                   'mime', p_note.voice_mime,
                   'durationMs', p_note.voice_duration_ms,
                   'peaks', to_jsonb(p_note.voice_peaks)))
            else '{}'::jsonb end
$$;

-- -------------------------------------------------------------------------- set_note_visibility: a voice note is never Everyone

-- set_note_visibility as 20261118010000_notes_private_voice.sql left it, one line: a voice note may be widened to Friends (the
-- parent's rule applies as for any note) and answers voice_private_only to Everyone. Said before anything is read or locked beyond
-- her own row.
create or replace function public.set_note_visibility(p_note uuid, p_visibility text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_row    public.room_messages;
  v_parent text;
  v_level  integer := private.note_level(p_visibility);
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if v_level is null then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;
  select m.* into v_row from public.room_messages m join public.rooms r on r.id = m.room_id
   where m.id = p_note and r.kind = 'notes' and m.author_id = v_caller and m.deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if v_row.kind = 'voice' and p_visibility not in ('private', 'friends') then
    raise exception 'voice_private_only' using errcode = '22023';
  end if;

  perform private.notes_lock('notes_room', v_row.room_id::text);
  select m.* into v_row from public.room_messages m where m.id = p_note for update;
  if v_row.deleted_at is not null then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  if v_level < private.note_level(v_row.visibility) then
    -- Narrowing: the replies first (each to the narrower of its level and the new one), then the note.
    with recursive d as (
      select m.id from public.room_messages m where m.reply_to = p_note
      union
      select m.id from public.room_messages m join d on m.reply_to = d.id
    )
    update public.room_messages m set visibility = p_visibility
      from d
     where m.id = d.id and private.note_level(m.visibility) > v_level;
  elsif v_level > private.note_level(v_row.visibility) then
    if p_visibility = 'public' and not private.notes_public_enabled() then
      raise exception 'notes_public_off' using errcode = 'PT409';
    end if;
    select p.visibility into v_parent from public.room_messages p where p.id = v_row.reply_to;
    if v_parent is not null and v_level > private.note_level(v_parent) then
      raise exception 'note_wider_than_parent' using errcode = '22023';
    end if;
    -- Every move to Everyone is one use of her 30 a day, whenever the note was written: narrowing and
    -- widening again uses another.
    if p_visibility = 'public' then
      perform private.note_rate(v_caller, 'public', 30, interval '24 hours');
    end if;
  end if;

  update public.room_messages set visibility = p_visibility where id = p_note and visibility <> p_visibility
  returning * into v_row;
  if not found then
    select * into v_row from public.room_messages m where m.id = p_note;
  end if;
  return private.note_json(v_caller, v_row);
end;
$$;

-- -------------------------------------------------------------------------- post_note_voice: Only me or Friends

-- Post a voice note she has uploaded, at the audience she chose (p_visibility, default 'private' so the call of the first version
-- keeps its meaning): `private` or `friends`, `public` refused (`voice_private_only`), an unknown level `invalid_visibility`. The rest
-- is as 20261118010000_notes_private_voice.sql left it: p_object must be exactly private.note_voice_path(p_room, her, p_client_id,
-- p_mime) (hers, in this room, of that type), the object must be there already, of that type and at most 3 MB, p_duration_ms 1 -
-- 120000, p_peaks up to 48 values 0 - 100. p_reply_to answers her own live note of the same chapter and nothing else (a voice note is
-- nobody's to answer but hers): her private note of whatever kind, or a Friends **voice** note, and never wider than the note it
-- answers (her private note is answered at private; a Friends voice note at private or friends). Idempotent on (her, p_client_id)
-- like post_note: the same call again answers the note it made; the same client id for another room, chapter or kind is
-- client_id_reused. The rules are post_note's (same locks, same order, same limits over all her notes) and a voice note is counted
-- against its own 10 a minute and 100 a day as well. The signature gained p_visibility, so the old function is dropped above.
drop function public.post_note_voice(uuid, uuid, uuid, text, text, integer, integer[], uuid);

create or replace function public.post_note_voice(
  p_room        uuid,
  p_section     uuid,
  p_client_id   uuid,
  p_object      text,
  p_mime        text,
  p_duration_ms integer,
  p_peaks       integer[],
  p_reply_to    uuid default null,
  p_visibility  text default 'private'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_room   public.rooms;
  v_row    public.room_messages;
  v_parent public.room_messages;
  v_path   text;
  v_object jsonb;
  v_size   bigint;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_client_id is null then
    raise exception 'client_id_required' using errcode = '22023';
  end if;
  if p_visibility is null or p_visibility not in ('private', 'friends', 'public') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;
  if p_visibility = 'public' then
    raise exception 'voice_private_only' using errcode = '22023';
  end if;
  if private.buddy_voice_ext(p_mime) is null
     or p_duration_ms is null or p_duration_ms not between 1 and 120000
     or (p_peaks is not null and (array_ndims(p_peaks) <> 1
                                  or cardinality(p_peaks) not between 1 and 48
                                  or array_position(p_peaks, null) is not null
                                  or 0 > any (p_peaks) or 100 < any (p_peaks))) then
    raise exception 'voice_invalid' using errcode = '22023';
  end if;

  perform private.notes_lock('notes', v_caller::text);

  -- A retry: the note it made (as she sees it now), before the gate.
  select * into v_row from public.room_messages m where m.author_id = v_caller and m.client_id = p_client_id;
  if found then
    if v_row.room_id is distinct from p_room or v_row.section_id is distinct from p_section or v_row.kind <> 'voice' then
      raise exception 'client_id_reused' using errcode = 'PT409';
    end if;
    return private.note_json(v_caller, v_row);
  end if;

  select * into v_room from public.rooms r where r.id = p_room and r.kind = 'notes';
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if not private.has_work(v_caller, v_room.work_key) then
    raise exception 'notes_need_book' using errcode = 'PT403';
  end if;

  -- The room's lock: the chapter, the parent and the thread's newest time are read after it.
  perform private.notes_lock('notes_room', p_room::text);
  if not exists (select 1 from public.room_sections s where s.id = p_section and s.room_id = p_room) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  -- The name is hers, in this room, for this client id and type: never another member's object.
  v_path := private.note_voice_path(p_room, v_caller, p_client_id, p_mime);
  if p_object is distinct from v_path then
    raise exception 'voice_invalid' using errcode = '22023';
  end if;

  -- A reply: only to her own live note of the chapter this may answer (her private note, or a Friends voice note), never wider than it.
  if p_reply_to is not null then
    select * into v_parent from public.room_messages m where m.id = p_reply_to;
    if not found or v_parent.room_id <> p_room or v_parent.section_id is distinct from p_section
       or v_parent.deleted_at is not null or v_parent.author_id <> v_caller
       or (v_parent.visibility <> 'private' and not (v_parent.visibility = 'friends' and v_parent.kind = 'voice')) then
      raise exception 'reply_not_visible' using errcode = '22023';
    end if;
    if private.note_level(p_visibility) > private.note_level(v_parent.visibility) then
      raise exception 'note_wider_than_parent' using errcode = '22023';
    end if;
  end if;

  -- The object: there, of the type said, not empty, not over the bucket's 3 MB.
  select o.metadata into v_object from storage.objects o where o.bucket_id = 'note-voice' and o.name = v_path;
  if not found then
    raise exception 'voice_missing' using errcode = '22023';
  end if;
  -- The type Storage kept, without its parameters: a browser's recorder says "audio/webm;codecs=opus" and Storage keeps what it is sent.
  if lower(btrim(split_part(coalesce(v_object ->> 'mimetype', ''), ';', 1))) is distinct from p_mime then
    raise exception 'voice_invalid' using errcode = '22023';
  end if;
  v_size := coalesce(nullif(v_object ->> 'size', '')::bigint, 0);
  if v_size > 3 * 1024 * 1024 then
    raise exception 'voice_too_large' using errcode = '22023';
  end if;
  if v_size < 1 then
    raise exception 'voice_invalid' using errcode = '22023';
  end if;

  -- 30 a minute and 300 a day over all Books, as post_note. Under her member lock.
  if (select count(*) from public.room_messages m
       where m.author_id = v_caller and m.created_at > clock_timestamp() - interval '1 minute') >= 30
     or (select count(*) from public.room_messages m
          where m.author_id = v_caller and m.created_at > clock_timestamp() - interval '1 day') >= 300 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  -- And a voice note's own, which keeps the bucket small: 10 a minute, 100 a day.
  perform private.note_rate(v_caller, 'voice', 10, interval '1 minute');
  perform private.note_rate(v_caller, 'voice_day', 100, interval '1 day');

  insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, reply_to, visibility,
                                    voice_object, voice_mime, voice_duration_ms, voice_peaks, created_at)
  values (p_room, p_section, v_caller, p_client_id, 'voice', '', p_reply_to, p_visibility,
          v_path, p_mime, p_duration_ms, p_peaks::smallint[],
          greatest(clock_timestamp(),
                   (select max(m.created_at) + interval '1 microsecond'
                      from public.room_messages m where m.section_id = p_section)))
  returning * into v_row;
  return private.note_json(v_caller, v_row);
end;
$$;

-- -------------------------------------------------------------------------- grants

-- The replaced ones keep the grants they had (create or replace keeps them); said again so nothing depends on it.
revoke all on function private.note_voice_readable(text) from public, anon, authenticated;
grant execute on function private.note_voice_readable(text) to authenticated;
revoke all on function private.room_messages_check() from public, anon, authenticated;
revoke all on function private.note_json(uuid, public.room_messages) from public, anon, authenticated;

revoke all on function public.post_note_voice(uuid, uuid, uuid, text, text, integer, integer[], uuid, text) from public, anon;
grant execute on function public.post_note_voice(uuid, uuid, uuid, text, text, integer, integer[], uuid, text) to authenticated;
