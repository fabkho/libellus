-- Notes: photo and GIF notes (20261217010000_notes_photo_gif.sql, docs/plans/composer-rail.md):
--   supabase test db
--
-- A member uploads a photo to the private bucket `note-photo` and posts it with post_note_photo, or posts a picked
-- GIF with post_note_gif (the provider's public static*.klipy.com URL and size). Every call below runs as the real
-- role (`authenticated`) and is followed, as that role, by `set constraints all immediate`, so the deferred trigger
-- of the replies check fires as it does at a real commit.
--
-- What is proved: the author posts a photo at Only me, Friends and Everyone and a GIF likewise, reads them, replies
-- and deletes; at Only me nobody else (a mutual friend, a member of Everyone, a stranger who has no Book, a member
-- blocked with her, the owner, a signed-out caller) can see the note, count it, fetch its row, see its object (the
-- storage select policy answers nothing) or sign a URL for it, react to it, report it, change its level or delete
-- it; at Friends exactly her mutual friends see it and sign for it; at Everyone every signed-in member sees it while
-- the public switch is on, and it falls back to Friends when the switch goes off. Shape refusals (object name, type,
-- size, dimensions; GIF host, length, dimensions), the reply and quote rules (a quote says photo/GIF, never the
-- media; a spoiler quote says Spoiler), edit_note refuses media notes, the caps (2 MB, 12000 px, 30 a minute and
-- 200 a day of media notes, the 30 a minute of every note, the hourly upload cap), idempotency on the client id,
-- her own delete, the owner's removal and her account's deletion clear the media and queue the photo object (bucket
-- note-photo), the sweep hands it out, removes the orphans older than the grace and leaves attached objects, the
-- buddy side of the queue never sees a note-photo path, and the grants are what the voice notes' are.
-- Assertions ask about rows this test made, never counts of a table.

begin;
select plan(172);

create schema if not exists tests;
select set_config('storage.allow_delete_query', 'true', true);

insert into public.invite_codes (code, label, max_uses) values ('T-NOTE-PHOTO-1', 'note photo test', 40);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-NOTE-PHOTO-1', 'name', p_name)), now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.act_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;

create or replace function tests.act_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
end;
$$;

-- The commit's checks, as whoever runs it: the deferred triggers fire now; then deferred again.
create or replace function tests.commit_point()
returns text language plpgsql as $$
declare v text := 'ok';
begin
  begin
    set constraints all immediate;
  exception when others then
    v := sqlstate || ' ' || sqlerrm;
  end;
  set constraints all deferred;
  return current_user || ': ' || v;
end;
$$;

create or replace function tests.snap(p_title text)
returns jsonb language sql as $$
  select jsonb_build_object('title', p_title, 'authors', jsonb_build_array('An Author'), 'source', 'apple',
    'apple_id', (9860000000 + ('x' || substr(md5(p_title), 1, 7))::bit(28)::int)::text, 'page_count', 300)
$$;
create or replace function tests.follow(p_follower uuid, p_followee uuid)
returns void language sql security definer as $$
  insert into public.follows (follower_id, followee_id, accepted_at) values (p_follower, p_followee, now())
$$;
create or replace function tests.block(p_blocker uuid, p_blocked uuid)
returns void language sql security definer as $$
  insert into public.blocks (blocker_id, blocked_id) values (p_blocker, p_blocked) on conflict do nothing
$$;
create or replace function tests.name_owner(p_id uuid)
returns void language sql security definer as $$
  update private.instance_owner set owner_id = p_id
$$;
create or replace function tests.switch(p_on boolean)
returns void language sql security definer as $$
  update private.notes_settings set public_enabled = p_on
$$;
create or replace function tests.outcome(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;

-- The name of an object: author / room / client id . extension.
create or replace function tests.path(p_author uuid, p_room uuid, p_client uuid, p_ext text default 'jpg')
returns text language sql as $$ select p_author || '/' || p_room || '/' || p_client || '.' || p_ext $$;

-- An object put in the bucket past RLS (what an upload leaves behind), at an age.
create or replace function tests.obj(p_name text, p_owner uuid, p_mime text default 'image/jpeg',
                                     p_size bigint default 12345, p_age interval default interval '0')
returns void language sql security definer as $$
  insert into storage.objects (bucket_id, name, owner_id, metadata, created_at)
  values ('note-photo', p_name, p_owner::text, jsonb_build_object('mimetype', p_mime, 'size', p_size), now() - p_age)
$$;

-- An upload as the acting member: the insert policy decides. Answers 'ok' or the sqlstate.
create or replace function tests.upload(p_name text, p_owner uuid, p_mime text default 'image/jpeg', p_size bigint default 12345)
returns text language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name, owner_id, metadata)
  values ('note-photo', p_name, p_owner::text, jsonb_build_object('mimetype', p_mime, 'size', p_size));
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- How many of these objects the acting member may see (and so sign a URL for): the select policy decides.
create or replace function tests.seen(p_name text)
returns integer language sql as $$
  select count(*)::integer from storage.objects where bucket_id = 'note-photo' and name = p_name
$$;

-- Past RLS.
create or replace function tests.bucket_row()
returns text language sql security definer as $$
  select (public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'note-photo'
$$;
create or replace function tests.obj_there(p_name text)
returns boolean language sql security definer as $$
  select exists (select 1 from storage.objects where bucket_id = 'note-photo' and name = p_name)
$$;
create or replace function tests.age_obj(p_name text, p_age interval)
returns void language sql security definer as $$
  update storage.objects set created_at = now() - p_age where bucket_id = 'note-photo' and name = p_name
$$;
create or replace function tests.in_trash(p_bucket text, p_name text)
returns boolean language sql security definer as $$
  select exists (select 1 from private.buddy_voice_trash where bucket = p_bucket and path = p_name)
$$;
create or replace function tests.photo_path_of(p_id uuid)
returns text language sql security definer as $$
  select photo_object from public.room_messages where id = p_id
$$;
create or replace function tests.row_of(p_id uuid)
returns jsonb language sql security definer as $$
  select to_jsonb(m) from public.room_messages m where m.id = p_id
$$;
create or replace function tests.visible_to(p_viewer uuid, p_room uuid, p_id uuid)
returns boolean language sql security definer as $$
  select exists (select 1 from private.visible_notes(p_viewer, p_room) n where n.id = p_id)
$$;
create or replace function tests.can_see(p_viewer uuid, p_id uuid)
returns boolean language sql security definer as $$ select private.can_see_note(p_viewer, p_id) $$;
create or replace function tests.fill_calls(p_member uuid, p_kind text, p_n integer)
returns void language sql security definer as $$
  insert into private.note_calls (member_id, kind) select p_member, p_kind from generate_series(1, p_n)
$$;
create or replace function tests.clear_calls(p_member uuid)
returns void language sql security definer as $$
  delete from private.note_calls where member_id = p_member
$$;
create or replace function tests.fill_objects(p_owner uuid, p_room uuid, p_n integer)
returns void language sql security definer as $$
  insert into storage.objects (bucket_id, name, owner_id, metadata)
  select 'note-photo', p_owner || '/' || p_room || '/' || gen_random_uuid() || '.jpg', p_owner::text, '{"mimetype":"image/jpeg","size":777}'::jsonb
    from generate_series(1, p_n)
$$;
create or replace function tests.clear_objects(p_owner uuid)
returns void language sql security definer as $$
  delete from storage.objects where bucket_id = 'note-photo' and owner_id = p_owner::text and (metadata ->> 'size') = '777'
$$;
create or replace function tests.queue(p_bucket text, p_path text)
returns void language sql security definer as $$
  insert into private.buddy_voice_trash (bucket, path, queued_at) values (p_bucket, p_path, clock_timestamp()) on conflict do nothing
$$;
create or replace function tests.attempts(p_bucket text, p_path text)
returns integer language sql security definer as $$
  select attempts from private.buddy_voice_trash where bucket = p_bucket and path = p_path
$$;

-- A raw insert past the API: what the table's checks and trigger say (sqlstate or ok).
create or replace function tests.raw_photo(p_room uuid, p_section uuid, p_author uuid, p_visibility text,
                                           p_object text default null, p_mime text default 'image/jpeg',
                                           p_width integer default 800, p_height integer default 600)
returns text language plpgsql security definer as $$
declare v_client uuid := gen_random_uuid();
begin
  insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, visibility,
                                    photo_object, photo_mime, photo_width, photo_height)
  values (p_room, p_section, p_author, v_client, 'photo', '', p_visibility,
          coalesce(p_object, p_author || '/' || p_room || '/' || v_client || '.jpg'), p_mime, p_width, p_height);
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

create or replace function tests.raw_gif(p_room uuid, p_section uuid, p_author uuid, p_visibility text, p_url text)
returns text language plpgsql security definer as $$
declare v_client uuid := gen_random_uuid();
begin
  insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, visibility,
                                    gif_url, gif_width, gif_height)
  values (p_room, p_section, p_author, v_client, 'gif', '', p_visibility, p_url, 480, 360);
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- One photo note posted as the acting member: the object is put in the bucket past RLS (the upload is tested on its
-- own), then the call.
create or replace function tests.say_photo(p_room uuid, p_section uuid, p_client uuid, p_reply uuid default null,
                                           p_mime text default 'image/jpeg', p_visibility text default 'private',
                                           p_spoiler boolean default false, p_width integer default 800, p_height integer default 600)
