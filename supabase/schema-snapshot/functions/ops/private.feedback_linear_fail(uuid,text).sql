CREATE OR REPLACE FUNCTION private.feedback_linear_fail(p_feedback_id uuid, p_error text)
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
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'failed'), 500),
         next_attempt_at = now(),
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$function$
;
