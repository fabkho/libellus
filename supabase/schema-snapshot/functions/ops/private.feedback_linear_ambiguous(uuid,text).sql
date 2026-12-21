CREATE OR REPLACE FUNCTION private.feedback_linear_ambiguous(p_feedback_id uuid, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = 'failed',
         last_error = left('unverified' || coalesce(': ' || nullif(btrim(p_error), ''), ''), 500),
         next_attempt_at = now(),
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$function$
;