returns jsonb language plpgsql as $$
declare
  v_me   uuid := auth.uid();
  v_ext  text := case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'webp' end;
  v_path text := v_me || '/' || p_room || '/' || p_client || '.' || v_ext;
begin
  perform tests.obj(v_path, v_me, p_mime);
  return public.post_note_photo(p_room, p_section, p_client, v_path, p_mime, p_width, p_height, p_reply, p_visibility, p_spoiler);
end;
$$;

-- One GIF note posted as the acting member.
create or replace function tests.say_gif(p_room uuid, p_section uuid, p_client uuid, p_reply uuid default null,
                                         p_visibility text default 'private', p_spoiler boolean default false,
                                         p_url text default 'https://static.klipy.com/media/x.webp')
returns jsonb language plpgsql as $$
begin
  return public.post_note_gif(p_room, p_section, p_client,
                              jsonb_build_object('url', p_url, 'width', 480, 'height', 360),
                              p_reply, p_visibility, p_spoiler);
end;
$$;

create or replace function tests.raw_text_photo(p_room uuid, p_section uuid, p_author uuid)
returns text language plpgsql security definer as $$
declare v_client uuid := gen_random_uuid();
begin
  insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, visibility, photo_object)
  values (p_room, p_section, p_author, v_client, 'text', 'words', 'private',
          p_author || '/' || p_room || '/' || v_client || '.jpg');
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

grant usage on schema tests to authenticated, anon, service_role;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ------------------------------------------------------------------ the cast
-- m: the author. k: her mutual friend. p: a member of Everyone (follows nobody, no friend). s: a stranger without the Book.
-- b: blocked with m, who has the Book. o: the owner of the instance. d: a member whose account is deleted at the end.

