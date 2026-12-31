CREATE OR REPLACE FUNCTION public.push_event_claim(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog, private'
AS $function$
declare
  v_updated integer := 0;
begin
  update private.push_events
     set claimed_at = now(), attempts = attempts + 1
   where id = p_event and sent_at is null and error is null
     and attempts < 5
     and (claimed_at is null or claimed_at < now() - interval '5 minutes')
     and created_at > now() - interval '15 minutes';
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$function$
;
comment on function public.push_event_claim(p_event uuid) is 'For the push Edge Function (service role only): leases one unsent event for five minutes and counts the attempt; false when already handled, claimed by another sender, or at five attempts.';
