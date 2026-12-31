-- Friends social, D2: the member follow graph (docs/plans/friends-social-progress-follows.md §4.4):
--   supabase test db
--
-- member_follows pages a visible member's accepted Following or Followers, newest accepted first,
-- keyset (at, id), limit 1..50 default 30; pending and declined never appear; pairs blocked with
-- the caller are excluded both ways, in the list and in member_profile's follows counts; the
-- caller's own row appears with all relation booleans false; a private account's graph is for
-- accepted followers only; a private account appearing as a row is a member_card (name, photo only
-- when the caller may see her photo); show_follows off or not visible answers null (an empty list
-- is []). Assertions ask about rows this test made, never counts of a table.

begin;
select plan(70);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-SOCIAL-GRAPH', 'social follow graph test', 200);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-SOCIAL-GRAPH', 'name', p_name)), now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.act_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;

create or replace function tests.row_by_id(p_list jsonb, p_id uuid)
returns jsonb language sql as $$
  select e from jsonb_array_elements(coalesce(p_list, '[]')) e where e ->> 'id' = p_id::text limit 1
$$;
create or replace function tests.key_names(p_obj jsonb)
returns text[] language sql as $$
  select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(p_obj) k
$$;
create or replace function tests.flags_of(p_row jsonb)
returns text language sql as $$
  select format('%s/%s/%s', p_row ->> 'following', p_row ->> 'requested', p_row ->> 'followsYou')
$$;

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

create temporary table ids (name text primary key, id uuid not null) on commit drop;
grant all on ids to authenticated, anon;

insert into ids values
  ('ada',   tests.member('ada@graph.pgtap.test', 'Ada')),
  ('ben',   tests.member('ben@graph.pgtap.test', 'Ben')),
  ('cy',    tests.member('cy@graph.pgtap.test', 'Cy')),
  ('priv',  tests.member('priv@graph.pgtap.test', 'Priv')),
  ('cal',   tests.member('cal@graph.pgtap.test', 'Cal')),
  ('dan',   tests.member('dan@graph.pgtap.test', 'Dan')),
  ('eve',   tests.member('eve@graph.pgtap.test', 'Eve')),
  ('delia', tests.member('delia@graph.pgtap.test', 'Delia')),
  ('gil',   tests.member('gil@graph.pgtap.test', 'Gil')),
  ('pete',  tests.member('pete@graph.pgtap.test', 'Pete')),
  ('pend',  tests.member('pend@graph.pgtap.test', 'Pend')),
  ('decl',  tests.member('decl@graph.pgtap.test', 'Decl')),
  ('zack',  tests.member('zack@graph.pgtap.test', 'Zack')),
  ('empty', tests.member('empty@graph.pgtap.test', 'Empty')),
  ('tie',   tests.member('tie@graph.pgtap.test', 'Tie')),
  ('t1',    tests.member('t1@graph.pgtap.test', 'T1')),
  ('t2',    tests.member('t2@graph.pgtap.test', 'T2')),
  ('t3',    tests.member('t3@graph.pgtap.test', 'T3')),
  ('t4',    tests.member('t4@graph.pgtap.test', 'T4')),
  ('t5',    tests.member('t5@graph.pgtap.test', 'T5'));
insert into ids select 'f' || i, tests.member(format('f%s@graph.pgtap.test', i), 'F' || i) from generate_series(1, 55) i;

-- Private accounts.
select tests.act_as((select id from ids where name = 'priv'));
select public.set_private(true);
select tests.act_as((select id from ids where name = 'cal'));
select public.set_private(true);

-- Avatars: Dan public (photo visible to Ben), Cal private (photo hidden from Ben).
reset role;
update public.accounts set avatar_path = 'avatars/dan-128.webp' where id = (select id from ids where name = 'dan');
update public.accounts set avatar_path = 'avatars/cal-128.webp' where id = (select id from ids where name = 'cal');

-- 55 generated followers of Ada, oldest first.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at)
select (select id from ids where name = 'f' || i), (select id from ids where name = 'ada'),
       timestamptz '2025-01-01 10:00+00' + i * interval '1 minute',
       timestamptz '2025-01-01 10:00+00' + i * interval '1 minute'
  from generate_series(1, 55) i;

