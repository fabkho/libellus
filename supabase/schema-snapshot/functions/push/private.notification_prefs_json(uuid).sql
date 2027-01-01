CREATE OR REPLACE FUNCTION private.notification_prefs_json(p_member uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select jsonb_build_object(
    'configured', p.member_id is not null,
    'follow_requests', coalesce(p.follow_requests, true),
    'follow_accepted', coalesce(p.follow_accepted, true),
    'likes', coalesce(p.likes, true),
    'note_replies', coalesce(p.note_replies, true),
    'buddy_invites', coalesce(p.buddy_invites, true),
    'buddy_replies', coalesce(p.buddy_replies, true),
    'reading_goal', coalesce(p.reading_goal, true),
    'goal_reminder_time', to_char(coalesce(p.goal_reminder_time, time '19:00'), 'HH24:MI'),
    'quiet_start', to_char(coalesce(p.quiet_start, time '21:00'), 'HH24:MI'),
    'quiet_end', to_char(coalesce(p.quiet_end, time '08:00'), 'HH24:MI'),
    'timezone', p.timezone,
    'has_daily_goal', exists (
      select 1 from public.reading_goals g where g.member_id = p_member and g.daily_pages is not null
    ),
    'updated_at', p.updated_at
  )
  from (select p_member as member_id) x
  left join public.notification_prefs p on p.member_id = x.member_id
$function$
;
