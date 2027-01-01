CREATE OR REPLACE FUNCTION private.push_buddy_replies()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_parent_author uuid;
begin
  begin
    if new.reply_to is not null and new.deleted_at is null then
      select p.author_id into v_parent_author
        from public.buddy_messages p
       where p.id = new.reply_to and p.buddy_read_id = new.buddy_read_id and p.deleted_at is null;
      if found and v_parent_author is not null and v_parent_author <> new.author_id then
        perform private.push_enqueue(
          v_parent_author, 'buddy_reply', new.author_id, new.id, null,
          new.buddy_read_id::text || ':' || floor(extract(epoch from now()) / 3600)::text
        );
      end if;
    end if;
  exception when others then
    raise warning 'push: buddy reply row not queued: %', sqlerrm;
  end;
  return null;
end
$function$
;