-- Ada's named accepted followers, with relations.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at) values
  ((select id from ids where name = 'ben'),   (select id from ids where name = 'ada'), timestamptz '2026-03-01 10:00+00', timestamptz '2026-03-01 10:00+00'),
  ((select id from ids where name = 'dan'),   (select id from ids where name = 'ada'), timestamptz '2026-03-02 10:00+00', timestamptz '2026-03-02 10:00+00'),
  ((select id from ids where name = 'cal'),   (select id from ids where name = 'ada'), timestamptz '2026-03-03 10:00+00', timestamptz '2026-03-03 10:00+00'),
  ((select id from ids where name = 'gil'),   (select id from ids where name = 'ada'), timestamptz '2026-03-04 10:00+00', timestamptz '2026-03-04 10:00+00'),
  ((select id from ids where name = 'eve'),   (select id from ids where name = 'ada'), timestamptz '2026-03-05 10:00+00', timestamptz '2026-03-05 10:00+00'),
  ((select id from ids where name = 'pend'),  (select id from ids where name = 'ada'), timestamptz '2026-03-06 10:00+00', null),
  ((select id from ids where name = 'decl'),  (select id from ids where name = 'ada'), timestamptz '2026-03-07 10:00+00', null);

-- Ada's accepted follows.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at) values
  ((select id from ids where name = 'ada'), (select id from ids where name = 'ben'),   timestamptz '2026-04-05 10:00+00', timestamptz '2026-04-05 10:00+00'),
  ((select id from ids where name = 'ada'), (select id from ids where name = 'eve'),   timestamptz '2026-04-04 10:00+00', timestamptz '2026-04-04 10:00+00'),
  ((select id from ids where name = 'ada'), (select id from ids where name = 'dan'),   timestamptz '2026-04-03 10:00+00', timestamptz '2026-04-03 10:00+00'),
  ((select id from ids where name = 'ada'), (select id from ids where name = 'delia'), timestamptz '2026-04-02 10:00+00', timestamptz '2026-04-02 10:00+00'),
  ((select id from ids where name = 'ada'), (select id from ids where name = 'cal'),   timestamptz '2026-04-01 10:00+00', timestamptz '2026-04-01 10:00+00'),
  ((select id from ids where name = 'ada'), (select id from ids where name = 'gil'),   timestamptz '2026-03-31 10:00+00', timestamptz '2026-03-31 10:00+00'),
  ((select id from ids where name = 'ada'), (select id from ids where name = 'pete'),  timestamptz '2026-03-30 10:00+00', null);
update public.follows set declined_at = timestamptz '2026-03-08 10:00+00'
 where follower_id = (select id from ids where name = 'decl') and followee_id = (select id from ids where name = 'ada');

-- Ben's relations to rows: follows Dan (accepted) and Dan follows him; asks Cal (pending);
-- Delia declined Ben (still shows as requested to Ben); Ben follows Ada.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at) values
  ((select id from ids where name = 'ben'), (select id from ids where name = 'dan'),   timestamptz '2026-04-10 10:00+00', timestamptz '2026-04-10 10:00+00'),
  ((select id from ids where name = 'dan'), (select id from ids where name = 'ben'),   timestamptz '2026-04-11 10:00+00', timestamptz '2026-04-11 10:00+00'),
  ((select id from ids where name = 'ben'), (select id from ids where name = 'eve'),   timestamptz '2026-04-12 10:00+00', null),
  ((select id from ids where name = 'ben'), (select id from ids where name = 'delia'), timestamptz '2026-04-13 10:00+00', null);
update public.follows set declined_at = timestamptz '2026-04-14 10:00+00'
 where follower_id = (select id from ids where name = 'ben') and followee_id = (select id from ids where name = 'delia');

-- Ben blocks Gil: Gil disappears from Ada's graph for Ben (list and counts); Ada still follows Gil.
insert into public.blocks (blocker_id, blocked_id)
values ((select id from ids where name = 'ben'), (select id from ids where name = 'gil'));
-- Ada blocks Zack: Zack cannot see Ada's graph or profile.
insert into public.blocks (blocker_id, blocked_id)
values ((select id from ids where name = 'ada'), (select id from ids where name = 'zack'));

