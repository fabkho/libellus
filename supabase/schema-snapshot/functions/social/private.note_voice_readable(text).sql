CREATE OR REPLACE FUNCTION private.note_voice_readable(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_caller uuid := auth.uid();
  v_parts  text[] := private.note_voice_parts(p_name);
begin
  if v_caller is null or v_parts is null then
    return false;
  end if;
  return exists (select 1 from public.room_messages m
                   join public.rooms r on r.id = m.room_id
                  where m.author_id = v_parts[1]::uuid and m.client_id = v_parts[3]::uuid
                    and m.voice_object = p_name
                    and m.kind = 'voice' and m.deleted_at is null and m.visibility in ('private', 'friends')
                    and r.kind = 'notes'
                    and private.can_see_note(v_caller, m.id));
end;
$function$
;
