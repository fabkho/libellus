CREATE OR REPLACE FUNCTION private.feedback_linear_tick()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
  select case
           when exists (select 1 from private.feedback_linear_queue q
                         where q.status = 'pending' and q.next_attempt_at <= now())
             then private.feedback_linear_kick(true)
           else 'idle'
         end
$function$
;