-- Priv (private): Ben and Cal follow Priv accepted; Priv follows Ben accepted.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at) values
  ((select id from ids where name = 'ben'),  (select id from ids where name = 'priv'), timestamptz '2026-05-01 10:00+00', timestamptz '2026-05-01 10:00+00'),
  ((select id from ids where name = 'cal'),  (select id from ids where name = 'priv'), timestamptz '2026-05-02 10:00+00', timestamptz '2026-05-02 10:00+00'),
  ((select id from ids where name = 'priv'), (select id from ids where name = 'ben'),  timestamptz '2026-05-03 10:00+00', timestamptz '2026-05-03 10:00+00');

-- Tie fixtures: Tie's Followers and Following each have five accepted rows at one instant.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at)
select (select id from ids where name = 't' || i), (select id from ids where name = 'tie'),
       timestamptz '2026-06-01 10:00+00', timestamptz '2026-06-01 10:00+00'
  from generate_series(1, 5) i;
insert into public.follows (follower_id, followee_id, requested_at, accepted_at)
select (select id from ids where name = 'tie'), (select id from ids where name = 't' || i),
       timestamptz '2026-06-01 11:00+00', timestamptz '2026-06-01 11:00+00'
  from generate_series(1, 5) i;

-- --------------------------------------------------------------- contract & grants

select has_index('public', 'follows', 'follows_follower_accepted', 'the following-side partial index exists');
select ok(has_function_privilege('authenticated', 'public.member_follows(uuid, text, timestamptz, uuid, integer)', 'execute'),
  'authenticated can execute member_follows');
select ok(not has_function_privilege('anon', 'public.member_follows(uuid, text, timestamptz, uuid, integer)', 'execute'),
  'anon cannot execute member_follows');
select ok(not has_function_privilege('authenticated', 'private.member_follow_counts(uuid, uuid)', 'execute'),
  'the internal helper stays revoked from authenticated');

-- --------------------------------------------------------------- Ben reads Ada's graph

select tests.act_as((select id from ids where name = 'ben'));

select is(public.member_follows((select id from ids where name = 'ada'), 'following') -> 0 ->> 'name', 'Ben',
  'Following is ordered newest accepted first');
select is(public.member_follows((select id from ids where name = 'ada'), 'following') -> 0 ->> 'id',
  (select id::text from ids where name = 'ben'), 'and the first row is Ada following Ben');
select is(tests.flags_of(public.member_follows((select id from ids where name = 'ada'), 'following') -> 0),
  'false/false/false', 'the caller''s own row has all relation booleans false');
select is(tests.flags_of(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'dan'))),
  'true/false/true', 'a row Ben follows and who follows Ben carries following and followsYou');
select is(tests.flags_of(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'eve'))),
  'false/true/false', 'a pending request marks requested');
select is(tests.flags_of(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'cal'))),
  'false/false/false', 'and a private row with no relation to Ben has none');
select is(tests.flags_of(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'delia'))),
  'false/true/false', 'a declined request still reads as requested to the asker');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'gil')), null::jsonb, 'a row blocked with Ben is excluded from Following');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'pete')), null::jsonb, 'a pending follow is not in Following');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'following'),
    (select id from ids where name = 'zack')), null::jsonb, 'a blocked member is not in Following');

select is(public.member_follows((select id from ids where name = 'ada'), 'followers') -> 0 ->> 'name', 'Eve',
  'Followers is ordered newest accepted first');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'pend')), null::jsonb, 'a pending follower is not in Followers');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'decl')), null::jsonb, 'a declined follower is not in Followers');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'gil')), null::jsonb, 'a row blocked with Ben is excluded from Followers');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'ben')) ->> 'name', 'Ben', 'the caller''s own follower row is present');
select is(tests.flags_of(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'ben'))),
  'false/false/false', 'and its relation booleans are all false');

select is(tests.key_names(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'dan'))),
  array['at','following','followsYou','id','name','photo','requested'], 'a row has the seven contract keys');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'dan')) ->> 'photo', 'avatars/dan-128.webp',
  'a public row shows her photo to a reachable caller');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'cal')) ->> 'photo', null,
  'a private row hides her photo from a caller who cannot see it');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'cal')) ->> 'name', 'Cal', 'but still shows her name');
