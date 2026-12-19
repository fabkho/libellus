CREATE OR REPLACE FUNCTION private.default_link_templates()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select '[
    {"label": "Z-Library", "url": "https://z-library.sk/s/{isbn}"},
    {"label": "Z-Library (title)", "url": "https://z-library.sk/s/{title}"}
  ]'::jsonb
$function$
;
