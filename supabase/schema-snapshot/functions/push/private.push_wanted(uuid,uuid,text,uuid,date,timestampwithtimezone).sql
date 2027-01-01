CREATE OR REPLACE FUNCTION private.push_wanted(p_member uuid, p_actor uuid, p_kind text, p_subject_id uuid DEFAULT NULL::uuid, p_subject_date date DEFAULT NULL::date, p_at timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_enabled boolean;
  v_timezone text;
  v_reminder time;
  v_quiet_start time;
  v_quiet_end time;
  v_local timestamp;
  v_goal integer;
begin
  if p_member is null or p_kind is null then return false; end if;
  if p_kind not in ('follow_request', 'follow_accepted', 'like', 'note_reply', 'buddy_invite', 'buddy_reply', 'reading_goal') then
    return false;
  end if;
  if not private.push_kind_enabled(p_kind) then return false; end if;
  if not exists (select 1 from auth.users u where u.id = p_member) then return false; end if;
  if not exists (select 1 from public.push_subscriptions s where s.member_id = p_member and s.general) then return false; end if;

  select case p_kind
    when 'follow_request' then n.follow_requests
    when 'follow_accepted' then n.follow_accepted
    when 'like' then n.likes
    when 'note_reply' then n.note_replies
    when 'buddy_invite' then n.buddy_invites
    when 'buddy_reply' then n.buddy_replies
    when 'reading_goal' then n.reading_goal
    else null
  end,
  n.timezone, n.goal_reminder_time, n.quiet_start, n.quiet_end
  into v_enabled, v_timezone, v_reminder, v_quiet_start, v_quiet_end
  from public.notification_prefs n where n.member_id = p_member;
  if v_enabled is not true then return false; end if;

  if p_kind = 'reading_goal' then
    if v_timezone is null or p_subject_date is null then return false; end if;
    if not exists (select 1 from pg_timezone_names tz where tz.name = v_timezone) then return false; end if;
    v_local := p_at at time zone v_timezone;
    if v_local::date is distinct from p_subject_date then return false; end if;
    if v_local::time < v_reminder then return false; end if;
    if private.push_quiet_at(v_local::time, v_quiet_start, v_quiet_end) then return false; end if;
    select g.daily_pages into v_goal from public.reading_goals g where g.member_id = p_member;
    if v_goal is null then return false; end if;
    if private.reading_pages_on(p_member, p_subject_date) >= v_goal then return false; end if;
    return true;
  end if;

  if p_actor is null or p_actor = p_member then return false; end if;
  if not exists (select 1 from auth.users u where u.id = p_actor) then return false; end if;
  if private.blocked_either(p_member, p_actor) then return false; end if;

  if p_kind = 'follow_request' then
    return exists (
      select 1 from public.follows f
      where f.follower_id = p_actor and f.followee_id = p_member
        and f.accepted_at is null and f.declined_at is null
    );
  end if;

  if p_kind = 'follow_accepted' then
    return exists (
      select 1 from public.follows f
      where f.follower_id = p_member and f.followee_id = p_actor
        and f.accepted_at is not null and f.declined_at is null
    );
  end if;

  if p_kind = 'like' then
    return p_subject_id is not null
      and exists (
        select 1
        from public.likes l
        join public.reading_sessions s on s.id = l.session_id and s.outcome = 'finished'
        join public.library_entries e on e.id = s.entry_id and not e.hidden and e.member_id = p_member
        where l.member_id = p_actor and l.session_id = p_subject_id
      )
      and private.like_allowed(p_actor, p_member);
  end if;

  if p_kind = 'note_reply' then
    return p_subject_id is not null and exists (
      select 1
      from public.room_messages r
      join public.room_messages p on p.id = r.reply_to and p.room_id = r.room_id
      join public.rooms rm on rm.id = r.room_id and rm.kind = 'notes'
      where r.id = p_subject_id and r.deleted_at is null and r.author_id = p_actor
        and p.author_id = p_member and p.deleted_at is null
        and private.can_see_note(p_member, r.id)
    );
  end if;

  if p_kind = 'buddy_invite' then
    return p_subject_id is not null and exists (
      select 1
      from public.buddy_read_members bm
      join public.buddy_reads br on br.id = bm.buddy_read_id and br.status = 'active'
      join public.buddy_read_members inviter
        on inviter.buddy_read_id = bm.buddy_read_id and inviter.member_id = p_actor and inviter.joined_at is not null
      where bm.buddy_read_id = p_subject_id and bm.member_id = p_member
        and bm.joined_at is null and bm.invited_by = p_actor
        and not exists (
          select 1 from public.buddy_read_members x
          where x.buddy_read_id = bm.buddy_read_id and x.member_id <> p_member
            and private.blocked_either(x.member_id, p_member)
        )
    );
  end if;

  if p_kind = 'buddy_reply' then
    return p_subject_id is not null and exists (
      select 1
      from public.buddy_messages r
      join public.buddy_messages p on p.id = r.reply_to and p.buddy_read_id = r.buddy_read_id
      join public.buddy_reads br on br.id = r.buddy_read_id and br.status = 'active'
      join public.buddy_read_members me on me.buddy_read_id = r.buddy_read_id and me.member_id = p_member and me.joined_at is not null
      join public.buddy_read_members them on them.buddy_read_id = r.buddy_read_id and them.member_id = p_actor and them.joined_at is not null
      where r.id = p_subject_id and r.deleted_at is null and r.author_id = p_actor
        and p.author_id = p_member and p.deleted_at is null
    );
  end if;

  return false;
end
$function$
;
comment on function private.push_wanted(p_member uuid, p_actor uuid, p_kind text, p_subject_id uuid, p_subject_date date, p_at timestamp with time zone) is 'Whether p_member is to hear of p_kind caused by p_actor: owner rollout switch, recipient prefs row and category, a device, no block, no self-action, and the event still exists and is visible at p_at (pending request, accepted follow, existing visible like, visible note reply, pending buddy invite, buddy reply, unmet goal in reminder window outside quiet hours). Called at enqueue and again at delivery.';
