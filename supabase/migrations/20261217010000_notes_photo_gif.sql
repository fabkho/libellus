-- Notes: photo and GIF notes (docs/plans/composer-rail.md). One additive migration: room_messages gains nullable
-- photo_*/gif_* columns (existing rows keep their shape and pass the wider checks unchanged; no row is written),
-- kind gains 'photo' and 'gif', and the RPCs post_note_photo / post_note_gif post them. The client contract:
-- web/app/data/notes.ts (sendPhoto, sendGif), web/app/data/noteMedia.ts.
--
-- A photo note is the author's own file in the private bucket note-photo (2 MB, image/jpeg|image/png|image/webp),
-- named <author>/<room>/<client id>.<jpg|png|webp> like a voice note's sound; only a viewer the note is visible to
-- ever gets a signed URL (the select policy below, private.note_photo_readable). A GIF note holds no file: its
-- public static*.klipy.com URL and size, constrained to exactly the provider's CDN (the buddy messages' rule).
-- Both carry the spoiler flag like a text note, ride the same visibility, reply, rate and idempotency rules, and
-- are never editable (edit_note takes live text notes only, as it already refuses every other kind).
--
-- A tombstone (delete_note, owner_remove_note, an account's cascade) clears the media columns; the photo object is
-- queued in private.buddy_voice_trash (bucket note-photo) by the same trigger mechanism a voice object uses, and
-- the sweep (private.voice_sweep_pick, public.voice_sweep_batch, the Edge Function buddy-voice-sweep) removes it.

begin;

-- -------------------------------------------------------------------------- the columns

alter table public.room_messages
  add column photo_object text,
  add column photo_mime text,
  add column photo_width integer,
  add column photo_height integer,
  add column gif_url text,
  add column gif_width integer,
  add column gif_height integer;

comment on column public.room_messages.photo_object is
  'A photo note''s file in the private bucket note-photo: <author>/<room>/<client id>.<jpg|png|webp> (kind photo). Null for every other kind and on a tombstone.';
comment on column public.room_messages.gif_url is
  'A GIF note''s public provider URL (static*.klipy.com, kind gif). Nothing is signed or stored; null for every other kind and on a tombstone.';

-- -------------------------------------------------------------------------- the kinds and the shape

alter table public.room_messages drop constraint room_messages_kind;
alter table public.room_messages
  add constraint room_messages_kind check (kind in ('text', 'voice', 'photo', 'gif'));

-- The shape of every kind, the voice rule unchanged and the photo/GIF rules beside it. A tombstone keeps no media
-- of any kind; text and voice notes carry no photo/GIF columns and the other way round.
alter table public.room_messages drop constraint room_messages_shape;
alter table public.room_messages
  add constraint room_messages_shape check (coalesce(
    case
      when deleted_at is not null then
        (body = '' and voice_object is null and voice_mime is null and voice_duration_ms is null and voice_peaks is null
         and photo_object is null and photo_mime is null and photo_width is null and photo_height is null
         and gif_url is null and gif_width is null and gif_height is null)
      when kind = 'text' then
        ((char_length(body) >= 1 and char_length(body) <= 2000) and body ~ '[^[:space:][:cntrl:]\u00a0\u200b]'
         and voice_object is null and voice_mime is null and voice_duration_ms is null and voice_peaks is null
         and photo_object is null and photo_mime is null and photo_width is null and photo_height is null
         and gif_url is null and gif_width is null and gif_height is null)
      when kind = 'voice' then
        (body = '' and voice_mime in ('audio/mp4', 'audio/webm', 'audio/ogg')
         and voice_object = (author_id::text || '/' || room_id::text || '/' || client_id::text || '.' ||
           case voice_mime when 'audio/mp4' then 'm4a' when 'audio/webm' then 'webm' else 'ogg' end)
         and voice_duration_ms between 1 and 120000
         and (voice_peaks is null or (cardinality(voice_peaks) between 1 and 48 and 0 <= all (voice_peaks) and 100 >= all (voice_peaks)))
         and photo_object is null and photo_mime is null and photo_width is null and photo_height is null
         and gif_url is null and gif_width is null and gif_height is null)
      when kind = 'photo' then
        (body = '' and photo_mime in ('image/jpeg', 'image/png', 'image/webp')
         and photo_object = (author_id::text || '/' || room_id::text || '/' || client_id::text || '.' ||
           case photo_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'webp' end)
         and photo_width between 1 and 12000 and photo_height between 1 and 12000
         and voice_object is null and voice_mime is null and voice_duration_ms is null and voice_peaks is null
         and gif_url is null and gif_width is null and gif_height is null)
      when kind = 'gif' then
        (body = '' and char_length(gif_url) <= 500
         and gif_url ~ '^https://static[0-9]*\.klipy\.com/[A-Za-z0-9._~%/+=?&-]+$'
         and gif_width between 1 and 99999 and gif_height between 1 and 99999
         and voice_object is null and voice_mime is null and voice_duration_ms is null and voice_peaks is null
         and photo_object is null and photo_mime is null and photo_width is null and photo_height is null)
      else false
    end, false));

-- -------------------------------------------------------------------------- names

-- The extension of a photo type (the bucket's three), or null.
create or replace function private.note_photo_ext(p_mime text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end
$$;

-- The object of a photo note: `<author>/<room>/<client id>.<ext>`. One name per (author, client id), which is
-- unique, so a retried post cannot make a second object.
create or replace function private.note_photo_path(p_room uuid, p_author uuid, p_client uuid, p_mime text)
returns text
language sql
immutable
set search_path = pg_catalog, private
as $$
  select p_author::text || '/' || p_room::text || '/' || p_client::text || '.' || private.note_photo_ext(p_mime)
$$;

-- A name in the bucket: `<author>/<room>/<client id>.<ext>`, lower-case uuids. The parts, or null.
create or replace function private.note_photo_parts(p_name text)
returns text[]
language sql
immutable
set search_path = pg_catalog
as $$
  select regexp_match(p_name,
    '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|png|webp)$')
$$;

-- -------------------------------------------------------------------------- the bucket and its policies

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('note-photo', 'note-photo', false, 2 * 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- The select policy: a live photo note points at the name and the caller may see that note (private.can_see_note,
-- at any of its levels). Storage checks this when it signs a URL (createSignedUrl, 5 minutes), so only a viewer
-- ever gets one, and never before the note exists. A GIF needs no policy: its URL is the provider's public one.
create or replace function private.note_photo_readable(p_name text)
returns boolean
language plpgsql
stable security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_parts  text[] := private.note_photo_parts(p_name);
begin
  if v_caller is null or v_parts is null then
    return false;
  end if;
  return exists (select 1 from public.room_messages m
                   join public.rooms r on r.id = m.room_id
                  where m.author_id = v_parts[1]::uuid and m.client_id = v_parts[3]::uuid
                    and m.photo_object = p_name
                    and m.kind = 'photo' and m.deleted_at is null
                    and r.kind = 'notes'
                    and private.can_see_note(v_caller, m.id));
end;
$$;

-- The insert policy: her own folder, a Notes room (the name's second part) of a Book she has (the rule of
-- post_note), at most 20 objects an hour (the voice notes' guard, which keeps the bucket small).
create or replace function private.note_photo_writable(p_name text)
returns boolean
language plpgsql
stable security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_parts  text[] := private.note_photo_parts(p_name);
begin
  if v_caller is null or v_parts is null or v_parts[1] <> v_caller::text then
    return false;
  end if;
  if not exists (select 1 from public.rooms r
                  where r.id = v_parts[2]::uuid and r.kind = 'notes' and private.has_work(v_caller, r.work_key)) then
    return false;
  end if;
  return (select count(*) from storage.objects o
           where o.bucket_id = 'note-photo' and o.name like v_caller::text || '/%'
             and o.owner_id = v_caller::text
             and o.created_at > now() - interval '1 hour') < 20;
end;
$$;

create policy note_photo_select_viewers on storage.objects
  for select to authenticated
  using (bucket_id = 'note-photo' and private.note_photo_readable(name));

create policy note_photo_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'note-photo' and private.note_photo_writable(name));

-- No update and no delete policy: no member changes or removes an object, the database's sweep does.

-- -------------------------------------------------------------------------- the JSON of a note and of a quote

-- note_json gains the photo and gif keys of a live note (the path is never a URL; it is signed on demand, and a
-- GIF's URL is the provider's public one). kind stays 'note' | 'removed' | 'moderated' for the app.
create or replace function private.note_json(p_viewer uuid, p_note public.room_messages)
returns jsonb
language sql
stable
set search_path = ''
as $function$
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
     || case when p_note.deleted_at is null and p_note.photo_object is not null
            then jsonb_build_object('photo', jsonb_build_object(
                   'path', p_note.photo_object,
                   'mime', p_note.photo_mime,
                   'width', p_note.photo_width,
                   'height', p_note.photo_height))
            else '{}'::jsonb end
     || case when p_note.deleted_at is null and p_note.gif_url is not null
            then jsonb_build_object('gif', jsonb_build_object(
                   'url', p_note.gif_url,
                   'width', p_note.gif_width,
                   'height', p_note.gif_height))
            else '{}'::jsonb end
$function$;

-- A quote says what the parent is without leaking it: a photo or GIF parent is named by its media, never shown.
create or replace function private.note_quote(p_viewer uuid, p_parent uuid)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select case
           when m.id is null then null
           when not private.can_see_note(p_viewer, m.id) then jsonb_build_object('hidden', true)
           when m.deleted_at is not null then jsonb_build_object('removed', true)
           else jsonb_build_object('id', m.id,
                                   'author', private.member_card(p_viewer, m.author_id),
                                   'excerpt', left(m.body, 140),
                                   'spoiler', m.spoiler,
                                   'voice', m.voice_object is not null,
                                   'media', case when m.photo_object is not null then 'photo'
                                                 when m.gif_url is not null then 'gif' end)
         end
    from (select 1) one
    left join public.room_messages m on m.id = p_parent
$function$;

-- -------------------------------------------------------------------------- the trigger: kind and room rules

-- The current definition, with the buddy-room guard extended: a buddy room's media is a buddy message (the buddy
-- tables are not touched). In a Notes room a photo or GIF note may be at any of the three levels, like a text note.
create or replace function private.room_messages_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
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
  elsif new.kind in ('photo', 'gif') then
    raise exception 'room_message_invalid: a buddy room''s photo or GIF is a buddy message' using errcode = '23514';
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
$function$;

-- -------------------------------------------------------------------------- post_note_photo

create or replace function public.post_note_photo(
  p_room uuid, p_section uuid, p_client_id uuid, p_object text, p_mime text,
  p_width integer, p_height integer,
  p_reply_to uuid default null, p_visibility text default 'private', p_spoiler boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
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
  if private.note_photo_ext(p_mime) is null
     or p_width is null or p_width not between 1 and 12000
     or p_height is null or p_height not between 1 and 12000 then
    raise exception 'photo_invalid' using errcode = '22023';
  end if;

  perform private.notes_lock('notes', v_caller::text);

  -- A retry: the note it made (as she sees it now), before the gate. A photo note's client id is not another kind's.
  select * into v_row from public.room_messages m where m.author_id = v_caller and m.client_id = p_client_id;
  if found then
    if v_row.room_id is distinct from p_room or v_row.section_id is distinct from p_section or v_row.kind <> 'photo' then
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
  if p_visibility = 'public' and not private.notes_public_enabled() then
    raise exception 'notes_public_off' using errcode = 'PT409';
  end if;

  -- The room's lock: the chapter, the parent and the thread's newest time are read after it.
  perform private.notes_lock('notes_room', p_room::text);
  if not exists (select 1 from public.room_sections s where s.id = p_section and s.room_id = p_room) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  -- The name is hers, in this room, for this client id and type: never another member's object.
  v_path := private.note_photo_path(p_room, v_caller, p_client_id, p_mime);
  if p_object is distinct from v_path then
    raise exception 'photo_invalid' using errcode = '22023';
  end if;

  -- A reply: to a live note of the chapter she may see, never wider than it (the rules of post_note).
  if p_reply_to is not null then
    select * into v_parent from public.room_messages m where m.id = p_reply_to;
    if not found or v_parent.room_id <> p_room or v_parent.section_id is distinct from p_section
       or v_parent.deleted_at is not null or not private.can_see_note(v_caller, v_parent.id) then
      raise exception 'reply_not_visible' using errcode = '22023';
    end if;
    if private.note_level(p_visibility) > private.note_level(v_parent.visibility) then
      raise exception 'note_wider_than_parent' using errcode = '22023';
    end if;
  end if;

  -- The object: there, of the type said, not empty, not over the bucket's 2 MB.
  select o.metadata into v_object from storage.objects o where o.bucket_id = 'note-photo' and o.name = v_path;
  if not found then
    raise exception 'photo_missing' using errcode = '22023';
  end if;
  -- The type Storage kept, without its parameters, as with a voice note.
  if lower(btrim(split_part(coalesce(v_object ->> 'mimetype', ''), ';', 1))) is distinct from p_mime then
    raise exception 'photo_invalid' using errcode = '22023';
  end if;
  v_size := coalesce(nullif(v_object ->> 'size', '')::bigint, 0);
  if v_size > 2 * 1024 * 1024 then
    raise exception 'photo_too_large' using errcode = '22023';
  end if;
  if v_size < 1 then
    raise exception 'photo_invalid' using errcode = '22023';
  end if;

  -- 30 a minute and 300 a day over all Books, as post_note. Under her member lock.
  if (select count(*) from public.room_messages m
       where m.author_id = v_caller and m.created_at > clock_timestamp() - interval '1 minute') >= 30
     or (select count(*) from public.room_messages m
          where m.author_id = v_caller and m.created_at > clock_timestamp() - interval '1 day') >= 300 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  -- And a media note's own, which keeps the bucket small: photo and GIF notes together 30 a minute, 200 a day.
  perform private.note_rate(v_caller, 'media', 30, interval '1 minute');
  perform private.note_rate(v_caller, 'media_day', 200, interval '1 day');
  -- Every move to Everyone is one use of her 30 a day (a post here, a widening in set_note_visibility).
  if p_visibility = 'public' then
    perform private.note_rate(v_caller, 'public', 30, interval '24 hours');
  end if;

  insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, reply_to, spoiler, visibility,
                                    photo_object, photo_mime, photo_width, photo_height, created_at)
  values (p_room, p_section, v_caller, p_client_id, 'photo', '', p_reply_to, coalesce(p_spoiler, false), p_visibility,
          v_path, p_mime, p_width, p_height,
          greatest(clock_timestamp(),
                   (select max(m.created_at) + interval '1 microsecond'
                      from public.room_messages m where m.section_id = p_section)))
  returning * into v_row;
  return private.note_json(v_caller, v_row);
end;
$function$;

comment on function public.post_note_photo(uuid, uuid, uuid, text, text, integer, integer, uuid, text, boolean) is
  'Posts a stored photo (bucket note-photo, uploaded first under the same client id) as a photo note at any audience. Idempotent on p_client_id; the object must be hers, in this room, of the type and size said.';

-- -------------------------------------------------------------------------- post_note_gif

create or replace function public.post_note_gif(
  p_room uuid, p_section uuid, p_client_id uuid, p_gif jsonb,
  p_reply_to uuid default null, p_visibility text default 'private', p_spoiler boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_caller uuid := auth.uid();
  v_room   public.rooms;
  v_row    public.room_messages;
  v_parent public.room_messages;
  v_url    text;
  v_width  numeric;
  v_height numeric;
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
  -- The provider's answer, and nothing else: a public static*.klipy.com URL (the buddy messages' rule) and its size.
  if p_gif is null or jsonb_typeof(p_gif) <> 'object' then
    raise exception 'gif_invalid' using errcode = '22023';
  end if;
  v_url := p_gif ->> 'url';
  if v_url is null or char_length(v_url) > 500
     or v_url !~ '^https://static[0-9]*\.klipy\.com/[A-Za-z0-9._~%/+=?&-]+$' then
    raise exception 'gif_invalid' using errcode = '22023';
  end if;
  if jsonb_typeof(p_gif -> 'width') is distinct from 'number'
     or jsonb_typeof(p_gif -> 'height') is distinct from 'number' then
    raise exception 'gif_invalid' using errcode = '22023';
  end if;
  v_width := (p_gif ->> 'width')::numeric;
  v_height := (p_gif ->> 'height')::numeric;
  if v_width not between 1 and 99999 or v_height not between 1 and 99999 then
    raise exception 'gif_invalid' using errcode = '22023';
  end if;

  perform private.notes_lock('notes', v_caller::text);

  -- A retry: the note it made (as she sees it now), before the gate. A GIF note's client id is not another kind's.
  select * into v_row from public.room_messages m where m.author_id = v_caller and m.client_id = p_client_id;
  if found then
    if v_row.room_id is distinct from p_room or v_row.section_id is distinct from p_section or v_row.kind <> 'gif' then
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
  if p_visibility = 'public' and not private.notes_public_enabled() then
    raise exception 'notes_public_off' using errcode = 'PT409';
  end if;

  -- The room's lock: the chapter, the parent and the thread's newest time are read after it.
  perform private.notes_lock('notes_room', p_room::text);
  if not exists (select 1 from public.room_sections s where s.id = p_section and s.room_id = p_room) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  -- A reply: to a live note of the chapter she may see, never wider than it (the rules of post_note).
  if p_reply_to is not null then
    select * into v_parent from public.room_messages m where m.id = p_reply_to;
    if not found or v_parent.room_id <> p_room or v_parent.section_id is distinct from p_section
       or v_parent.deleted_at is not null or not private.can_see_note(v_caller, v_parent.id) then
      raise exception 'reply_not_visible' using errcode = '22023';
    end if;
    if private.note_level(p_visibility) > private.note_level(v_parent.visibility) then
      raise exception 'note_wider_than_parent' using errcode = '22023';
    end if;
  end if;

  -- 30 a minute and 300 a day over all Books, as post_note. Under her member lock.
  if (select count(*) from public.room_messages m
       where m.author_id = v_caller and m.created_at > clock_timestamp() - interval '1 minute') >= 30
     or (select count(*) from public.room_messages m
          where m.author_id = v_caller and m.created_at > clock_timestamp() - interval '1 day') >= 300 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  -- And a media note's own: photo and GIF notes together 30 a minute, 200 a day.
  perform private.note_rate(v_caller, 'media', 30, interval '1 minute');
  perform private.note_rate(v_caller, 'media_day', 200, interval '1 day');
  -- Every move to Everyone is one use of her 30 a day (a post here, a widening in set_note_visibility).
  if p_visibility = 'public' then
    perform private.note_rate(v_caller, 'public', 30, interval '24 hours');
  end if;

  insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, reply_to, spoiler, visibility,
                                    gif_url, gif_width, gif_height, created_at)
  values (p_room, p_section, v_caller, p_client_id, 'gif', '', p_reply_to, coalesce(p_spoiler, false), p_visibility,
          v_url, round(v_width)::integer, round(v_height)::integer,
          greatest(clock_timestamp(),
                   (select max(m.created_at) + interval '1 microsecond'
                      from public.room_messages m where m.section_id = p_section)))
  returning * into v_row;
  return private.note_json(v_caller, v_row);
end;
$function$;

comment on function public.post_note_gif(uuid, uuid, uuid, jsonb, uuid, text, boolean) is
  'Posts a picked GIF (the provider''s public URL and size, p_gif {url, width, height}) as a GIF note at any audience. Idempotent on p_client_id; nothing is uploaded or signed.';

-- -------------------------------------------------------------------------- tombstones clear the media

-- delete_note and owner_remove_note: the current definitions, clearing the photo and GIF columns beside the voice
-- ones. The photo object is queued by the trigger below (as a voice object is); a GIF holds no object.
create or replace function public.delete_note(p_note uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_caller uuid := auth.uid();
  v_row    public.room_messages;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select m.* into v_row from public.room_messages m join public.rooms r on r.id = m.room_id
   where m.id = p_note and r.kind = 'notes' and m.author_id = v_caller
   for update of m;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if v_row.deleted_at is null then
    delete from public.room_reactions where message_id = p_note;
    update public.room_messages
       set body = '', voice_object = null, voice_mime = null, voice_duration_ms = null, voice_peaks = null,
           photo_object = null, photo_mime = null, photo_width = null, photo_height = null,
           gif_url = null, gif_width = null, gif_height = null,
           deleted_at = clock_timestamp(), deleted_by = v_caller
     where id = p_note
    returning * into v_row;
  end if;
  return private.note_json(v_caller, v_row);
end;
$function$;

create or replace function public.owner_remove_note(p_note uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_caller uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, ''), E' \t\n\r'), '');
  v_row    public.room_messages;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_instance_owner() then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_reason is null or char_length(v_reason) > 1000 then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  select m.* into v_row from public.room_messages m join public.rooms r on r.id = m.room_id
   where m.id = p_note and r.kind = 'notes'
   for update of m;
  if not found or v_row.deleted_at is not null then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  insert into private.note_moderation_log (message_id, room_id, author_id, removed_by, reason, body, visibility)
  values (v_row.id, v_row.room_id, v_row.author_id, v_caller, v_reason,
          case when v_row.kind = 'voice' then '[voice note, ' || round(v_row.voice_duration_ms / 1000.0)::integer || ' s]'
               when v_row.kind = 'photo' then '[photo note]'
               when v_row.kind = 'gif' then '[GIF note]'
               else v_row.body end,
          v_row.visibility);
  delete from public.room_reactions where message_id = p_note;
  update public.room_messages
     set body = '', voice_object = null, voice_mime = null, voice_duration_ms = null, voice_peaks = null,
         photo_object = null, photo_mime = null, photo_width = null, photo_height = null,
         gif_url = null, gif_width = null, gif_height = null,
         deleted_at = clock_timestamp(), deleted_by = v_caller, moderated = true
   where id = p_note;
  return jsonb_build_object('removed', true);
end;
$function$;

-- -------------------------------------------------------------------------- the trash queue gains its bucket

alter table private.buddy_voice_trash drop constraint buddy_voice_trash_bucket_check;
alter table private.buddy_voice_trash
  add constraint buddy_voice_trash_bucket_check check (bucket in ('buddy-voice', 'note-voice', 'note-photo'));

comment on table private.buddy_voice_trash is
  'Voice and photo objects whose message or note is gone (deleted, a tombstone, its author''s account deleted) or that nothing ever pointed at: removed from storage by the Edge Function buddy-voice-sweep, then forgotten here. bucket: buddy-voice (a buddy read''s), note-voice (a private voice note''s) or note-photo (a photo note''s). attempts: how often the function was handed the path (20 is the last).';

-- A photo note's row went (deleted by a cascade: her account), or is a tombstone now: its object is queued, and the
-- function is asked once per transaction (the kick of buddy voice, and the same debounce), however many rows that were.
create or replace function private.note_photo_gone()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
begin
  insert into private.buddy_voice_trash (bucket, path)
  values ('note-photo', old.photo_object)
  on conflict do nothing;
  if coalesce(current_setting('buddy_voice.kicked', true), '') <> 'on' then
    perform set_config('buddy_voice.kicked', 'on', true);
    perform private.buddy_voice_kick();
  end if;
  return null;
exception when others then
  -- Never costs the delete or the account its success; the hourly job finds the object by the sweep's second rule (the uploads nobody sent).
  raise warning 'note-photo: object of note % not queued: %', old.id, sqlerrm;
  return null;
end;
$function$;

-- Whether a live note still points at a name (the sweep forgets a queued path that came back).
create or replace function private.note_photo_attached(p_name text)
returns boolean
language plpgsql
stable security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_parts text[] := private.note_photo_parts(p_name);
begin
  if v_parts is null then
    return false;
  end if;
  return exists (select 1 from public.room_messages m
                  where m.author_id = v_parts[1]::uuid and m.client_id = v_parts[3]::uuid
                    and m.photo_object = p_name);
end;
$function$;

create trigger room_messages_photo_deleted
  after delete on public.room_messages
  for each row when (old.photo_object is not null)
  execute function private.note_photo_gone();

create trigger room_messages_photo_tombstone
  after update of photo_object on public.room_messages
  for each row when (old.photo_object is not null and new.photo_object is null)
  execute function private.note_photo_gone();

-- -------------------------------------------------------------------------- the sweep picks note-photo too

-- The current definition, with the note-photo orphan scan and attached rule beside the voice ones.
create or replace function private.voice_sweep_pick(p_buckets text[], p_limit integer, p_grace interval, p_orphans boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_out   jsonb;
begin
  if coalesce(p_orphans, false) then
    if 'buddy-voice' = any (p_buckets) then
      insert into private.buddy_voice_trash (bucket, path)
      select 'buddy-voice', o.name
        from storage.objects o
       where o.bucket_id = 'buddy-voice'
         and o.created_at < now() - p_grace
         and not exists (select 1 from private.buddy_voice_trash t where t.bucket = 'buddy-voice' and t.path = o.name)
         and not private.buddy_voice_attached(o.name)
       limit v_limit
      on conflict do nothing;
    end if;
    if 'note-voice' = any (p_buckets) then
      insert into private.buddy_voice_trash (bucket, path)
      select 'note-voice', o.name
        from storage.objects o
       where o.bucket_id = 'note-voice'
         and o.created_at < now() - p_grace
         and not exists (select 1 from private.buddy_voice_trash t where t.bucket = 'note-voice' and t.path = o.name)
         and not private.note_voice_attached(o.name)
       limit v_limit
      on conflict do nothing;
    end if;
    if 'note-photo' = any (p_buckets) then
      insert into private.buddy_voice_trash (bucket, path)
      select 'note-photo', o.name
        from storage.objects o
       where o.bucket_id = 'note-photo'
         and o.created_at < now() - p_grace
         and not exists (select 1 from private.buddy_voice_trash t where t.bucket = 'note-photo' and t.path = o.name)
         and not private.note_photo_attached(o.name)
       limit v_limit
      on conflict do nothing;
    end if;
  end if;

  delete from private.buddy_voice_trash t
   where t.bucket = any (p_buckets)
     and ((t.bucket = 'buddy-voice' and private.buddy_voice_attached(t.path))
          or (t.bucket = 'note-voice' and private.note_voice_attached(t.path))
          or (t.bucket = 'note-photo' and private.note_photo_attached(t.path))
          or not exists (select 1 from storage.objects o where o.bucket_id = t.bucket and o.name = t.path));

  with picked as (
    select t.bucket, t.path
      from private.buddy_voice_trash t
     where t.bucket = any (p_buckets)
       and t.attempts < 20
       and (t.last_attempt_at is null or t.last_attempt_at < now() - t.attempts * interval '5 minutes')
     order by t.attempts, t.queued_at
     limit v_limit
       for update skip locked
  ), marked as (
    update private.buddy_voice_trash t
       set attempts = t.attempts + 1, last_attempt_at = now()
      from picked
     where t.bucket = picked.bucket and t.path = picked.path
    returning t.bucket, t.path, t.queued_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('bucket', m.bucket, 'path', m.path) order by m.queued_at, m.path), '[]'::jsonb)
    into v_out from marked m;
  return v_out;
end;
$function$;

create or replace function public.voice_sweep_batch(p_limit integer default 100, p_grace interval default '06:00:00'::interval, p_orphans boolean default true)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, private
as $function$
  select private.voice_sweep_pick(array['buddy-voice', 'note-voice', 'note-photo'], p_limit, p_grace, p_orphans)
$function$;

-- -------------------------------------------------------------------------- grants

revoke all on function private.note_photo_ext(text) from public, anon, authenticated;
revoke all on function private.note_photo_path(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.note_photo_parts(text) from public, anon, authenticated;
revoke all on function private.note_photo_gone() from public, anon, authenticated;
revoke all on function private.note_photo_attached(text) from public, anon, authenticated;
revoke all on function private.note_photo_readable(text) from public, anon, authenticated;
revoke all on function private.note_photo_writable(text) from public, anon, authenticated;
grant execute on function private.note_photo_readable(text) to authenticated;
grant execute on function private.note_photo_writable(text) to authenticated;

revoke all on function public.post_note_photo(uuid, uuid, uuid, text, text, integer, integer, uuid, text, boolean) from public, anon;
grant execute on function public.post_note_photo(uuid, uuid, uuid, text, text, integer, integer, uuid, text, boolean) to authenticated;
grant execute on function public.post_note_photo(uuid, uuid, uuid, text, text, integer, integer, uuid, text, boolean) to service_role;
revoke all on function public.post_note_gif(uuid, uuid, uuid, jsonb, uuid, text, boolean) from public, anon;
grant execute on function public.post_note_gif(uuid, uuid, uuid, jsonb, uuid, text, boolean) to authenticated;
grant execute on function public.post_note_gif(uuid, uuid, uuid, jsonb, uuid, text, boolean) to service_role;

-- The replaced ones keep the grants they had (create or replace keeps them); said again so nothing depends on it.
revoke all on function private.note_json(uuid, public.room_messages) from public, anon, authenticated;
revoke all on function private.note_quote(uuid, uuid) from public, anon, authenticated;
revoke all on function private.room_messages_check() from public, anon, authenticated;
revoke all on function private.voice_sweep_pick(text[], integer, interval, boolean) from public, anon, authenticated;
revoke all on function public.voice_sweep_batch(integer, interval, boolean) from public, anon, authenticated;
revoke all on function public.voice_sweep_done(jsonb) from public, anon, authenticated;
grant execute on function public.voice_sweep_batch(integer, interval, boolean) to service_role;
grant execute on function public.voice_sweep_done(jsonb) to service_role;

commit;
