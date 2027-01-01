CREATE OR REPLACE FUNCTION private.push_quiet_at(p_time time without time zone, p_start time without time zone, p_end time without time zone)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select case
    when p_start = p_end then false
    when p_start < p_end then p_time >= p_start and p_time < p_end
    else p_time >= p_start or p_time < p_end
  end
$function$
;