select tests.member('m@note-photo.test', 'Mia') as m \gset
select tests.member('k@note-photo.test', 'Kai') as k \gset
select tests.member('p@note-photo.test', 'Pia') as p \gset
select tests.member('s@note-photo.test', 'Sam') as s \gset
select tests.member('b@note-photo.test', 'Bo') as b \gset
select tests.member('o@note-photo.test', 'Owen') as own \gset
select tests.member('d@note-photo.test', 'Dee') as d \gset
select tests.follow(:'m', :'k'), tests.follow(:'k', :'m');
select tests.block(:'m', :'b');
select tests.name_owner(:'own');
select tests.switch(true);

select tests.act_as(:'m');
select (public.add_to_library(tests.snap('Pictures of Notes'))).book_id as book \gset
select tests.act_as(:'k');
select public.add_to_library(tests.snap('Pictures of Notes'));
select tests.act_as(:'p');
select public.add_to_library(tests.snap('Pictures of Notes'));
select tests.act_as(:'b');
select public.add_to_library(tests.snap('Pictures of Notes'));
select tests.act_as(:'d');
select public.add_to_library(tests.snap('Pictures of Notes'));

select tests.act_as(:'m');
select public.set_book_chapters(:'book', 4) -> 'room' ->> 'id' as room \gset
select (select c ->> 'id' from jsonb_array_elements(public.book_notes(:'book') -> 'room' -> 'chapters') c
         where (c ->> 'position')::int = 1) as ch1 \gset
select (select c ->> 'id' from jsonb_array_elements(public.book_notes(:'book') -> 'room' -> 'chapters') c
         where (c ->> 'position')::int = 2) as ch2 \gset
select tests.act_as(:'k');
select public.set_note_chapter(:'room', 4);
select tests.act_as(:'p');
select public.set_note_chapter(:'room', 4);
select tests.act_as(:'b');
select public.set_note_chapter(:'room', 4);
select tests.act_as(:'m');
select public.set_note_chapter(:'room', 4);

select gen_random_uuid() as c1, gen_random_uuid() as c2, gen_random_uuid() as c3, gen_random_uuid() as c4,
       gen_random_uuid() as c5, gen_random_uuid() as c6, gen_random_uuid() as c7, gen_random_uuid() as c8 \gset

-- ------------------------------------------------------------------ the bucket

select is(tests.bucket_row(),
          '(f,2097152,"{image/jpeg,image/png,image/webp}")', 'the bucket is private, 2 MB, the three types');

-- ------------------------------------------------------------------ the upload policy

select tests.act_as(:'m');
select is(tests.upload(tests.path(:'m', :'room', :'c1'), :'m'), 'ok', 'upload: her own folder of a Notes room of a Book she has');
select is(tests.upload(tests.path(:'m', :'room', gen_random_uuid(), 'gif'), :'m'), '42501', 'upload: a name with another extension is refused');
select is(tests.upload('x/y.jpg', :'m'), '42501', 'upload: a name that is no object name is refused');
select is(tests.upload(tests.path(:'k', :'room', gen_random_uuid()), :'m'), '42501', 'upload: another member''s folder is refused');
select is(tests.upload(tests.path(:'m', gen_random_uuid(), gen_random_uuid()), :'m'), '42501', 'upload: a room that is none is refused');
select tests.act_as(:'s');
select is(tests.upload(tests.path(:'s', :'room', gen_random_uuid()), :'s'), '42501', 'upload: a member without the Book may not write into its room');
select tests.act_as(:'k');
select is(tests.upload(tests.path(:'m', :'room', gen_random_uuid()), :'k'), '42501', 'upload: a friend cannot write into her folder');
select tests.act_anon();
select is(tests.upload(tests.path(:'m', :'room', gen_random_uuid()), :'m'), '42501', 'upload: signed out is refused');

-- ------------------------------------------------------------------ the author posts a photo

select tests.act_as(:'m');
select public.post_note_photo(:'room', :'ch1', :'c1', tests.path(:'m', :'room', :'c1'), 'image/jpeg', 800, 600) as v1 \gset
select is(:'v1'::jsonb ->> 'visibility', 'private', 'post_note_photo: private');
select is(:'v1'::jsonb ->> 'body', '', 'post_note_photo: no words');
select is(:'v1'::jsonb ->> 'kind', 'note', 'post_note_photo: a live note for the app');
select is(:'v1'::jsonb -> 'photo' ->> 'path', tests.path(:'m', :'room', :'c1'), 'the answer names the object (never a URL)');
select is(:'v1'::jsonb -> 'photo' ->> 'mime', 'image/jpeg', 'the answer says the type');
select is(:'v1'::jsonb -> 'photo' ->> 'width', '800', 'the answer says the width');
select is(:'v1'::jsonb -> 'photo' ->> 'height', '600', 'and the height');
select is(:'v1'::jsonb ->> 'mine', 'true', 'and that it is hers');
select is(:'v1'::jsonb ->> 'spoiler', 'false', 'and no spoiler unless she asked for one');
select ok(j->'gif' is null, 'a photo note carries no gif key') from (select :'v1'::jsonb as j) x;
select is(tests.commit_point(), 'authenticated: ok', 'post_note_photo commits as a member');
select :'v1'::jsonb ->> 'id' as n1 \gset

select is(public.post_note_photo(:'room', :'ch1', :'c1', tests.path(:'m', :'room', :'c1'), 'image/jpeg', 800, 600) ->> 'id',
          :'n1', 'idempotent on the client id: the same call answers the note it made');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'n1'), 1,
          'note_messages: it is in her thread');
select is((select x -> 'photo' ->> 'mime' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'n1'),
          'image/jpeg', 'the thread carries the photo, to her');
select is(tests.seen(tests.path(:'m', :'room', :'c1')), 1, 'she can see her own object (the select policy lets her through)');
select is((public.book_notes(:'book') -> 'room' -> 'chapters' -> 0 ->> 'count')::int, 1, 'her chapter counts it');

