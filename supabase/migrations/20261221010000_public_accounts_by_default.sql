-- Social: accounts are public by default (owner decision, December 2026).
-- Fresh accounts and members with no settings row are public; existing rows are backfilled
-- public. Only the default and existing rows change: section switches and follow links stay,
-- and a private (or no-row) followee's waiting requests become accepted while declined ones
-- are deleted, exactly as `public.set_private(false)` does. Unknown UUIDs remain unreachable.

set local lock_timeout = '5s';
-- Flip the default first: this takes the table's ACCESS EXCLUSIVE lock until commit, so a
-- concurrent follow() or set_private() cannot slip a pending request past the settlement scan.
alter table public.social_settings alter column private set default false;

-- Settle requests to accounts that were private or had no settings row before the backfill.
update public.follows f
   set accepted_at = now()
 where f.accepted_at is null
   and f.declined_at is null
   and coalesce((select s.private
                   from public.social_settings s
                  where s.member_id = f.followee_id), true);

delete from public.follows f
 where f.accepted_at is null
   and f.declined_at is not null
   and coalesce((select s.private
                   from public.social_settings s
                  where s.member_id = f.followee_id), true);

update public.social_settings set private = false where private;

comment on table public.social_settings is
  'Social v1: whether a member''s account is private, which sections of her reading others may see, '
  'and her follow link. No row = public, every section on, no link yet (private.social_of). '
  'Read by its member; written only through the functions in 20261017010000_social_settings.sql.';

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

-- Reachable: the owner exists, is not the caller, neither blocked the other, and one of: her
-- account is public; the caller follows her or asked to (declined included); she follows the
-- caller or asked to; the caller opened her link.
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
