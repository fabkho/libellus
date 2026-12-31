CREATE OR REPLACE FUNCTION public.push_event_claim(p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog, private'
AS $function$
declare
  v_token uuid;
begin
  update private.push_events
     set claimed_at = now(), attempts = attempts + 1, claim_token = gen_random_uuid()
   where id = p_event and sent_at is null and error is null
     and attempts < 5
     and (claimed_at is null or claimed_at < now() - interval '5 minutes')
     and created_at > now() - interval '15 minutes'
  returning claim_token into v_token;
  return v_token;
end
$function$
;
comment on function public.push_event_claim(p_event uuid) is 'For the push Edge Function (service role only): leases one unsent event for five minutes, counts the attempt and returns a fresh claim token (null when already handled, claimed by another sender, or at five attempts). The token fences release/delivered so a slow or duplicate sender cannot clear or overwrite a newer lease.';
