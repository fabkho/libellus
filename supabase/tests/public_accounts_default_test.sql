-- Public accounts by default (20261221010000): the upgrade of an old stack.
--   supabase test db
--
-- Seeds the state an already-used stack had before the migration (a private settings row with
-- some sections off and a link, a public row, a member with no row, accepted/waiting/declined
-- follows, a block and a link view), replays the migration inside this transaction, and checks
-- that every account is public while settings, links, blocks and accepted follows are preserved
-- and the waiting/declined follows are settled exactly as set_private(false) does.

begin;
select plan(24);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-PUBLIC-DEFAULT', 'public accounts default test', 20);

create or replace function tests.member(p_email text, p_name text default null)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, jsonb_strip_nulls(jsonb_build_object('invite_code', 'T-PUBLIC-DEFAULT', 'name', p_name)), now(), now(), now());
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

create temporary table ids (name text primary key, id uuid) on commit drop;
grant select on ids to authenticated, anon;

insert into ids values
  ('priv',  tests.member('priv@public-default.pgtap.test', 'Priv')),
  ('pub',   tests.member('pub@public-default.pgtap.test', 'Pub')),
  ('norow', tests.member('norow@public-default.pgtap.test', 'NoRow')),
  ('acc',   tests.member('acc@public-default.pgtap.test', 'Acc')),
  ('wait',  tests.member('wait@public-default.pgtap.test', 'Wait')),
  ('dec',   tests.member('dec@public-default.pgtap.test', 'Dec')),
  ('blk',   tests.member('blk@public-default.pgtap.test', 'Blk')),
  ('new',   tests.member('new@public-default.pgtap.test', 'New'));

-- Old-schema state: priv is private with two sections off and its link; pub is public with its
-- link; norow has no settings row at all.
insert into public.social_settings
  (member_id, private, show_reading, show_want, show_finished, show_ratings, show_reviews, show_abandoned, show_year, follow_token)
values
  ((select id from ids where name = 'priv'), true, true, true, true, true, false, true, false, 'AAAAAAAAAAAAAAAAAAAAAA'),
  ((select id from ids where name = 'pub'), false, true, true, true, true, true, true, true, 'BBBBBBBBBBBBBBBBBBBBBB');

-- Accepted and declined follows, a waiting request to priv and another waiting request to pub.
insert into public.follows (follower_id, followee_id, requested_at, accepted_at, declined_at)
values
  ((select id from ids where name = 'acc'),  (select id from ids where name = 'priv'), '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', null),
  ((select id from ids where name = 'wait'), (select id from ids where name = 'priv'), '2026-12-01T00:00:00Z', null, null),
  ((select id from ids where name = 'dec'),  (select id from ids where name = 'priv'), '2026-12-01T00:00:00Z', null, '2026-12-02T00:00:00Z'),
  ((select id from ids where name = 'wait'), (select id from ids where name = 'pub'),  '2026-12-01T00:00:00Z', null, null),
  ((select id from ids where name = 'dec'),  (select id from ids where name = 'pub'),  '2026-12-01T00:00:00Z', null, '2026-12-02T00:00:00Z'),
  ((select id from ids where name = 'wait'), (select id from ids where name = 'norow'), '2026-12-01T00:00:00Z', null, null),
  ((select id from ids where name = 'dec'),  (select id from ids where name = 'norow'), '2026-12-01T00:00:00Z', null, '2026-12-02T00:00:00Z');

insert into public.blocks (blocker_id, blocked_id)
values ((select id from ids where name = 'priv'), (select id from ids where name = 'blk'));

insert into public.follow_link_views (visitor_id, member_id, viewed_at)
values ((select id from ids where name = 'new'), (select id from ids where name = 'priv'), '2026-12-01T00:00:00Z');

-- A like by dec on an already-public account's read: only a settlement that spares already-public
-- accounts keeps it (deleting dec's stale declined follow to pub would fire likes_on_follow_end).
with b as (
  insert into public.books (title, authors, source, owner_id)
  values ('Pub read', array['A'], 'manual', (select id from ids where name = 'pub'))
  returning id
), e as (
  insert into public.library_entries (member_id, book_id, status)
  select (select id from ids where name = 'pub'), b.id, 'finished' from b
  returning id
), s as (
  insert into public.reading_sessions (entry_id, outcome, ended_on)
  select e.id, 'finished', current_date from e
  returning id
)
insert into public.likes (member_id, session_id)
select (select id from ids where name = 'dec'), s.id from s;

-- The migration's data settlement (same statements as 20261221010000; supabase test db sees only
-- supabase/tests, so the actual file is replayed by web/tests/public-accounts-upgrade.test.ts):
create temporary table public_accounts_transitioning (member_id uuid primary key);
insert into public_accounts_transitioning (member_id)
select s.member_id from public.social_settings s where s.private
union
select u.id from auth.users u
 where not exists (select 1 from public.social_settings s where s.member_id = u.id);
update public.social_settings
   set private = false
 where private;
update public.follows f
   set accepted_at = now()
 where f.accepted_at is null
   and f.declined_at is null
   and f.followee_id in (select member_id from public_accounts_transitioning);
