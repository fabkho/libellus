CREATE OR REPLACE FUNCTION private.push_goal_reminder_tick(p_at timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member record;
  v_count integer := 0;
  v_goal integer;
begin
  if not private.push_kind_enabled('reading_goal') then return 0; end if;
  for v_member in
    select p.member_id, p.goal_reminder_time, p.quiet_start, p.quiet_end,
           (p_at at time zone p.timezone) as local_ts
      from public.notification_prefs p
      join public.reading_goals g on g.member_id = p.member_id and g.daily_pages is not null
      join pg_timezone_names tz on tz.name = p.timezone
     where p.reading_goal is true
       and p.timezone is not null
       and exists (select 1 from public.push_subscriptions s where s.member_id = p.member_id and s.general)
  loop
    continue when v_member.local_ts::time < v_member.goal_reminder_time;
    continue when private.push_quiet_at(v_member.local_ts::time, v_member.quiet_start, v_member.quiet_end);
    continue when exists (
      select 1 from private.push_events e
       where e.member_id = v_member.member_id and e.kind = 'reading_goal'
         and e.dedupe_key = v_member.local_ts::date::text
    );
    select g.daily_pages into v_goal from public.reading_goals g where g.member_id = v_member.member_id;
    if v_goal is null or private.reading_pages_on(v_member.member_id, v_member.local_ts::date) >= v_goal then
      continue;
    end if;
    begin
      if private.push_enqueue(
        v_member.member_id, 'reading_goal', null, null, v_member.local_ts::date, v_member.local_ts::date::text, p_at
      ) then
        v_count := v_count + 1;
      end if;
    exception when others then
      raise warning 'push goal tick: % skipped: %', v_member.member_id, sqlerrm;
    end;
  end loop;
  return v_count;
end
$function$
;
comment on function private.push_goal_reminder_tick(p_at timestamp with time zone) is 'Enqueues one reading_goal event per member and local date when the member has a daily goal, a timezone, a subscription, the reading_goal switch on, the local clock is at or past the reminder time outside quiet hours, and today''s logged pages are below the goal. pg_cron runs it every minute; p_at is for tests.';
