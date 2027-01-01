-- Undo of a swipe-remove on a Collection (20270101150000_restore_collection_entry.sql):
--   supabase test db
--
-- `restore_collection_entry(collection, entry, position)` puts a Library entry
-- back on a Collection at its exact prior position, atomically, as the undo
-- after a removal. The test covers restoring into the gap a remove left, the
-- restored order, the `updated_at` bump, idempotency when the entry is already
-- back, every refusal (missing or cross-member Collection, missing or
-- cross-member Library entry, null / below 1 / past-the-end / occupied
-- position), and the grants (authenticated only, no signed-out caller).
-- Assertions act as a signed-in member and ask only about the rows this test
-- made.

begin;
select plan(25);

create schema if not exists tests;

-- ------------------------------------------------------------------ fixtures

insert into public.invite_codes (code, label, max_uses) values ('T-RESTORE', 'restore collection entry test', 10);

create or replace function tests.member(p_email text)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, '{"invite_code":"T-RESTORE"}'::jsonb, now(), now(), now());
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

-- Puts a Collection's last-edited time far back (as the owner of the tables).
create or replace function tests.age(p_collection uuid)
returns void language plpgsql security definer as $$
begin
  update public.collections set updated_at = timestamptz '2000-01-01 00:00+00' where id = p_collection;
end;
$$;

create or replace function tests.edited(p_collection uuid)
returns timestamptz language sql security definer as $$
  select updated_at from public.collections where id = p_collection
$$;

grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.member('ida@restore.test') as ida_id \gset
select tests.member('max@restore.test') as max_id \gset

\set piranesi '{"title":"Piranesi","authors":["Susanna Clarke"],"source":"apple","apple_id":"990000002001"}'
\set klara '{"title":"Klara and the Sun","authors":["Kazuo Ishiguro"],"source":"apple","apple_id":"990000002002"}'
\set dune '{"title":"Dune","authors":["Frank Herbert"],"source":"apple","apple_id":"990000002003"}'

-- ------------------------------------------------------------------ setup

select tests.act_as(:'ida_id');
select id as shelf_id from public.create_collection('Shelf') \gset
select id as e1 from public.add_to_collection(:'shelf_id', :'piranesi'::jsonb) \gset
select id as e2 from public.add_to_collection(:'shelf_id', :'klara'::jsonb) \gset
select id as e3 from public.add_to_collection(:'shelf_id', :'dune'::jsonb) \gset

-- ------------------------------------------------------------- restore gap

select lives_ok(format($$ select public.remove_from_collection(%L, %L) $$, :'shelf_id', :'e2'),
  'she takes the middle Book off the Collection');
select is(
  (select array_agg(position order by position) from public.collection_entries where collection_id = :'shelf_id'),
  array[1, 3], 'the remaining positions keep their gap');

select tests.age(:'shelf_id');
select entry_id as restored_entry, position as restored_position, added_at as restored_added_at
  from public.restore_collection_entry(:'shelf_id', :'e2', 2) \gset
select is(:'restored_entry'::uuid, :'e2'::uuid,
  'restoring returns the Library entry''s row');
select is(:'restored_position'::int, 2,
  'at its exact prior position');
select is(tests.edited(:'shelf_id'), now(),
  'restoring a Book is an edit of the Collection');
select is(
  (select array_agg(entry_id order by position) from public.collection_entries where collection_id = :'shelf_id'),
  array[:'e1'::uuid, :'e2'::uuid, :'e3'::uuid],
  'and the order is exactly what it was before the remove');

-- ------------------------------------------------------------- idempotency

select entry_id as again_entry, position as again_position
  from public.restore_collection_entry(:'shelf_id', :'e2', 2) \gset
select is(:'again_entry'::uuid, :'e2'::uuid,
  'restoring an already restored entry answers the existing membership');
select is(:'again_position'::int, 2,
  'and leaves its position as it is');
select is(
  (select count(*)::int from public.collection_entries
    where collection_id = :'shelf_id' and entry_id = :'e2'),
  1, 'with no duplicate membership');

-- ------------------------------------------------------------- refusals

select lives_ok(format($$ select public.remove_from_collection(%L, %L) $$, :'shelf_id', :'e3'),
  'she takes the last Book off the Collection too');
-- Now the positions are 1 and 2 (e1 and e2); restoring e3 belongs at 3.
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, null) $$, :'shelf_id', :'e3'),
  '22023', 'position_invalid', 'a missing position is refused');
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 0) $$, :'shelf_id', :'e3'),
  '22023', 'position_invalid', 'a position below 1 is refused');
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 4) $$, :'shelf_id', :'e3'),
  '22023', 'position_invalid', 'a position past the end is refused');
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 1) $$, :'shelf_id', :'e3'),
  '23505', 'position_taken', 'an occupied position is refused');
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 3) $$, :'shelf_id', gen_random_uuid()),
  'P0002', 'entry_missing', 'an entry that is not in her Library is refused');
select throws_ok(format($$ select public.restore_collection_entry(%L, null, 3) $$, :'shelf_id'),
  'P0002', 'entry_missing', 'a null entry is refused');
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 3) $$, gen_random_uuid(), :'e3'),
  'P0002', 'collection_missing', 'a Collection that is not hers is refused');
select is_empty(
  format($$ select 1 from public.collection_entries where collection_id = %L and entry_id = %L $$, :'shelf_id', :'e3'),
  'the refusals leave the Collection unchanged');

select is(
  (select position from public.restore_collection_entry(:'shelf_id', :'e3', 3)),
  3, 'she can restore the last Book at the end of the Collection again');
select is(
  (select array_agg(entry_id order by position) from public.collection_entries where collection_id = :'shelf_id'),
  array[:'e1'::uuid, :'e2'::uuid, :'e3'::uuid],
  'with the original order');

-- ------------------------------------------------------------ other member

select tests.act_as(:'max_id');
select id as max_shelf_id from public.create_collection('Max shelf') \gset
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 1) $$, :'shelf_id', :'e3'),
  'P0002', 'collection_missing', 'another member cannot restore onto her Collection');
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 1) $$, :'max_shelf_id', :'e3'),
  'P0002', 'entry_missing', 'nor put her Library entry on his own Collection');
select is_empty(
  format($$ select 1 from public.collection_entries where collection_id = %L $$, :'max_shelf_id'),
  'and nothing lands on his Collection');

-- ------------------------------------------------------------- signed out

select tests.act_as(null);
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 1) $$, :'shelf_id', :'e1'),
  '42501', 'not_signed_in', 'a caller with no member is refused');
reset role;
set local role anon;
select throws_ok(format($$ select public.restore_collection_entry(%L, %L, 1) $$, :'shelf_id', :'e1'),
  '42501', null, 'anon cannot call it at all');
reset role;

select * from finish();
rollback;
