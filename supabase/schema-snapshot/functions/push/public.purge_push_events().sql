CREATE OR REPLACE FUNCTION public.purge_push_events()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deleted integer := 0;
begin
  delete from private.push_events where created_at < now() - interval '7 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$function$
;
comment on function public.purge_push_events() is 'Deletes push outbox rows older than seven days; run daily by pg_cron (purge-push-events). Not callable by members.';
