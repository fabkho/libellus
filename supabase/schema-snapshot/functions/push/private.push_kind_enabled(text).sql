CREATE OR REPLACE FUNCTION private.push_kind_enabled(p_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
  select coalesce((
    select s.enabled and case p_kind
      when 'follow_request' then s.follow_requests
      when 'follow_accepted' then s.follow_accepted
      when 'like' then s.likes
      when 'note_reply' then s.note_replies
      when 'buddy_invite' then s.buddy_invites
      when 'buddy_reply' then s.buddy_replies
      when 'reading_goal' then s.reading_goal
      else false
    end
    from private.push_settings s
    where s.id
  ), false)
$function$
;
