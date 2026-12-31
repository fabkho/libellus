CREATE OR REPLACE FUNCTION public.push_event_release(p_event uuid, p_gone uuid[] DEFAULT '{}'::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
begin
  update private.push_events set claimed_at = null
   where id = p_event and sent_at is null and error is null;
  delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
end
$function$
;
