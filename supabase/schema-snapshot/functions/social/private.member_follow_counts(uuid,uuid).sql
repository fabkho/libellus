CREATE OR REPLACE FUNCTION private.member_follow_counts(p_caller uuid, p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  select jsonb_build_object(
    'following', (
      select count(*) from public.follows f
       where f.follower_id = p_owner and f.accepted_at is not null
         and f.followee_id <> p_owner
         and not private.blocked_either(p_caller, f.followee_id)),
    'followers', (
      select count(*) from public.follows f
       where f.followee_id = p_owner and f.accepted_at is not null
         and f.follower_id <> p_owner
         and not private.blocked_either(p_caller, f.follower_id))
  )
$function$
;
