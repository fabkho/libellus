CREATE OR REPLACE FUNCTION private.push_events_resend()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_event uuid;
  v_count integer := 0;
begin
  update private.push_events
     set error = case when kind = 'reading_goal' then 'stale' else 'expired' end, claimed_at = null
   where sent_at is null and error is null
     and created_at < now() - interval '15 minutes'
     and (claimed_at is null or claimed_at < now() - interval '5 minutes');
  update private.push_events
     set error = 'attempts_exhausted', claimed_at = null
   where sent_at is null and error is null and attempts >= 5
     and created_at < now() - interval '1 minute'
     and (claimed_at is null or claimed_at < now() - interval '5 minutes');
  for v_event in
    select e.id
      from private.push_events e
      join private.push_settings s on s.id and s.enabled
     where e.sent_at is null and e.error is null and e.attempts < 5
       and e.created_at between now() - interval '15 minutes' and now() - interval '1 minute'
       and (e.claimed_at is null or e.claimed_at < now() - interval '5 minutes')
       and exists (select 1 from public.push_subscriptions sub where sub.member_id = e.member_id and sub.general)
       and case e.kind
             when 'follow_request' then s.follow_requests
             when 'follow_accepted' then s.follow_accepted
             when 'like' then s.likes
             when 'note_reply' then s.note_replies
             when 'buddy_invite' then s.buddy_invites
             when 'buddy_reply' then s.buddy_replies
             when 'reading_goal' then s.reading_goal
             else false
           end
     order by e.created_at
     limit 100
  loop
    begin
      if private.push_kick(v_event) = 'sent' then v_count := v_count + 1; end if;
    exception when others then
      raise warning 'push resend: % skipped: %', v_event, sqlerrm;
    end;
  end loop;
  return v_count;
end
$function$
;