select is((tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'dan')) ->> 'at')::timestamptz, timestamptz '2026-03-02 10:00+00',
  'at is the accepted_at timestamp');
select is(tests.row_by_id(public.member_follows((select id from ids where name = 'ada'), 'followers'),
    (select id from ids where name = 'cal')) ? 'email', false, 'no address is returned');

-- --------------------------------------------------------------- limits and paging

select is(jsonb_array_length(public.member_follows((select id from ids where name = 'ada'), 'followers')), 30,
  'the default page is 30 rows');
select is(jsonb_array_length(public.member_follows((select id from ids where name = 'ada'), 'followers', null, null, 500)), 50,
  'a limit above 50 is 50');
select is(jsonb_array_length(public.member_follows((select id from ids where name = 'ada'), 'followers', null, null, 0)), 1,
  'a limit below 1 is 1');
select is(jsonb_array_length(public.member_follows((select id from ids where name = 'ada'), 'followers', null, null, null)), 30,
  'a null limit is 30');

-- Page Followers 25 at a time: 59 visible rows (55 generated + Ben, Dan, Cal, Eve).
create temporary table pages (list text, page int, body jsonb);
grant all on pages to authenticated;
insert into pages values ('followers', 1, public.member_follows((select id from ids where name = 'ada'), 'followers', null, null, 25));
insert into pages values ('followers', 2, public.member_follows((select id from ids where name = 'ada'), 'followers',
  ((select body -> 24 ->> 'at' from pages where page = 1)::timestamptz),
  (select (body -> 24 ->> 'id')::uuid from pages where page = 1), 25));
insert into pages values ('followers', 3, public.member_follows((select id from ids where name = 'ada'), 'followers',
  ((select body -> 24 ->> 'at' from pages where page = 2)::timestamptz),
  (select (body -> 24 ->> 'id')::uuid from pages where page = 2), 25));

select is((select jsonb_array_length(body) from pages where page = 1), 25, 'the first Followers page has 25 rows');
select is((select jsonb_array_length(body) from pages where page = 2), 25, 'the second page has 25 rows');
select is((select jsonb_array_length(body) from pages where page = 3), 9, 'the third page has the 9 left');
select is((select count(distinct e ->> 'id')::int from pages, jsonb_array_elements(body) e), 59,
  'the three pages hold all 59 visible followers once');
select is((select body -> 0 ->> 'name' from pages where page = 2), 'F34',
  'the second page continues right after the first');
select ok((select (body -> 0 ->> 'at')::timestamptz <= (select (body -> 24 ->> 'at')::timestamptz from pages where page = 1)
           from pages where page = 2), 'the second page starts at or after where the first ended');

-- Page Following 2 at a time: 5 visible rows (Ben, Eve, Dan, Delia, Cal).
insert into pages values ('following', 1, public.member_follows((select id from ids where name = 'ada'), 'following', null, null, 2));
insert into pages values ('following', 2, public.member_follows((select id from ids where name = 'ada'), 'following',
  ((select body -> 1 ->> 'at' from pages where page = 1 and list = 'following')::timestamptz),
  (select (body -> 1 ->> 'id')::uuid from pages where page = 1 and list = 'following'), 2));
insert into pages values ('following', 3, public.member_follows((select id from ids where name = 'ada'), 'following',
  ((select body -> 1 ->> 'at' from pages where page = 2 and list = 'following')::timestamptz),
  (select (body -> 1 ->> 'id')::uuid from pages where page = 2 and list = 'following'), 2));
select is((select jsonb_array_length(body) from pages where list = 'following' and page = 3), 1,
  'the third Following page has the last row');
select is((select count(distinct e ->> 'id')::int from pages, jsonb_array_elements(body) e where list = 'following'), 5,
  'the three Following pages hold all five visible follows once');