delete from public.follows f
 where f.accepted_at is null
   and f.declined_at is not null
   and f.followee_id in (select member_id from public_accounts_transitioning);
drop table public_accounts_transitioning;

-- ---------------------------------------------------------------- every account public

select is(
  (select private from public.social_settings where member_id = (select id from ids where name = 'priv')),
  false, 'an existing private row is public after the migration');
select ok(
  (select private = false and show_reading and show_want and show_finished and show_ratings
          and not show_reviews and show_abandoned and not show_year
     from public.social_settings where member_id = (select id from ids where name = 'priv')),
  'its section flags are preserved');
select is(
  (select follow_token from public.social_settings where member_id = (select id from ids where name = 'priv')),
  'AAAAAAAAAAAAAAAAAAAAAA', 'its follow link is preserved');
select is(
  (select follow_token from public.social_settings where member_id = (select id from ids where name = 'pub')),
  'BBBBBBBBBBBBBBBBBBBBBB', 'a public row keeps its follow link');
select ok(
  (select not s.private and s.show_reading and s.show_want and s.show_finished and s.show_ratings
          and s.show_reviews and s.show_abandoned and s.show_year and s.follow_token is null
     from private.social_of((select id from ids where name = 'norow')) s),
  'a member with no row is still public with every section on and no link');
select is(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'social_settings' and column_name = 'private'),
  'false', 'the column default is false');

-- ---------------------------------------------------------------- follow settlement

select ok(
  (select accepted_at is not null and declined_at is null
     from public.follows
    where follower_id = (select id from ids where name = 'wait')
      and followee_id = (select id from ids where name = 'priv')),
  'a waiting request to the private account is accepted');
select ok(
  (select accepted_at is null and declined_at is null
     from public.follows
    where follower_id = (select id from ids where name = 'wait')
      and followee_id = (select id from ids where name = 'pub')),
  'a waiting request to an already-public account is left untouched');
select ok(
  not exists (select 1 from public.follows
               where follower_id = (select id from ids where name = 'dec')
                 and followee_id = (select id from ids where name = 'priv')),
  'a declined request is deleted');
select ok(
  (select accepted_at is not null and declined_at is null
     from public.follows
    where follower_id = (select id from ids where name = 'wait')
      and followee_id = (select id from ids where name = 'norow')),
  'a waiting request to a member with no settings row is accepted');
select ok(
  not exists (select 1 from public.follows
               where follower_id = (select id from ids where name = 'dec')
                 and followee_id = (select id from ids where name = 'norow')),
  'a declined request to a member with no settings row is deleted');
select ok(
  (select accepted_at = '2026-11-02T00:00:00Z'::timestamptz
     from public.follows
    where follower_id = (select id from ids where name = 'acc')
      and followee_id = (select id from ids where name = 'priv')),
  'an accepted follow and its timestamp are preserved');
select ok(
  (select accepted_at is null and declined_at is not null
     from public.follows
    where follower_id = (select id from ids where name = 'dec')
      and followee_id = (select id from ids where name = 'pub')),
  'a stale declined row of an already-public account is left untouched');
select ok(
  exists (select 1 from public.likes l
            join public.reading_sessions s on s.id = l.session_id
            join public.library_entries e on e.id = s.entry_id
           where l.member_id = (select id from ids where name = 'dec')
             and e.member_id = (select id from ids where name = 'pub')),
  'a like on an already-public account''s read survives the settlement');
select ok(exists (select 1 from public.blocks
                   where blocker_id = (select id from ids where name = 'priv')
                     and blocked_id = (select id from ids where name = 'blk')),
  'a block is preserved');
select ok(exists (select 1 from public.follow_link_views
                   where visitor_id = (select id from ids where name = 'new')
                     and member_id = (select id from ids where name = 'priv')),
  'a link view is preserved');

-- ---------------------------------------------------------------- visibility and following

select ok(private.reachable((select id from ids where name = 'new'), (select id from ids where name = 'norow')),
  'a signed-in member reaches a member with no settings row without a link');
select ok(private.reachable((select id from ids where name = 'new'), (select id from ids where name = 'priv')),
  'a signed-in member reaches the switched-public account without a link');
select ok(not private.reachable((select id from ids where name = 'blk'), (select id from ids where name = 'priv')),
  'a blocked member cannot reach her');

select tests.act_as((select id from ids where name = 'new'));
select is(public.follow_target('AAAAAAAAAAAAAAAAAAAAAA') -> 'private', 'false'::jsonb,
  'the preserved follow link opens a public card');
select is(public.follow((select id from ids where name = 'priv')) ->> 'state', 'following',
  'a signed-in member follows the now-public account without asking');
select is(public.member_profile((select id from ids where name = 'norow')) ->> 'visible', 'true',
  'the member with no settings row has a visible profile');
select is(public.follow((select id from ids where name = 'norow')) ->> 'state', 'following',
  'and can be followed at once');
reset role;
insert into public.social_settings (member_id, follow_token)
values ((select id from ids where name = 'dec'), 'CCCCCCCCCCCCCCCCCCCCCC');
select is(
  (select private from public.social_settings where member_id = (select id from ids where name = 'dec')),
  false, 'a new settings row defaults to public');

select * from finish();
rollback;
