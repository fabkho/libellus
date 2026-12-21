CREATE OR REPLACE FUNCTION private.feedback_linear_gone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  begin
    update private.feedback_linear_queue
       set feedback_deleted_at = coalesce(feedback_deleted_at, now()),
           feedback_id = null
     where feedback_id = old.id;
  exception when others then
    raise warning 'feedback-linear: mapping of message % not marked deleted: %', old.id, sqlerrm;
  end;
  return old;
end;
$function$
;