-- Tie cut: Tie's Followers and Following each have five accepted rows at one instant.
create temporary table tie_pages (list text, page int, body jsonb);
grant all on tie_pages to authenticated;
insert into tie_pages values ('followers', 1, public.member_follows((select id from ids where name = 'tie'), 'followers', null, null, 2));
insert into tie_pages values ('followers', 2, public.member_follows((select id from ids where name = 'tie'), 'followers',
  ((select body -> 1 ->> 'at' from tie_pages where list = 'followers' and page = 1)::timestamptz),
  (select (body -> 1 ->> 'id')::uuid from tie_pages where list = 'followers' and page = 1), 2));
insert into tie_pages values ('followers', 3, public.member_follows((select id from ids where name = 'tie'), 'followers',
  ((select body -> 1 ->> 'at' from tie_pages where list = 'followers' and page = 2)::timestamptz),
  (select (body -> 1 ->> 'id')::uuid from tie_pages where list = 'followers' and page = 2), 2));
insert into tie_pages values ('following', 1, public.member_follows((select id from ids where name = 'tie'), 'following', null, null, 2));
insert into tie_pages values ('following', 2, public.member_follows((select id from ids where name = 'tie'), 'following',
  ((select body -> 1 ->> 'at' from tie_pages where list = 'following' and page = 1)::timestamptz),
  (select (body -> 1 ->> 'id')::uuid from tie_pages where list = 'following' and page = 1), 2));
insert into tie_pages values ('following', 3, public.member_follows((select id from ids where name = 'tie'), 'following',
  ((select body -> 1 ->> 'at' from tie_pages where list = 'following' and page = 2)::timestamptz),
  (select (body -> 1 ->> 'id')::uuid from tie_pages where list = 'following' and page = 2), 2));

select is(
  (select array_agg(jsonb_array_length(body) order by page) from tie_pages where list = 'followers'),
  array[2,2,1], 'Followers tie pages split 2/2/1 at one accepted_at');
select ok(
  (select (body -> 1 ->> 'at') = (select body -> 0 ->> 'at' from tie_pages where list = 'followers' and page = 2)
      and (body -> 1 ->> 'id') > (select body -> 0 ->> 'id' from tie_pages where list = 'followers' and page = 2)
     from tie_pages where list = 'followers' and page = 1),
  'the Followers accepted_at tie spans the page boundary in descending id order');
select is(
  (select array_agg(e ->> 'id' order by p.page, x.ord)
     from tie_pages p, jsonb_array_elements(p.body) with ordinality as x(e, ord)
    where p.list = 'followers'),
  (select array_agg(id::text order by id desc) from ids where name in ('t1','t2','t3','t4','t5')),
  'Followers pages have no gaps or duplicates and tie rows descend by id');
select is(
  (select array_agg(jsonb_array_length(body) order by page) from tie_pages where list = 'following'),
  array[2,2,1], 'Following tie pages split 2/2/1 at one accepted_at');
select ok(
  (select (body -> 1 ->> 'at') = (select body -> 0 ->> 'at' from tie_pages where list = 'following' and page = 2)
      and (body -> 1 ->> 'id') > (select body -> 0 ->> 'id' from tie_pages where list = 'following' and page = 2)
     from tie_pages where list = 'following' and page = 1),
  'the Following accepted_at tie spans the page boundary in descending id order');
select is(
  (select array_agg(e ->> 'id' order by p.page, x.ord)
     from tie_pages p, jsonb_array_elements(p.body) with ordinality as x(e, ord)
    where p.list = 'following'),
  (select array_agg(id::text order by id desc) from ids where name in ('t1','t2','t3','t4','t5')),
  'Following pages have no gaps or duplicates and tie rows descend by id');

-- --------------------------------------------------------------- counts agree with lists

select is(public.member_profile((select id from ids where name = 'ada')) -> 'follows' -> 'followers', '59'::jsonb,
  'profile followers count matches the 59 paged rows');
select is(public.member_profile((select id from ids where name = 'ada')) -> 'follows' -> 'following', '5'::jsonb,
  'profile following count matches the 5 paged rows');

-- --------------------------------------------------------------- empty versus null

select is(public.member_follows((select id from ids where name = 'empty'), 'followers'), '[]'::jsonb,
  'a visible empty list is an empty array');