select is(tests.outcome(format('select public.post_note(%L, %L, %L, %L, %L)', :'room', :'ch1', :'c1', 'a text', 'private')),
          'PT409 client_id_reused', 'post_note: a photo note''s client id is client_id_reused, never answered as text');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch2', :'c1', tests.path(:'m', :'room', :'c1'), 'image/jpeg')),
          'PT409 client_id_reused', 'the same client id for another chapter is client_id_reused');

-- a text note's client id cannot be taken by a photo post
select public.post_note(:'room', :'ch1', :'c2', 'my text', 'private') ->> 'id' as t1 \gset
select is(tests.outcome(format('select tests.say_photo(%L, %L, %L)', :'room', :'ch1', :'c2')),
          'PT409 client_id_reused', 'a text note''s client id is not a photo post''s');

-- ------------------------------------------------------------------ refusals of the photo post

select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          '22023 photo_missing', 'no object at its name: photo_missing');
select tests.obj(tests.path(:'m', :'room', :'c3'), :'m', 'image/png');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          '22023 photo_invalid', 'an object of another type than said: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c3', tests.path(:'k', :'room', :'c3'), 'image/jpeg')),
          '22023 photo_invalid', 'a name that is not hers: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'ch1', :'c3'), 'image/jpeg')),
          '22023 photo_invalid', 'a name in another room: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3', 'png'), 'image/png')),
          '22023 photo_missing', 'the name has to be where the type says: another extension finds no object');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 0, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          '22023 photo_invalid', 'no width: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 12001, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          '22023 photo_invalid', 'over 12000 px: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, null)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          '22023 photo_invalid', 'no height: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/gif')),
          '22023 photo_invalid', 'a type that is none of three: photo_invalid');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', gen_random_uuid(), :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          'PT404 not_found', 'a chapter that is none: not_found');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', gen_random_uuid(), :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg')),
          'PT404 not_found', 'a room that is none: not_found');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600, null, %L)', :'room', :'ch1', :'c3', tests.path(:'m', :'room', :'c3'), 'image/jpeg', 'members')),
          '22023 invalid_visibility', 'an audience that is none: invalid_visibility');
select tests.obj(tests.path(:'m', :'room', :'c4'), :'m', 'image/jpeg', 2 * 1024 * 1024 + 1);
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c4', tests.path(:'m', :'room', :'c4'), 'image/jpeg')),
          '22023 photo_too_large', 'over 2 MB: photo_too_large');
select tests.obj(tests.path(:'m', :'room', :'c5'), :'m', 'image/jpeg', 0);
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', :'c5', tests.path(:'m', :'room', :'c5'), 'image/jpeg')),
          '22023 photo_invalid', 'an empty object: photo_invalid');

select tests.act_as(:'s');
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', gen_random_uuid(), 'x', 'image/jpeg')),
          'PT403 notes_need_book', 'without the Book: notes_need_book');
select tests.act_anon();
select is(tests.outcome(format('select public.post_note_photo(%L, %L, %L, %L, %L, 800, 600)', :'room', :'ch1', gen_random_uuid(), 'x', 'image/jpeg')),
          '42501 permission denied for function post_note_photo', 'signed out: no execute');
select tests.act_as(:'m');

-- ------------------------------------------------------------------ the author posts a GIF

select tests.say_gif(:'room', :'ch1', :'c6') as g1 \gset
select is(:'g1'::jsonb ->> 'kind', 'note', 'post_note_gif: a live note for the app');
select is(:'g1'::jsonb ->> 'body', '', 'post_note_gif: no words');
select is(:'g1'::jsonb -> 'gif' ->> 'url', 'https://static.klipy.com/media/x.webp', 'the answer names the provider''s URL');
select is(:'g1'::jsonb -> 'gif' ->> 'width', '480', 'the answer says the width');
select is(:'g1'::jsonb -> 'gif' ->> 'height', '360', 'and the height');
select ok(j->'photo' is null and j->'voice' is null, 'a GIF note carries no photo or voice key') from (select :'g1'::jsonb as j) x;
select is(tests.commit_point(), 'authenticated: ok', 'post_note_gif commits as a member');
select :'g1'::jsonb ->> 'id' as n2 \gset

select is(tests.say_gif(:'room', :'ch1', :'c6') ->> 'id', :'n2', 'idempotent on the client id: the same call answers the note it made');
select is(tests.outcome(format('select tests.say_gif(%L, %L, %L)', :'room', :'ch1', :'c1')),
          'PT409 client_id_reused', 'a photo note''s client id is not a GIF post''s');

-- ------------------------------------------------------------------ refusals of the GIF post

select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), 'null'::jsonb)),
          '22023 gif_invalid', 'no gif at all: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '"x"'::jsonb)),
          '22023 gif_invalid', 'a gif that is no object: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"width": 480, "height": 360}'::jsonb)),
          '22023 gif_invalid', 'no URL: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "http://static.klipy.com/x.webp", "width": 480, "height": 360}'::jsonb)),
          '22023 gif_invalid', 'not https: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "https://evil.com/x.webp", "width": 480, "height": 360}'::jsonb)),
          '22023 gif_invalid', 'another host: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "https://static.klipy.com.evil.com/x.webp", "width": 480, "height": 360}'::jsonb)),
          '22023 gif_invalid', 'a host that only looks like the provider''s: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), jsonb_build_object('url', 'https://static.klipy.com/' || repeat('x', 500), 'width', 480, 'height', 360))),
          '22023 gif_invalid', 'over 500 characters: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "https://static.klipy.com/x.webp", "width": 0, "height": 360}'::jsonb)),
          '22023 gif_invalid', 'no width: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "https://static.klipy.com/x.webp", "width": 100000, "height": 360}'::jsonb)),
          '22023 gif_invalid', 'over 99999 px: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "https://static.klipy.com/x.webp", "width": "480", "height": 360}'::jsonb)),
          '22023 gif_invalid', 'a width that is no number: gif_invalid');
