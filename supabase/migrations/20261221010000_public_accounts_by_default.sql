-- Public accounts by default, private optional (owner decision, 2026-12-20).
--
-- Every account in BetterReads is public by default: an existing account's settings row is
-- backfilled public, a new member's row gets `private = false` from the table default, and a
-- member with no row yet counts as public through `private.social_of`. Any account can still
-- switch itself private with `set_private(true)`; `set_private(false)` still accepts the
-- waiting, undeclined follow requests (and drops declined ones), and this migration settles them
-- the same way for accounts that were effectively private before it: a settings row with
-- `private = true`, or no row at all (before this migration `private.social_of` answered private
-- for a member with no row). Accounts that were already public keep their `follows` rows untouched,
-- including any stale declined row: deleting one would fire `likes_on_follow_end` and could remove
-- likes on an already-public account's reads. The seven section switches, the follow link, grants
-- and security are unchanged. `private.reachable` also requires the owner to exist in auth.users,
-- so an unknown uuid still answers `not_found` now that a missing row is public.
--
-- Live data: the owner explicitly approved this one-time UPDATE of the small `social_settings`
-- table (every existing row goes public), the one-time settlement of `follows` for accounts that
-- were private or had no row, the column default and the replaced function. `lock_timeout` keeps a
-- busy table from queueing readers behind the migration.

set local lock_timeout = '5s';

-- Capture the pre-state before the settings backfill: only these accounts transition to public.
create temporary table public_accounts_transitioning (
  member_id uuid primary key
);

insert into public_accounts_transitioning (member_id)
select s.member_id
  from public.social_settings s
 where s.private
union
select u.id
  from auth.users u
 where not exists (select 1 from public.social_settings s where s.member_id = u.id);

alter table public.social_settings alter column private set default false;

update public.social_settings
   set private = false
 where private;

-- Mirrors set_private(false) for the transitioning accounts only: every waiting, undeclined follow
-- request is accepted and every declined one is deleted (on a public account a lone "requested"
-- would tell the asker he was declined). Accepted follows, blocks, follow links and section flags
-- are untouched, and already-public accounts keep their follows and likes.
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

comment on table public.social_settings is
  'Social v1: whether a member''s account is private, which sections of her reading others may see, '
  'and her follow link. No row = public, every section on, no link yet (private.social_of). '
  'Read by its member; written only through the functions in 20261017010000_social_settings.sql.';

comment on column public.social_settings.private is
  'True: her account is private and she approves each follower. False (the default): anyone who '
  'reaches her profile may follow at once; set_private(false) accepts waiting requests.';

-- Her settings, or the defaults (public, every section on, no link) when she has no row.
create or replace function private.social_of(p_member uuid)
returns public.social_settings
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_row public.social_settings;
begin
  select * into v_row from public.social_settings where member_id = p_member;
  if not found then
    v_row := row(p_member, false, true, true, true, true, true, true, true, null, now())::public.social_settings;
  end if;
  return v_row;
end;
$$;

comment on function private.social_of(uuid) is
  'Her settings, or the defaults (public, every section on, no link) when she has no row.';

revoke all on function private.social_of(uuid) from public, anon, authenticated;

-- Reachable: an existing auth user, not the caller, neither blocked the other, and one of: her
-- account is public; the caller follows her or asked to (declined included); she follows the
-- caller or asked to; the caller opened her link. The auth.users check keeps an unknown uuid
-- unreachable now that a member without a settings row counts as public.
create or replace function private.reachable(p_caller uuid, p_owner uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, public, private
as $$
  select p_caller is not null and p_owner is not null and p_caller <> p_owner
     and exists (select 1 from auth.users where id = p_owner)
     and not private.blocked_either(p_caller, p_owner)
     and (
       not (private.social_of(p_owner)).private
       or exists (select 1 from public.follows
                   where (follower_id = p_caller and followee_id = p_owner)
                      or (follower_id = p_owner and followee_id = p_caller))
       or exists (select 1 from public.follow_link_views where visitor_id = p_caller and member_id = p_owner)
     )
$$;

revoke all on function private.reachable(uuid, uuid) from public, anon, authenticated;
