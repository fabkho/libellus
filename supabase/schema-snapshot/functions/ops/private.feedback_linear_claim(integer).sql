CREATE OR REPLACE FUNCTION private.feedback_linear_claim(p_limit integer DEFAULT 10)
 RETURNS TABLE(queue_id bigint, feedback_id uuid, kind text, body text, context jsonb, created_at timestamp with time zone, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
begin
  return query
  with picked as (
    select q.id
      from private.feedback_linear_queue q
      join public.feedback f on f.id = q.feedback_id
     where q.status = 'pending'
       and q.next_attempt_at <= now()
       and q.attempts < 5
     order by q.next_attempt_at, q.id
     limit v_limit
       for update of q skip locked
  ), claimed as (
    update private.feedback_linear_queue q
       set attempts = q.attempts + 1,
           claimed_at = now(),
           next_attempt_at = now() + interval '5 minutes'
      from picked
     where q.id = picked.id
    returning q.id, q.feedback_id, q.attempts
  )
  select c.id, c.feedback_id, f.kind, f.body, f.context, f.created_at, c.attempts
    from claimed c
    join public.feedback f on f.id = c.feedback_id
   order by c.id;
end;
$function$
;
