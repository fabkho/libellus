CREATE OR REPLACE FUNCTION public.started_and_muted_series(p_limit integer DEFAULT 50, p_language text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select public.started_series_core(p_limit, p_language, true, true)
$function$
;
comment on function public.started_and_muted_series(p_limit integer, p_language text) is 'Issue #167, perf F5: {"open": started_series(...), "muted": muted_series_list(...)} from one evaluation of the chain: Home''s "Next in your series" and its Muted list in one request.';
