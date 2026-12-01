CREATE OR REPLACE FUNCTION public.purge_synced_writes()
 RETURNS bigint
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  with gone as (
    delete from public.synced_writes
    where synced_at < now() - interval '30 days'
    returning 1
  )
  select count(*) from gone;
$function$
;
comment on function public.purge_synced_writes() is 'Deletes the synced_writes rows older than 30 days (the idempotency record of writes that waited offline) and answers how many. Run daily by pg_cron; not callable by members.';
