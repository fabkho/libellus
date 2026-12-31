CREATE OR REPLACE FUNCTION private.guard_notes_room_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_key text;
begin
  if new.kind <> 'notes' then
    return new;
  end if;
  v_key := private.book_work_key(new.book_id);
  if v_key is null
     or (new.work_key is distinct from v_key
         and new.work_key is distinct from ('b:' || new.book_id::text)) then
    raise exception 'notes_room_identity_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$function$
;
