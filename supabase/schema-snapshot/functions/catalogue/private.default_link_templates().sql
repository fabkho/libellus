CREATE OR REPLACE FUNCTION private.default_link_templates()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select '[]'::jsonb
$function$
;
