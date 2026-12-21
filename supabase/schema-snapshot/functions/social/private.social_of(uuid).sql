CREATE OR REPLACE FUNCTION private.social_of(p_member uuid)
 RETURNS social_settings
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_row public.social_settings;
begin
  select * into v_row from public.social_settings where member_id = p_member;
  if not found then
    v_row := row(p_member, false, true, true, true, true, true, true, true, null, now())::public.social_settings;
  end if;
  return v_row;
end;
$function$
;
comment on function private.social_of(p_member uuid) is 'Her settings, or the defaults (public, every section on, no link) when she has no row.';
