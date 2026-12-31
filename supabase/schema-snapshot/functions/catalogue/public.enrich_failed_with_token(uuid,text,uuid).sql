CREATE OR REPLACE FUNCTION public.enrich_failed_with_token(p_book uuid, p_error text, p_claim_token uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_attempts integer;
begin
  if p_book is null or p_claim_token is null then
    return;
  end if;
  update private.enrich_queue
     set claimed_until = null,
         last_error = left(p_error, 500),
         not_before = now() + least(interval '10 minutes' * power(2, greatest(attempts - 1, 0)), interval '1 day')
   where book_id = p_book
     and claim_token = p_claim_token
  returning attempts into v_attempts;
  if not found then
    return;
  end if;
  if v_attempts >= 6 then
    delete from private.enrich_queue where book_id = p_book and claim_token = p_claim_token;
    insert into public.book_enrichment (book_id, status, enriched_at)
    values (p_book, 'failed', now())
    on conflict (book_id) do update set status = 'failed', enriched_at = now()
     where public.book_enrichment.status <> 'enriched';
  end if;
end;
$function$
;