select is(tests.outcome(format('select public.post_note_gif(%L, %L, %L, %L)', :'room', :'ch1', gen_random_uuid(), '{"url": "https://static.klipy.com/x.webp", "width": 480}'::jsonb)),
          '22023 gif_invalid', 'no height: gif_invalid');
select ok(tests.say_gif(:'room', :'ch2', gen_random_uuid(), null, 'private', false, 'https://static12.klipy.com/a/b+c.webp?q=1&r=2') ? 'gif',
          'a numbered CDN host and the URL''s own characters are taken');

-- ------------------------------------------------------------------ the levels: Friends and Everyone

select tests.say_photo(:'room', :'ch1', gen_random_uuid(), null, 'image/jpeg', 'friends') ->> 'id' as nf \gset
select tests.say_gif(:'room', :'ch1', gen_random_uuid(), null, 'friends') ->> 'id' as ngf \gset
select is(tests.commit_point(), 'authenticated: ok', 'the Friends notes commit as a member');

select tests.act_as(:'k');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' in (:'nf', :'ngf')), 2,
          'a mutual friend: both Friends notes are in her thread');
select is(tests.seen(tests.photo_path_of(:'nf')), 1,
          'a mutual friend can see the Friends photo''s object, so a URL is signed for her');
select is((select x -> 'gif' ->> 'url' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'ngf'),
          'https://static.klipy.com/media/x.webp', 'and the Friends GIF''s URL is the public one, nothing signed');

select tests.act_as(:'p');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' in (:'nf', :'ngf')), 0,
          'a member of Everyone who is no friend: no Friends note');
select is(tests.seen(tests.photo_path_of(:'nf')), 0, 'and cannot see the object');

select tests.act_as(:'m');
select tests.say_photo(:'room', :'ch1', gen_random_uuid(), null, 'image/jpeg', 'public') ->> 'id' as np \gset
select tests.say_gif(:'room', :'ch1', gen_random_uuid(), null, 'public') ->> 'id' as ngp \gset
select is(tests.commit_point(), 'authenticated: ok', 'the Everyone notes commit as a member');

select tests.act_as(:'p');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' in (:'np', :'ngp')), 2,
          'a member of Everyone: both Everyone notes are in her thread while the switch is on');
select is(tests.seen(tests.photo_path_of(:'np')), 1, 'and can see the Everyone photo''s object');
select tests.act_as(:'s');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' in (:'np', :'ngp')), 2,
          'a stranger without the Book: Everyone means every signed-in member');

select tests.switch(false);
select tests.act_as(:'p');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' in (:'np', :'ngp')), 0,
          'the switch off: an Everyone note falls back to Friends, and she is no friend');
select tests.act_as(:'k');
select is((select x ->> 'effectiveVisibility' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'nf'),
          'friends', 'a Friends note is unaffected');
select tests.act_as(:'m');
select is((select x ->> 'effectiveVisibility' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'np'),
          'friends', 'and the author sees the fallback level');
select is(tests.outcome(format('select tests.say_photo(%L, %L, gen_random_uuid(), null, %L, %L)', :'room', :'ch1', 'image/jpeg', 'public')),
          'PT409 notes_public_off', 'and no new Everyone note while the switch is off');
select tests.switch(true);

-- ------------------------------------------------------------------ nobody else sees a private note

select tests.act_as(:'k');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'n1'), 0,
          'a mutual friend: the private photo is not in her thread');
select ok(position(:'n1' in public.note_messages(:'room', :'ch1')::text) = 0
          and position(tests.path(:'m', :'room', :'c1') in public.note_messages(:'room', :'ch1')::text) = 0,
          'a friend: the thread holds no id or object name of it');
select is(tests.seen(tests.path(:'m', :'room', :'c1')), 0, 'a friend cannot see the object, so no URL is signed for her');
select is(tests.outcome(format('select public.react_to_note(%L, %L)', :'n1', '❤️')), 'PT404 not_found', 'a friend cannot react to it');
select is(tests.outcome(format('select public.report_note(%L, %L)', :'n1', 'spam')), 'PT404 not_found', 'a friend cannot report it');
select is(tests.outcome(format('select public.set_note_visibility(%L, %L)', :'n1', 'friends')), 'PT404 not_found', 'a friend cannot change its level');
select is(tests.outcome(format('select public.delete_note(%L)', :'n1')), 'PT404 not_found', 'a friend cannot delete it');

select tests.act_as(:'b');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'n1'), 0, 'a blocked member: not in her thread');
select is(tests.seen(tests.path(:'m', :'room', :'c1')), 0, 'a blocked member cannot see the object');

select tests.act_as(:'own');
select is(tests.seen(tests.path(:'m', :'room', :'c1')), 0, 'the owner of the instance cannot see the object either');
select is((select count(*)::int from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'n1'), 0, 'nor the note');

select tests.act_anon();
select is(tests.seen(tests.path(:'m', :'room', :'c1')), 0, 'signed out cannot see the object');
reset role;
select is(tests.can_see(:'k', :'n1'), false, 'can_see_note: not for a friend');
select is(tests.can_see(:'m', :'n1'), true, 'can_see_note: her');
select is(tests.visible_to(:'k', :'room', :'n1'), false, 'visible_notes agrees: not a friend');
select is(tests.visible_to(:'m', :'room', :'n1'), true, 'visible_notes agrees: her');

