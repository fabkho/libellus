CREATE OR REPLACE FUNCTION public.set_notification_prefs(p_follow_requests boolean DEFAULT NULL::boolean, p_follow_accepted boolean DEFAULT NULL::boolean, p_likes boolean DEFAULT NULL::boolean, p_note_replies boolean DEFAULT NULL::boolean, p_buddy_invites boolean DEFAULT NULL::boolean, p_buddy_replies boolean DEFAULT NULL::boolean, p_reading_goal boolean DEFAULT NULL::boolean, p_goal_reminder_time time without time zone DEFAULT NULL::time without time zone, p_quiet_start time without time zone DEFAULT NULL::time without time zone, p_quiet_end time without time zone DEFAULT NULL::time without time zone, p_timezone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_member uuid := auth.uid();
  v_row public.notification_prefs;
  v_tz text;
  v_follow_requests boolean;
  v_follow_accepted boolean;
  v_likes boolean;
  v_note_replies boolean;
  v_buddy_invites boolean;
  v_buddy_replies boolean;
  v_reading_goal boolean;
  v_reminder time;
  v_quiet_start time;
  v_quiet_end time;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_row from public.notification_prefs where member_id = v_member for update;

  v_follow_requests := coalesce(p_follow_requests, v_row.follow_requests, true);
  v_follow_accepted := coalesce(p_follow_accepted, v_row.follow_accepted, true);
  v_likes := coalesce(p_likes, v_row.likes, true);
  v_note_replies := coalesce(p_note_replies, v_row.note_replies, true);
  v_buddy_invites := coalesce(p_buddy_invites, v_row.buddy_invites, true);
  v_buddy_replies := coalesce(p_buddy_replies, v_row.buddy_replies, true);
  v_reading_goal := coalesce(p_reading_goal, v_row.reading_goal, true);
  v_reminder := coalesce(p_goal_reminder_time, v_row.goal_reminder_time, time '19:00');
  v_quiet_start := coalesce(p_quiet_start, v_row.quiet_start, time '21:00');
  v_quiet_end := coalesce(p_quiet_end, v_row.quiet_end, time '08:00');

  if p_timezone is not null then
    select tz.name into v_tz from pg_timezone_names tz where tz.name = btrim(p_timezone) limit 1;
    if v_tz is null then
      raise exception 'notification_timezone_invalid' using errcode = '22023';
    end if;
  else
    v_tz := v_row.timezone;
  end if;

  if private.push_quiet_at(v_reminder, v_quiet_start, v_quiet_end) then
    raise exception 'notification_quiet_overlap' using errcode = '22023';
  end if;

  insert into public.notification_prefs (
    member_id, follow_requests, follow_accepted, likes, note_replies, buddy_invites, buddy_replies, reading_goal,
    goal_reminder_time, quiet_start, quiet_end, timezone, updated_at
  ) values (
    v_member, v_follow_requests, v_follow_accepted, v_likes, v_note_replies, v_buddy_invites, v_buddy_replies,
    v_reading_goal, v_reminder, v_quiet_start, v_quiet_end, v_tz, now()
  )
  on conflict (member_id) do update set
    follow_requests = excluded.follow_requests,
    follow_accepted = excluded.follow_accepted,
    likes = excluded.likes,
    note_replies = excluded.note_replies,
    buddy_invites = excluded.buddy_invites,
    buddy_replies = excluded.buddy_replies,
    reading_goal = excluded.reading_goal,
    goal_reminder_time = excluded.goal_reminder_time,
    quiet_start = excluded.quiet_start,
    quiet_end = excluded.quiet_end,
    timezone = excluded.timezone,
    updated_at = now();

  return private.notification_prefs_json(v_member);
end
$function$
;
comment on function public.set_notification_prefs(p_follow_requests boolean, p_follow_accepted boolean, p_likes boolean, p_note_replies boolean, p_buddy_invites boolean, p_buddy_replies boolean, p_reading_goal boolean, p_goal_reminder_time time without time zone, p_quiet_start time without time zone, p_quiet_end time without time zone, p_timezone text) is 'Nullable patch of the caller''s notification preferences; the first call creates the row (the explicit general push opt-in) with sensible defaults (all categories on, 19:00 reminder, quiet 21:00-08:00). Validates the IANA timezone (notification_timezone_invalid) and refuses a reminder inside quiet hours (notification_quiet_overlap).';
