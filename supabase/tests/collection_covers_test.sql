-- Collections' custom cover (20270101160000_collection_covers.sql):
--   supabase test db
--
-- A Collection may have a custom uploaded cover instead of the Books mosaic.
-- The `collection-covers` bucket is private (no public URL) and keeps every
-- file in the member's own folder and Collection:
--
--   collection-covers/<member id>/<collection id>/<hash>.webp|jpg
--
-- The test proves the bucket's limits and MIME types, the storage RLS policies
-- (the member uploads, reads, replaces and deletes only her own shaped paths;
-- another member and a signed-out caller can do none of that), the table's
-- path check (own member, own Collection, 32-hex hash, WebP/JPEG), that
-- members cannot write the table directly, `set_collection_cover`'s validation
-- and previous-path answer, and that account deletion is not blocked by a
-- remaining cover file (the client clears the folder before deletion). Every
-- assertion acts as a real signed-in member or looks only at rows this test
-- made.

begin;
select plan(43);

create schema if not exists tests;

-- ------------------------------------------------------------------ fixtures

insert into public.invite_codes (code, label, max_uses) values ('T-COLL-CVR', 'collection covers test', 10);

create or replace function tests.member(p_email text)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, '{"invite_code":"T-COLL-CVR"}'::jsonb, now(), now(), now());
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

-- Her files in the bucket, past RLS.
create or replace function tests.files_of(p_member uuid)
returns bigint language sql security definer as $$
  select count(*) from storage.objects
   where bucket_id = 'collection-covers' and (storage.foldername(name))[1] = p_member::text
$$;

create or replace function tests.has_account(p_member uuid)
returns boolean language sql security definer as $$
  select exists (select 1 from public.accounts where id = p_member)
$$;

select tests.member('ida@cover.test') as ida \gset
select tests.member('bea@cover.test') as bea \gset
select tests.member('zoe@cover.test') as zoe \gset

grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

-- A delete in SQL is refused by Storage's own guard unless asked for; the API
-- deletes through it the same way. Asked for here so the policies are what decide.
select set_config('storage.allow_delete_query', 'true', true);

-- ------------------------------------------------------------------ the bucket

select is((select public from storage.buckets where id = 'collection-covers'), false,
  'the collection-covers bucket is private: no public URL');
select is((select file_size_limit from storage.buckets where id = 'collection-covers'), 524288::bigint,
  'it takes files up to 512 kB');
select is((select allowed_mime_types from storage.buckets where id = 'collection-covers'),
  array['image/webp', 'image/jpeg'], 'WebP and JPEG only');

-- --------------------------------------------------------------- collections

select tests.act_as(:'ida');
select id as ida_shelf from public.create_collection('Ida shelf') \gset
select id as ida_other from public.create_collection('Ida other') \gset
select tests.act_as(:'bea');
select id as bea_shelf from public.create_collection('Bea shelf') \gset

select :'ida' || '/' || :'ida_shelf' || '/' || repeat('a1', 16) || '.webp' as path_a \gset
select :'ida' || '/' || :'ida_shelf' || '/' || repeat('b2', 16) || '.jpg' as path_b \gset
select :'ida' || '/' || :'ida_other' || '/' || repeat('c3', 16) || '.webp' as path_other \gset
select :'bea' || '/' || :'bea_shelf' || '/' || repeat('c9', 16) || '.webp' as path_bea \gset
select :'ida' || '/' || :'ida_shelf' || '/' || repeat('d4', 16) || '.webp' as path_missing \gset
select :'ida' || '/' || :'ida_shelf' || '/' || repeat('e5', 16) || '.webp' as path_temp \gset

-- ---------------------------------------------------------- storage RLS: Ida

select tests.act_as(:'ida');
select lives_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values
            ('collection-covers', %L, %L), ('collection-covers', %L, %L) $$,
         :'path_a', :'ida', :'path_b', :'ida'),
  'Ida uploads a WebP and a JPEG cover into her folder and Collection');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', %L, %L) $$,
         :'ida' || '/' || :'ida_shelf' || '/' || repeat('aa', 16) || '.png', :'ida'),
  '42501', null, 'another extension in her folder is refused');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', %L, %L) $$,
         :'ida' || '/' || :'ida_shelf' || '/abc.webp', :'ida'),
  '42501', null, 'a name without the 32-hex hash is refused');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', %L, %L) $$,
         :'ida' || '/' || repeat('ab', 16) || '.webp', :'ida'),
  '42501', null, 'a name without a Collection folder is refused');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', %L, %L) $$,
         :'bea' || '/' || :'bea_shelf' || '/' || repeat('ac', 16) || '.webp', :'ida'),
  '42501', null, 'a file in Bea''s folder is refused');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', %L, %L) $$,
         repeat('ad', 16) || '.webp', :'ida'),
  '42501', null, 'and one outside any folder');
select isnt_empty(
  format($$ select name from storage.objects where bucket_id = 'collection-covers' and name = %L $$, :'path_a'),
  'Ida reads her own cover');
select isnt_empty(
  format($$ update storage.objects set metadata = '{"size":1}' where bucket_id = 'collection-covers' and name = %L returning name $$,
         :'path_a'),
  'and replaces it');
insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', :'path_temp', :'ida');
select isnt_empty(
  format($$ delete from storage.objects where bucket_id = 'collection-covers' and name = %L returning name $$, :'path_temp'),
  'and deletes one of her own');

-- ---------------------------------------------------------- Bea cannot

select tests.act_as(:'bea');
select is_empty(
  format($$ select name from storage.objects where bucket_id = 'collection-covers' and (storage.foldername(name))[1] = %L $$, :'ida'),
  'Bea neither reads nor lists Ida''s cover files');