select is(public.member_follows((select id from ids where name = 'empty'), 'following'), '[]'::jsonb,
  'on both sides');
select is(public.member_profile((select id from ids where name = 'empty')) -> 'follows',
  '{"following": 0, "followers": 0}'::jsonb, 'and the profile counts are zero');
select is(public.member_follows(gen_random_uuid(), 'followers'), null::jsonb, 'an unknown member is null, not []');
select is(public.member_follows((select id from ids where name = 'ada'), 'followers', null, null, 1) -> 0 ->> 'name', 'Eve',
  'a limit of one returns only the newest follower');

-- --------------------------------------------------------------- private account

select is(public.member_follows((select id from ids where name = 'priv'), 'followers') -> 0 ->> 'name', 'Cal',
  'an accepted follower sees a private account''s Followers (newest first)');
select is(jsonb_array_length(public.member_follows((select id from ids where name = 'priv'), 'followers')), 2,
  'with both accepted followers');
select is(tests.flags_of(public.member_follows((select id from ids where name = 'priv'), 'following') -> 0),
  'false/false/false', 'and her Following self row is marked You');
select is(public.member_profile((select id from ids where name = 'priv')) -> 'follows',
  '{"following": 1, "followers": 2}'::jsonb, 'a private account''s counts are for her accepted followers');
select is(public.member_profile((select id from ids where name = 'priv')) -> 'sections' -> 'follows', 'true'::jsonb,
  'sections.follows says on for her accepted follower');

select tests.act_as((select id from ids where name = 'cy'));
select is(public.member_follows((select id from ids where name = 'priv'), 'followers'), null::jsonb,
  'a stranger gets null for a private account''s graph');
select is(public.member_profile((select id from ids where name = 'priv')), null::jsonb,
  'and no profile at all');
select is(public.member_follows((select id from ids where name = 'ada'), 'followers') -> 0 ->> 'name', 'Eve',
  'but sees a public account''s graph');

-- ------------------------------------------- blocked, self, invalid list, show_follows off

select tests.act_as((select id from ids where name = 'zack'));
select is(public.member_follows((select id from ids where name = 'ada'), 'followers'), null::jsonb,
  'a member blocked by the target cannot read her graph');

select tests.act_as((select id from ids where name = 'ada'));
select is(public.member_follows((select id from ids where name = 'ada'), 'followers'), null::jsonb,
  'the target''s own graph request is null (reachable excludes self)');

select tests.act_as((select id from ids where name = 'ben'));
select throws_ok($$ select public.member_follows((select id from ids where name = 'ada'), 'requests') $$,
  '22023', 'people_list_invalid', 'an unknown list is refused');
select throws_ok($$ select public.member_follows((select id from ids where name = 'ada'), null) $$,
  '22023', 'people_list_invalid', 'a null list is refused');

select tests.act_as((select id from ids where name = 'ada'));
select public.set_social_sections('{"follows": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(public.member_follows((select id from ids where name = 'ada'), 'followers'), null::jsonb,
  'show_follows off answers null');
select is(public.member_profile((select id from ids where name = 'ada')) -> 'follows',
  '{"following": null, "followers": null}'::jsonb, 'and the profile counts are null');
select is(public.member_profile((select id from ids where name = 'ada')) -> 'sections' -> 'follows', 'false'::jsonb,
  'sections.follows says off');

select tests.act_as((select id from ids where name = 'priv'));
select public.set_social_sections('{"follows": false}');
select tests.act_as((select id from ids where name = 'ben'));
select is(public.member_follows((select id from ids where name = 'priv'), 'followers'), null::jsonb,
  'a private account with show_follows off answers null to her follower too');
select is(public.member_profile((select id from ids where name = 'priv')) -> 'follows',
  '{"following": null, "followers": null}'::jsonb, 'and her profile counts are null too');

-- --------------------------------------------------------------- signed out

select tests.act_anon();
select throws_ok($$ select public.member_follows(gen_random_uuid(), 'followers') $$, '42501', null,
  'anon cannot execute member_follows');

reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.member_follows(gen_random_uuid(), 'followers') $$, '42501', 'not_signed_in',
  'an authenticated caller without a subject is refused');

select * from finish();
rollback;