-- ------------------------------------------------------------------ replies and quotes

select tests.act_as(:'m');
select tests.say_photo(:'room', :'ch1', gen_random_uuid(), :'t1') ->> 'id' as rp \gset
select ok(:'rp' is not null, 'a photo note may answer her own private text note');
select is(tests.outcome(format('select tests.say_photo(%L, %L, gen_random_uuid(), %L)', :'room', :'ch2', :'t1')),
          '22023 reply_not_visible', 'nor a note of another chapter');
select is(tests.outcome(format('select tests.say_photo(%L, %L, gen_random_uuid(), %L)', :'room', :'ch1', gen_random_uuid())),
          '22023 reply_not_visible', 'nor a note that is none');
select tests.act_as(:'k');
select public.post_note(:'room', :'ch1', gen_random_uuid(), 'Kai''s private note', 'private') ->> 'id' as kn \gset
select tests.act_as(:'m');
select is(tests.outcome(format('select tests.say_photo(%L, %L, gen_random_uuid(), %L)', :'room', :'ch1', :'kn')),
          '22023 reply_not_visible', 'nor a note she cannot see');
select public.post_note(:'room', :'ch1', gen_random_uuid(), 'a friends note', 'friends') ->> 'id' as fr \gset
select is(tests.outcome(format('select tests.say_photo(%L, %L, gen_random_uuid(), %L, %L, %L)', :'room', :'ch1', :'fr', 'image/jpeg', 'public')),
          '22023 note_wider_than_parent', 'an Everyone answer to a Friends note is wider than its parent');
select tests.say_gif(:'room', :'ch1', gen_random_uuid(), :'fr', 'friends') ->> 'id' as rg \gset
select ok(:'rg' is not null, 'a GIF note may answer a visible Friends note at its own level');
select is(tests.commit_point(), 'authenticated: ok', 'the answers commit as a member');

select public.post_note(:'room', :'ch1', gen_random_uuid(), 'a text answer', 'private', :'n1') ->> 'id' as ta \gset
select is((select x -> 'quote' ->> 'media' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'ta'),
          'photo', 'the quote of a photo note says photo');
select is((select x -> 'quote' ->> 'excerpt' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'ta'),
          '', 'and never leaks the picture (there are no words)');
select public.post_note(:'room', :'ch1', gen_random_uuid(), 'another text answer', 'private', :'n2') ->> 'id' as tg \gset
select is((select x -> 'quote' ->> 'media' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'tg'),
          'gif', 'the quote of a GIF note says gif');
select is((select x -> 'quote' ->> 'media' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'t1'),
          null, 'the quote of a text note says no media');

-- ------------------------------------------------------------------ spoiler

select tests.say_photo(:'room', :'ch1', gen_random_uuid(), null, 'image/jpeg', 'private', true) as sp \gset
select is(:'sp'::jsonb ->> 'spoiler', 'true', 'a photo note carries the spoiler flag she set');
select :'sp'::jsonb ->> 'id' as nsp \gset
select tests.say_gif(:'room', :'ch1', gen_random_uuid(), null, 'private', true) as sg \gset
select is(:'sg'::jsonb ->> 'spoiler', 'true', 'and a GIF note does');
select :'sg'::jsonb ->> 'id' as nsg \gset
select public.post_note(:'room', :'ch1', gen_random_uuid(), 'an answer', 'private', :'nsp') ->> 'id' as tsp \gset
select is((select x -> 'quote' ->> 'spoiler' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'tsp'),
          'true', 'the quote of a spoiler photo says spoiler');
select is((select x -> 'quote' ->> 'media' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'tsp'),
          'photo', 'and names the media, never shows it');
select public.post_note(:'room', :'ch1', gen_random_uuid(), 'an answer to the GIF', 'private', :'nsg') ->> 'id' as tsg \gset
select is((select x -> 'quote' ->> 'spoiler' from jsonb_array_elements(public.note_messages(:'room', :'ch1')) x where x ->> 'id' = :'tsg'),
          'true', 'the quote of a spoiler GIF says spoiler');

-- ------------------------------------------------------------------ edit_note takes text only

select is(tests.outcome(format('select public.edit_note(%L, %L)', :'n1', 'new words')),
          '22023 note_not_editable', 'edit_note: a photo note is not editable');
select is(tests.outcome(format('select public.edit_note(%L, %L)', :'n2', 'new words')),
          '22023 note_not_editable', 'edit_note: a GIF note is not editable');
select is(public.edit_note(:'t1', 'new words') ->> 'body', 'new words', 'edit_note: a text note still is');

-- ------------------------------------------------------------------ the caps

select tests.clear_calls(:'m');
select tests.fill_calls(:'m', 'media', 30);
select is(tests.outcome(format('select tests.say_photo(%L, %L, gen_random_uuid())', :'room', :'ch1')), 'PT429 rate_limited', 'the thirty-first media note in a minute: rate_limited');
select is(tests.outcome(format('select tests.say_gif(%L, %L, gen_random_uuid())', :'room', :'ch1')), 'PT429 rate_limited', 'and a GIF counts against the same cap');
select tests.clear_calls(:'m');
select tests.fill_calls(:'m', 'media_day', 200);
select is(tests.outcome(format('select tests.say_gif(%L, %L, gen_random_uuid())', :'room', :'ch1')), 'PT429 rate_limited', 'the two hundred and first media note in a day: rate_limited');
select tests.clear_calls(:'m');
select is(tests.outcome(format('select tests.say_gif(%L, %L, gen_random_uuid())', :'room', :'ch1')), 'ok', 'and the ledger forgotten, she can again');
select tests.clear_objects(:'m');
select tests.fill_objects(:'m', :'room', 20);
select is(tests.upload(tests.path(:'m', :'room', gen_random_uuid()), :'m'), '42501', 'the hourly upload cap: the twenty-first object in an hour is refused');
select tests.clear_objects(:'m');
select is(tests.upload(tests.path(:'m', :'room', gen_random_uuid()), :'m'), 'ok', 'and fine again when they are gone');

