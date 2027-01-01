CREATE OR REPLACE FUNCTION private.push_events_dispatch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  begin
    perform private.push_kick(new.id);
  exception when others then
    raise warning 'push_events_dispatch: event % not kicked: %', new.id, sqlerrm;
  end;
  return null;
end
$function$
;
