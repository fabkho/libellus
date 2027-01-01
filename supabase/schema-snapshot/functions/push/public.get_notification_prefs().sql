CREATE OR REPLACE FUNCTION public.get_notification_prefs()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_member uuid := auth.uid();
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return private.notification_prefs_json(v_member);
end
$function$
;
comment on function public.get_notification_prefs() is 'The caller''s effective push preferences. configured is false when she has no row yet (an import-only subscriber): all categories show their defaults but no general push is sent until she opts in. Includes has_daily_goal for the reminder controls.';
