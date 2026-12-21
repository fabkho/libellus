CREATE OR REPLACE FUNCTION private.feedback_linear_done(p_feedback_id uuid, p_issue_id text, p_identifier text, p_url text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
begin
  update private.feedback_linear_queue
     set status = 'sent',
         sent_at = now(),
         linear_issue_id = p_issue_id,
         linear_identifier = p_identifier,
         linear_url = p_url,
         last_error = null,
         claimed_at = null
   where feedback_id = p_feedback_id;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$function$
;
