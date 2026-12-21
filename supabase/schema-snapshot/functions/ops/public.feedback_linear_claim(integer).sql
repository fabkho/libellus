CREATE OR REPLACE FUNCTION public.feedback_linear_claim(p_limit integer DEFAULT 10)
 RETURNS TABLE(queue_id bigint, feedback_id uuid, kind text, body text, context jsonb, created_at timestamp with time zone, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
  select * from private.feedback_linear_claim(p_limit)
$function$
;