select is_empty(
  format($$ update storage.objects set metadata = '{}' where bucket_id = 'collection-covers' and name = %L returning name $$, :'path_a'),
  'nor overwrites one');
select is_empty(
  format($$ update storage.objects set name = %L where bucket_id = 'collection-covers' and name = %L returning name $$,
         :'bea' || '/' || :'bea_shelf' || '/' || repeat('af', 16) || '.webp', :'path_a'),
  'nor moves one into her own folder');
select is_empty(
  format($$ delete from storage.objects where bucket_id = 'collection-covers' and name = %L returning name $$, :'path_a'),
  'nor deletes one');
select throws_ok(
  format($$ select public.set_collection_cover(%L, %L) $$, :'ida_shelf', :'path_a'),
  'P0002', 'collection_missing', 'nor sets a cover on Ida''s Collection');
select is_empty(
  format($$ select cover_path from public.collections where id = %L $$, :'ida_shelf'),
  'nor reads Ida''s Collection');
reset role;
select is(tests.files_of(:'ida'), 2::bigint, 'Ida''s two files are where they were');

-- ---------------------------------------------------------- signed out

set local role anon;
select is_empty(
  format($$ select name from storage.objects where bucket_id = 'collection-covers' and (storage.foldername(name))[1] = %L $$, :'ida'),
  'a signed-out caller reads nothing');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('collection-covers', %L) $$,
         :'ida' || '/' || :'ida_shelf' || '/' || repeat('a7', 16) || '.webp'),
  '42501', null, 'and writes nothing');
select is_empty(
  format($$ delete from storage.objects where bucket_id = 'collection-covers' and name = %L returning name $$, :'path_a'),
  'and deletes nothing');
select throws_ok(
  format($$ select public.set_collection_cover(%L, null) $$, :'ida_shelf'),
  '42501', null, 'and cannot call set_collection_cover');
reset role;

-- --------------------------------------------------------- table protection

select tests.act_as(:'ida');
select throws_ok(
  format($$ update public.collections set cover_path = %L where id = %L $$, :'path_a', :'ida_shelf'),
  '42501', null, 'members cannot write collections.cover_path directly');
reset role;

select throws_ok(
  format($$ update public.collections set cover_path = %L where id = %L $$, 'not/a/cover.png', :'ida_shelf'),
  '23514', null, 'the table check refuses a malformed cover_path');
select throws_ok(
  format($$ update public.collections set cover_path = %L where id = %L $$, :'path_bea', :'ida_shelf'),
  '23514', null, 'another member''s path is refused');
select throws_ok(
  format($$ update public.collections set cover_path = %L where id = %L $$, :'path_other', :'ida_shelf'),
  '23514', null, 'another Collection''s path is refused');

-- --------------------------------------------------------- set_collection_cover

select tests.act_as(:'ida');
insert into storage.objects (bucket_id, name, owner_id)
values ('collection-covers', :'path_other', :'ida');
select throws_ok(
  format($$ select public.set_collection_cover(%L, %L) $$, :'ida_shelf', :'path_missing'),
  '22023', 'cover_missing', 'a cover that was not uploaded is refused');
select throws_ok(
  format($$ select public.set_collection_cover(%L, %L) $$, :'ida_shelf', :'path_bea'),
  '22023', 'cover_path_invalid', 'another member''s path is refused');
select throws_ok(
  format($$ select public.set_collection_cover(%L, %L) $$, :'ida_shelf', :'path_other'),
  '22023', 'cover_path_invalid', 'another Collection''s uploaded path is refused');
select throws_ok(
  format($$ select public.set_collection_cover(%L, %L) $$, :'ida_shelf',
         :'ida' || '/' || :'ida_shelf' || '/' || repeat('b8', 16) || '.png'),
  '22023', 'cover_path_invalid', 'a path that is not a 32-hex hash and WebP|JPEG is refused');
select is(public.set_collection_cover(:'ida_shelf', :'path_a'), null,
  'Ida sets her cover; she had none before');
select is((select cover_path from public.collections where id = :'ida_shelf'::uuid), :'path_a',
  'her Collection names it');
select is(public.set_collection_cover(:'ida_shelf', :'path_b'), :'path_a',
  'replacing it answers the path it replaced');
select is((select cover_path from public.collections where id = :'ida_shelf'::uuid), :'path_b',
  'and stores the new one');
select is(public.set_collection_cover(:'ida_shelf', null), :'path_b',
  'clearing it answers the path it cleared');
select is((select cover_path from public.collections where id = :'ida_shelf'::uuid), null,
  'and the Collection is back to the mosaic');
select is(public.set_collection_cover(:'ida_shelf', null), null,
  'clearing an already empty cover answers null');
select tests.act_as(null);
select throws_ok(format($$ select public.set_collection_cover(%L, null) $$, :'ida_shelf'),
  '42501', 'not_signed_in', 'a caller with no member is refused');
reset role;

-- ---------------------------------------------------- deleting the account

select tests.act_as(:'zoe');
select id as zoe_shelf from public.create_collection('Zoe shelf') \gset
select :'zoe' || '/' || :'zoe_shelf' || '/' || repeat('e8', 16) || '.webp' as zoe_path \gset
select lives_ok(
  format($$ insert into storage.objects (bucket_id, name, owner_id) values ('collection-covers', %L, %L) $$,
         :'zoe_path', :'zoe'),
  'Zoe uploads a cover');
select lives_ok($$ select public.delete_my_account() $$,
  'she can delete her account while a cover file is still in the bucket (no hard refusal in this cut)');
reset role;
select is(tests.has_account(:'zoe'), false, 'her account row is gone');
select is(tests.files_of(:'zoe'), 1::bigint,
  'and her cover file is left for the client to clear before deletion');

select * from finish();
rollback;
