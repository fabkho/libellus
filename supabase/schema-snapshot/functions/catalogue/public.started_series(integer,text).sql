CREATE OR REPLACE FUNCTION public.started_series(p_limit integer DEFAULT 50, p_language text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select public.started_series_items(p_limit, p_language, false)
$function$
;
comment on function public.started_series(p_limit integer, p_language text) is 'Issue #167: Home''s "Next in your series" — per series she has started (a work currently reading or finished; want to read or abandoned alone do not count) that still has a work open and that she did not mute, the next open work, most recent activity first.';
