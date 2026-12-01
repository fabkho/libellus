CREATE OR REPLACE FUNCTION public.author_name_key(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select btrim(lower(extensions.unaccent('extensions.unaccent'::regdictionary, regexp_replace(coalesce(p_name, ''), '[.[:space:]]+', ' ', 'g'))))
$function$
;
comment on function public.author_name_key(p_name text) is 'An author''s name as authors_by_ref compares it: unaccented, lower case, dots and spacing as one space. Behind authors_name_key.';
