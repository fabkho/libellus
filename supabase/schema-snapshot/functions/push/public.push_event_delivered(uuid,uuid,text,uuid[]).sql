CREATE OR REPLACE FUNCTION public.push_event_delivered(p_event uuid, p_token uuid, p_error text DEFAULT NULL::text, p_gone uuid[] DEFAULT '{}'::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
declare
  v_updated integer := 0;
begin
  update private.push_events
     set sent_at = case when p_error is null then now() else sent_at end,
         error = case when p_error is null then error else left(p_error, 500) end,
         claimed_at = null,
         claim_token = null
   where id = p_event and claim_token = p_token and sent_at is null and error is null;
  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
  end if;
end
$function$
;
comment on function public.push_event_delivered(p_event uuid, p_token uuid, p_error text, p_gone uuid[]) is 'For the push Edge Function (service role only): marks the event sent (or failed with a reason) when the claim token is still current, and forgets the subscriptions the push service answered 404/410 for. A stale token is a no-op.';