-- ------------------------------------------------------------------ the other kinds are untouched

select is(public.post_note(:'room', :'ch1', gen_random_uuid(), 'plain', 'friends') ->> 'kind', 'note', 'post_note still posts a text note at Friends');
select ok(j->'photo' is null and j->'gif' is null, 'and a text note carries no photo or gif key') from (select public.post_note(:'room', :'ch1', gen_random_uuid(), 'plain 2', 'private') as j) x;

-- ------------------------------------------------------------------ the table's own backstop

reset role;
select is(tests.raw_photo(:'room', :'ch1', :'m', 'public'), 'ok', 'the table takes a photo note at Everyone, whoever writes it');
select is(tests.raw_photo(:'room', :'ch1', :'m', 'private', 'x/y.jpg'), '23514', 'and refuses an object name that is not hers');
select is(tests.raw_photo(:'room', :'ch1', :'m', 'private', null, 'image/gif'), '23514', 'and a type that is none of three');
select is(tests.raw_gif(:'room', :'ch1', :'m', 'private', 'https://evil.com/x.webp'), '23514', 'and a GIF URL off the provider''s CDN');
select is(tests.raw_text_photo(:'room', :'ch1', :'m'), '23514', 'a text note carries no photo columns');
select is(tests.outcome(format('update public.room_messages set kind = %L where id = %L', 'photo', :'t1')),
          '23514 room_message_invalid: a note does not change its kind', 'a note never changes its kind');

-- ------------------------------------------------------------------ delete: a tombstone, the object queued

select tests.act_as(:'m');
select tests.say_photo(:'room', :'ch1', :'c7') ->> 'id' as n3 \gset
select is(tests.in_trash('note-photo', tests.path(:'m', :'room', :'c7')), false, 'a live photo note''s object is not in the queue');
select is(public.delete_note(:'n3') ->> 'kind', 'removed', 'delete_note: a tombstone');
select is(tests.commit_point(), 'authenticated: ok', 'delete_note commits as a member');
select is(tests.in_trash('note-photo', tests.path(:'m', :'room', :'c7')), true, 'deleting queued the object (bucket note-photo)');
select is((tests.row_of(:'n3') ->> 'photo_object') is null and (tests.row_of(:'n3') ->> 'photo_mime') is null
          and (tests.row_of(:'n3') ->> 'photo_width') is null and (tests.row_of(:'n3') ->> 'photo_height') is null, true,
          'the tombstone keeps no photo columns');
select is(tests.seen(tests.path(:'m', :'room', :'c7')), 0, 'and not even she can sign it any more (nothing points at it)');
select tests.say_gif(:'room', :'ch1', :'c8') ->> 'id' as n4 \gset
select is(public.delete_note(:'n4') ->> 'kind', 'removed', 'delete_note: a GIF tombstone too');
select is((tests.row_of(:'n4') ->> 'gif_url') is null and (tests.row_of(:'n4') ->> 'gif_width') is null, true, 'the tombstone keeps no GIF columns');
select is(public.delete_note(:'n3') ->> 'kind', 'removed', 'deleting again changes nothing');

-- ------------------------------------------------------------------ the owner removes one

select tests.say_photo(:'room', :'ch1', gen_random_uuid()) as j5 \gset
select :'j5'::jsonb ->> 'id' as n5, :'j5'::jsonb -> 'photo' ->> 'path' as n5path \gset
select tests.say_gif(:'room', :'ch1', gen_random_uuid()) ->> 'id' as n6 \gset
select tests.act_as(:'own');
select is(public.owner_remove_note(:'n5', 'test'), '{"removed": true}'::jsonb, 'owner_remove_note works on a photo note');
select is(public.owner_remove_note(:'n6', 'test'), '{"removed": true}'::jsonb, 'and on a GIF note');
select is(tests.commit_point(), 'authenticated: ok', 'owner_remove_note commits as the owner');
reset role;
select is(tests.in_trash('note-photo', :'n5path'), true, 'the owner''s removal queued the object');
select is((select body from private.note_moderation_log where message_id = :'n5'), '[photo note]', 'the record says "photo note", never the picture');
select is((select body from private.note_moderation_log where message_id = :'n6'), '[GIF note]', 'and "GIF note" for a GIF');

-- ------------------------------------------------------------------ the sweep

select tests.act_as(:'m');
select is(tests.outcome('select public.voice_sweep_batch()'), '42501 permission denied for function voice_sweep_batch', 'a member cannot ask the sweep');
reset role;
select tests.act_service();
select is((select count(*)::int from jsonb_array_elements(public.voice_sweep_batch(500, interval '6 hours', false)) e
            where e ->> 'bucket' = 'note-photo' and e ->> 'path' in (tests.path(:'m', :'room', :'c7'), :'n5path')), 2,
          'the sweep hands out the queued photo objects, with their bucket');
reset role;
select is(tests.attempts('note-photo', tests.path(:'m', :'room', :'c7')), 1, 'and counts the try');
select tests.act_service();
select is((select count(*)::int from jsonb_array_elements(public.voice_sweep_batch(500, interval '6 hours', false)) e
            where e ->> 'path' in (tests.path(:'m', :'room', :'c7'), :'n5path')), 0, 'a path just tried waits before it is handed out again');
