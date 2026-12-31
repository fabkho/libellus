CREATE OR REPLACE FUNCTION public.enable_push_general(p_endpoint text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_member uuid := auth.uid();
  v_updated integer := 0;
begin
  if v_member is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.push_subscriptions set general = true
   where member_id = v_member and endpoint = p_endpoint;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$function$
;
