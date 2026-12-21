CREATE OR REPLACE FUNCTION public.feedback_linear_ambiguous(p_feedback_id uuid, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
  select private.feedback_linear_ambiguous(p_feedback_id, p_error)
$function$
;
