CREATE OR REPLACE FUNCTION public.enrich_claim_with_token(p_limit integer DEFAULT 8, p_lease interval DEFAULT '00:05:00'::interval, p_book uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_out jsonb;
begin
  with due as (
    select q.book_id
      from private.enrich_queue q
     where q.not_before <= now()
       and (q.claimed_until is null or q.claimed_until < now())
       and (p_book is null or q.book_id = p_book)
     order by case q.reason when 'member' then 0 when 'new' then 1 when 'backfill' then 2 else 3 end,
              q.enqueued_at
     limit greatest(1, least(coalesce(p_limit, 8), 100))
     for update skip locked
  ),
  claimed as (
    update private.enrich_queue q
       set claimed_until = now() + p_lease,
           attempts = q.attempts + 1,
           claim_token = gen_random_uuid()
      from due
     where q.book_id = due.book_id
    returning q.book_id, q.claim_token
  )
  select coalesce(jsonb_agg(
           to_jsonb(b) || jsonb_build_object('claim_token', c.claim_token)
           order by case q.reason when 'member' then 0 when 'new' then 1 when 'backfill' then 2 else 3 end,
                    q.enqueued_at), '[]'::jsonb)
    into v_out
    from claimed c
    join public.books b on b.id = c.book_id
    join private.enrich_queue q on q.book_id = c.book_id;
  return v_out;
end;
$function$
;
