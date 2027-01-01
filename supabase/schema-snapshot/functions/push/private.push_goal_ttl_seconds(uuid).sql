CREATE OR REPLACE FUNCTION private.push_goal_ttl_seconds(p_member uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tz text;
  v_quiet_start time;
  v_quiet_end time;
  v_local timestamp;
  v_target timestamp;
  v_seconds integer;
begin
  select n.timezone, n.quiet_start, n.quiet_end into v_tz, v_quiet_start, v_quiet_end
    from public.notification_prefs n where n.member_id = p_member;
  if v_tz is null or not exists (select 1 from pg_timezone_names tz where tz.name = v_tz) then
    return 7200;
  end if;
  v_local := now() at time zone v_tz;
  if v_quiet_start = v_quiet_end then
    v_target := v_local::date + interval '1 day';
  else
    v_target := v_local::date + v_quiet_start;
    if v_target <= v_local then v_target := v_target + interval '1 day'; end if;
  end if;
  v_seconds := floor(extract(epoch from (v_target - v_local)))::integer;
  return least(7200, greatest(60, v_seconds));
end
$function$
;
