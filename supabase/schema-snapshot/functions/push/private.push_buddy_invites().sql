CREATE OR REPLACE FUNCTION private.push_buddy_invites()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  begin
    if new.joined_at is null and new.invited_by is not null and new.invited_by <> new.member_id then
      perform private.push_enqueue(
        new.member_id, 'buddy_invite', new.invited_by, new.buddy_read_id, null,
        new.buddy_read_id::text || ':' || floor(extract(epoch from new.invited_at))::text
      );
    end if;
  exception when others then
    raise warning 'push: buddy invite row not queued: %', sqlerrm;
  end;
  return null;
end
$function$
;
