CREATE OR REPLACE FUNCTION private.push_follows()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_key text;
begin
  begin
    if tg_op = 'INSERT' then
      if new.accepted_at is null and new.declined_at is null then
        v_key := new.follower_id::text || ':' || floor(extract(epoch from new.requested_at))::text;
        perform private.push_enqueue(new.followee_id, 'follow_request', new.follower_id, null, null, v_key);
      end if;
    elsif tg_op = 'UPDATE' then
      if old.accepted_at is null and old.declined_at is null and new.accepted_at is not null and new.declined_at is null then
        v_key := new.followee_id::text || ':' || floor(extract(epoch from new.requested_at))::text;
        perform private.push_enqueue(new.follower_id, 'follow_accepted', new.followee_id, null, null, v_key);
      elsif (old.accepted_at is not null or old.declined_at is not null)
            and new.accepted_at is null and new.declined_at is null then
        v_key := new.follower_id::text || ':' || floor(extract(epoch from new.requested_at))::text;
        perform private.push_enqueue(new.followee_id, 'follow_request', new.follower_id, null, null, v_key);
      end if;
    end if;
  exception when others then
    raise warning 'push: follow row not queued: %', sqlerrm;
  end;
  return null;
end
$function$
;
