CREATE OR REPLACE FUNCTION private.push_note_replies()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_parent_author uuid;
  v_parent_id uuid;
begin
  begin
    if new.reply_to is not null and new.deleted_at is null then
      select p.author_id, p.id into v_parent_author, v_parent_id
        from public.room_messages p
        join public.rooms r on r.id = p.room_id and r.kind = 'notes'
       where p.id = new.reply_to and p.room_id = new.room_id and p.deleted_at is null;
      if found and v_parent_author is not null and v_parent_author <> new.author_id then
        perform private.push_enqueue(
          v_parent_author, 'note_reply', new.author_id, new.id, null,
          v_parent_id::text || ':' || floor(extract(epoch from now()) / 3600)::text
        );
      end if;
    end if;
  exception when others then
    raise warning 'push: note reply row not queued: %', sqlerrm;
  end;
  return null;
end
$function$
;
