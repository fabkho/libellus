CREATE OR REPLACE FUNCTION public.feedback_linear_retry(p_feedback_id uuid, p_error text, p_delay_seconds integer DEFAULT 60)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
  select private.feedback_linear_retry(p_feedback_id, p_error, p_delay_seconds)
$function$
;
