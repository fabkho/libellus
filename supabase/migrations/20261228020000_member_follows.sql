-- Friends social D2: public.member_follows (plan §4.4) and the following-side partial index.
-- Additive only: one index and one read-only security-definer RPC; no table grants or RLS change.
-- Accepted follows only, rows blocked with the caller excluded both ways, same predicate as the
-- member_profile follows counts. Returns null unless the target is visible and show_follows is on.

set local lock_timeout = '5s';

create index if not exists follows_follower_accepted
  on public.follows (follower_id, accepted_at desc, followee_id desc)
  where accepted_at is not null;

create or replace function public.member_follows(
  p_member    uuid,
  p_list      text,
  p_before    timestamptz default null,
  p_before_id uuid default null,
  p_limit     integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_s      public.social_settings;
  v_limit  integer;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_list is null or p_list not in ('following', 'followers') then
    raise exception 'people_list_invalid' using errcode = '22023';
  end if;

  if not private.visible(v_caller, p_member) then
    return null;
  end if;
  v_s := private.social_of(p_member);
  if not v_s.show_follows then
    return null;
  end if;
  v_limit := least(greatest(coalesce(p_limit, 30), 1), 50);

  return coalesce((
    select jsonb_agg(
             private.member_card(v_caller, t.id)
             || jsonb_build_object(
                  'at', t.at,
                  'following', case when t.id = v_caller then false else exists (
                    select 1 from public.follows f
                     where f.follower_id = v_caller and f.followee_id = t.id
                       and f.accepted_at is not null) end,
                  'requested', case when t.id = v_caller then false else exists (
                    select 1 from public.follows f
                     where f.follower_id = v_caller and f.followee_id = t.id
                       and f.accepted_at is null) end,
                  'followsYou', case when t.id = v_caller then false else exists (
                    select 1 from public.follows f
                     where f.follower_id = t.id and f.followee_id = v_caller
                       and f.accepted_at is not null) end)
             order by t.at desc, t.id desc)
      from (
        (select f.followee_id as id, f.accepted_at as at
           from public.follows f
          where p_list = 'following'
            and f.follower_id = p_member and f.accepted_at is not null
            and f.followee_id <> p_member
            and not private.blocked_either(v_caller, f.followee_id)
            and (p_before is null
                 or f.accepted_at < p_before
                 or (p_before_id is not null and f.accepted_at = p_before and f.followee_id < p_before_id))
          order by f.accepted_at desc, f.followee_id desc
          limit v_limit)
        union all
        (select f.follower_id as id, f.accepted_at as at
           from public.follows f
          where p_list = 'followers'
            and f.followee_id = p_member and f.accepted_at is not null
            and f.follower_id <> p_member
            and not private.blocked_either(v_caller, f.follower_id)
            and (p_before is null
                 or f.accepted_at < p_before
                 or (p_before_id is not null and f.accepted_at = p_before and f.follower_id < p_before_id))
          order by f.accepted_at desc, f.follower_id desc
          limit v_limit)
      ) t
  ), '[]'::jsonb);
end;
$$;

comment on function public.member_follows(uuid, text, timestamptz, uuid, integer) is
  'Friends social: one keyset page of a visible member''s accepted following or followers, excluding rows blocked with the caller; null unless visible and show_follows is on.';

revoke all on function public.member_follows(uuid, text, timestamptz, uuid, integer) from public, anon;
grant execute on function public.member_follows(uuid, text, timestamptz, uuid, integer) to authenticated;