select is((select count(*)::int from unnest(public.buddy_voice_sweep_batch(500, interval '6 hours', false)) x where x in (tests.path(:'m', :'room', :'c7'), :'n5path')), 0,
          'the buddy half of the sweep never hands out a note-photo path');
select public.voice_sweep_done(jsonb_build_array(jsonb_build_object('bucket', 'note-photo', 'path', tests.path(:'m', :'room', :'c7'))));
reset role;
select is(tests.in_trash('note-photo', tests.path(:'m', :'room', :'c7')), false, 'voice_sweep_done forgets the removed path');
select is(tests.in_trash('note-photo', :'n5path'), true, 'and only that one');

-- orphans: older than the grace, queued on the hourly run; a young or attached one is left
select tests.obj(tests.path(:'m', :'room', gen_random_uuid()), :'m', 'image/jpeg', 1000, interval '1 hour');
select tests.path(:'m', :'room', gen_random_uuid()) as old_orphan \gset
select tests.obj(:'old_orphan', :'m', 'image/jpeg', 1000, interval '8 hours');
select tests.age_obj(tests.path(:'m', :'room', :'c1'), interval '9 hours');
select tests.act_service();
select ok(exists (select 1 from jsonb_array_elements(public.voice_sweep_batch(500, interval '6 hours', true)) e where e ->> 'path' = :'old_orphan' and e ->> 'bucket' = 'note-photo'),
          'the hourly run queues and hands out an upload no note points at that is older than the grace');
reset role;
select is(tests.in_trash('note-photo', tests.path(:'m', :'room', :'c1')), false, 'an object a live photo note points at is never swept, however old');
select is(tests.obj_there(tests.path(:'m', :'room', :'c1')), true, 'and is still there');

-- a queued path whose note came back, or whose object is gone, is forgotten
select tests.queue('note-photo', tests.path(:'m', :'room', :'c1'));
select tests.queue('note-photo', tests.path(:'m', :'room', gen_random_uuid()));
select tests.act_service();
select is((select count(*)::int from jsonb_array_elements(public.voice_sweep_batch(500, interval '6 hours', false)) e where e ->> 'path' = tests.path(:'m', :'room', :'c1')), 0,
          'a queued path a live note points at is not handed out');
reset role;
select is(tests.in_trash('note-photo', tests.path(:'m', :'room', :'c1')), false, 'and is forgotten');

-- ------------------------------------------------------------------ grants

select is(has_function_privilege('authenticated', 'public.post_note_photo(uuid, uuid, uuid, text, text, integer, integer, uuid, text, boolean)', 'execute'), true, 'authenticated: post_note_photo');
select is(has_function_privilege('anon', 'public.post_note_photo(uuid, uuid, uuid, text, text, integer, integer, uuid, text, boolean)', 'execute'), false, 'anon: no post_note_photo');
select is(has_function_privilege('authenticated', 'public.post_note_gif(uuid, uuid, uuid, jsonb, uuid, text, boolean)', 'execute'), true, 'authenticated: post_note_gif');
select is(has_function_privilege('anon', 'public.post_note_gif(uuid, uuid, uuid, jsonb, uuid, text, boolean)', 'execute'), false, 'anon: no post_note_gif');
select is(has_function_privilege('authenticated', 'public.voice_sweep_batch(integer, interval, boolean)', 'execute'), false, 'authenticated: no voice_sweep_batch');
select is(has_function_privilege('service_role', 'public.voice_sweep_batch(integer, interval, boolean)', 'execute'), true, 'service_role: voice_sweep_batch');
select is(has_function_privilege('service_role', 'public.voice_sweep_done(jsonb)', 'execute'), true, 'service_role: voice_sweep_done');
select is(has_function_privilege('authenticated', 'private.voice_sweep_pick(text[], integer, interval, boolean)', 'execute'), false, 'authenticated: no private.voice_sweep_pick');
select is(has_function_privilege('authenticated', 'private.note_photo_gone()', 'execute'), false, 'authenticated: no private.note_photo_gone');
select is(has_function_privilege('authenticated', 'private.note_photo_attached(text)', 'execute'), false, 'authenticated: no private.note_photo_attached');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'note_photo_%'), 2, 'two policies on the bucket: select and insert');
select is((select array_agg(cmd order by cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'note_photo_%'), array['INSERT', 'SELECT'], 'and no update, no delete');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.proname in ('post_note_photo', 'post_note_gif', 'note_photo_gone', 'note_photo_readable', 'note_photo_writable',
                  'note_photo_attached', 'voice_sweep_pick', 'voice_sweep_batch', 'voice_sweep_done', 'room_messages_check') and not p.prosecdef), 0,
          'every function of the photo and GIF notes that runs as the member or at commit is security definer');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.proname in ('post_note_photo', 'post_note_gif', 'note_photo_gone', 'note_photo_readable', 'note_photo_writable',
                  'note_photo_attached', 'voice_sweep_pick', 'voice_sweep_batch', 'voice_sweep_done', 'room_messages_check', 'note_photo_path', 'note_photo_parts', 'note_photo_ext')
              and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))), 0,
          'and every one pins its search_path');

-- ------------------------------------------------------------------ account deletion queues the object

select tests.act_as(:'d');
select tests.say_photo(:'room', :'ch1', gen_random_uuid()) as dj \gset
select :'dj'::jsonb -> 'photo' ->> 'path' as dpath \gset
select is(tests.in_trash('note-photo', :'dpath'), false, 'before the deletion nothing is queued');
select public.delete_my_account();
reset role;
select is(tests.in_trash('note-photo', :'dpath'), true, 'deleting her account queued her photo object (the cascade fires the trigger)');
select is((select count(*)::int from public.room_messages where author_id = :'d'), 0, 'and her notes are gone');

select * from finish();
rollback;
