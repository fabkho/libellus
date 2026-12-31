CREATE OR REPLACE FUNCTION private.enrich_ack(p_book uuid, p_claim_token uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_claim_token is null then
    delete from private.enrich_queue q
     where q.book_id = p_book and q.claim_token is null;
  else
    delete from private.enrich_queue q
     where q.book_id = p_book and q.claim_token = p_claim_token;
  end if;
end;
$function$
;
