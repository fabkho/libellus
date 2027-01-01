CREATE OR REPLACE FUNCTION public.save_push_timezone(p_timezone text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_member uuid := auth.uid();
  v_tz text;
  v_updated integer;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_timezone is null or btrim(p_timezone) = '' then return false; end if;
  select tz.name into v_tz from pg_timezone_names tz where tz.name = btrim(p_timezone) limit 1;
  if v_tz is null then
    raise exception 'notification_timezone_invalid' using errcode = '22023';
  end if;
  update public.notification_prefs set timezone = v_tz, updated_at = now() where member_id = v_member;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$function$
;
