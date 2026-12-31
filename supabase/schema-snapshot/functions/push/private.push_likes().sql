CREATE OR REPLACE FUNCTION private.push_likes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
begin
  begin
    select e.member_id into v_owner
      from public.reading_sessions s
      join public.library_entries e on e.id = s.entry_id
     where s.id = new.session_id;
    if v_owner is not null then
      perform private.push_enqueue(
        v_owner, 'like', new.member_id, new.session_id, null,
        new.session_id::text || ':' || new.member_id::text
      );
    end if;
  exception when others then
    raise warning 'push: like row not queued: %', sqlerrm;
  end;
  return null;
end
$function$
;
