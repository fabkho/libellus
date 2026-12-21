CREATE OR REPLACE FUNCTION private.feedback_linear_retry(p_feedback_id uuid, p_error text, p_delay_seconds integer DEFAULT 60)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = case when attempts >= 5 then 'failed' else 'pending' end,
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'error'), 500),
         next_attempt_at = now() + make_interval(secs => greatest(coalesce(p_delay_seconds, 60), 0)),
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$function$
;
