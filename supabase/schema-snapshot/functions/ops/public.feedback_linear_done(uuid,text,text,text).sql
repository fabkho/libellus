CREATE OR REPLACE FUNCTION public.feedback_linear_done(p_feedback_id uuid, p_issue_id text, p_identifier text, p_url text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
  select private.feedback_linear_done(p_feedback_id, p_issue_id, p_identifier, p_url)
$function$
;
