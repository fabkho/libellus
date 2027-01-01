CREATE OR REPLACE FUNCTION public.push_event_release(p_event uuid, p_token uuid, p_gone uuid[] DEFAULT '{}'::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
declare
  v_updated integer := 0;
begin
  update private.push_events
     set claimed_at = null, claim_token = null
   where id = p_event and claim_token = p_token and sent_at is null and error is null;
  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
  end if;
end
$function$
;
