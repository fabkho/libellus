-- Push notifications (docs/plans/push-notifications.md): member preferences, a private event outbox with rules
-- checked at enqueue and again at delivery, producer triggers for the chosen events, a daily reading-goal
-- reminder tick, and the database-side hand-off to the `push` Edge Function.
--
-- Additive only: the import push path (`import_jobs`, `import-job` function, `import_job_claim_push`) is untouched;
-- `public.save_push_subscription` is replaced with the same signature so an endpoint may only move to another
-- member on the same browser (matching keys). New categories require an explicit opt-in row in
-- `public.notification_prefs`: existing import-only subscribers keep exactly the import notification.
--
--   public.notification_prefs  one row per member who opted in: seven category switches, reminder time, quiet
--                              hours, IANA timezone. Read/written through get_/set_notification_prefs and
--                              save_push_timezone; no direct table grants.
--   private.push_events        outbox: one row per allowed notification, unique per (member, kind, dedupe_key).
--                              Producer triggers swallow every error as a warning; the source write never fails.
--   private.push_settings      owner kill switch (enabled defaults false), per-kind rollout switches, optional
--                              function URL (Vault `push_function_url` is the fallback).
--   private.push_kick          pg_net hand-off to `push` with Vault secret `push_webhook_secret` (x-push-secret).
--   public.push_event_*        service-role RPCs the function calls: claim/read/release/deliver.
--
-- Sending is off until the owner sets `private.push_settings.enabled = true` (docs/OPERATIONS.md, "Push
-- notifications"). The local stack and CI have no secrets, so kicks answer `unavailable` and nothing is posted.

-- ------------------------------------------------------------------ subscription takeover guard

-- Replaces the import push function with the same signature: an endpoint that already belongs to another member
-- only moves when the same browser presents the same keys; a stranger knowing an address cannot take it over.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_locale text default 'en')
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member uuid := auth.uid();
begin
  if v_member is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth, locale)
  values (v_member, p_endpoint, p_p256dh, p_auth, coalesce(p_locale, 'en'))
  on conflict (endpoint) do update
     set member_id = excluded.member_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         locale = excluded.locale,
         created_at = case when push_subscriptions.member_id = excluded.member_id then push_subscriptions.created_at else now() end,
         last_ok_at = case when push_subscriptions.member_id = excluded.member_id then push_subscriptions.last_ok_at else null end,
         general = case when push_subscriptions.member_id = excluded.member_id then push_subscriptions.general else false end
   where push_subscriptions.member_id = excluded.member_id
      or (push_subscriptions.p256dh = excluded.p256dh and push_subscriptions.auth = excluded.auth);
  delete from public.push_subscriptions
   where member_id = v_member
     and id in (select id from public.push_subscriptions where member_id = v_member order by created_at desc, id offset 10);
end
$$;

comment on function public.save_push_subscription(text, text, text, text) is
  'Stores (or confirms) the caller''s push subscription on this browser. An endpoint another member left behind '
  'moves to the caller only when the presented p256dh/auth keys match that same browser subscription; with other '
  'keys it is left alone silently. At most ten devices per member (oldest removed).';

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- Endpoints that opted in to general push notifications from Settings → Notifications. Import-only registration
-- (save_push_subscription) leaves this false; a browser that turned general push off and later taps "Notify me when
-- it's done" on an import gets an import subscription that never receives general events unless it opts in again.
alter table public.push_subscriptions add column general boolean not null default false;

comment on column public.push_subscriptions.general is
  'True once the member enabled general notifications on this endpoint in Settings → Notifications '
  '(enable_push_general). Import-only subscriptions stay false and are excluded from general push delivery; '
  'same-browser save keeps it, a different member taking over the endpoint resets it to false.';

create or replace function public.enable_push_general(p_endpoint text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member uuid := auth.uid();
  v_updated integer := 0;
begin
  if v_member is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.push_subscriptions set general = true
   where member_id = v_member and endpoint = p_endpoint;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$$;

revoke all on function public.enable_push_general(text) from public, anon;
grant execute on function public.enable_push_general(text) to authenticated;

-- ------------------------------------------------------------------ preferences

create table public.notification_prefs (
  member_id uuid primary key references auth.users (id) on delete cascade,
  follow_requests boolean not null default true,
  follow_accepted boolean not null default true,
  likes boolean not null default true,
  note_replies boolean not null default true,
  buddy_invites boolean not null default true,
  buddy_replies boolean not null default true,
  reading_goal boolean not null default true,
  goal_reminder_time time without time zone not null default time '19:00',
  quiet_start time without time zone not null default time '21:00',
  quiet_end time without time zone not null default time '08:00',
  timezone text check (timezone is null or (char_length(btrim(timezone)) between 1 and 80)),
  updated_at timestamptz not null default now()
);

comment on table public.notification_prefs is
  'Per-member push notification choices (docs/plans/push-notifications.md): seven event categories (all on by '
  'default for a new opt-in), daily goal reminder time, quiet hours and the member''s IANA timezone. A row is the '
  'explicit general push opt-in; no row means the member only has the import notification. Read and written only '
  'through get_/set_notification_prefs and save_push_timezone; no direct API grants.';

alter table public.notification_prefs enable row level security;
revoke all on table public.notification_prefs from public, anon, authenticated, service_role;

create table private.push_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  function_url text check (function_url is null or function_url ~ '^https?://[^[:space:]]+$'),
  follow_requests boolean not null default true,
  follow_accepted boolean not null default true,
  likes boolean not null default true,
  note_replies boolean not null default true,
  buddy_invites boolean not null default true,
  buddy_replies boolean not null default true,
  reading_goal boolean not null default true,
  updated_at timestamptz not null default now()
);

comment on table private.push_settings is
  'Owner kill switch and per-kind rollout switches for push notifications (docs/OPERATIONS.md). enabled defaults '
  'false: nothing is enqueued or sent until set true. function_url, when set, overrides Vault push_function_url.';

insert into private.push_settings (id) values (true);
revoke all on table private.push_settings from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ outbox

create table private.push_events (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('follow_request', 'follow_accepted', 'like', 'note_reply', 'buddy_invite', 'buddy_reply', 'reading_goal')),
  actor_id uuid references auth.users (id) on delete set null,
  subject_id uuid,
  subject_date date,
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  created_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  claimed_at timestamptz,
  claim_token uuid,
  sent_at timestamptz,
  error text check (error is null or char_length(error) <= 500),
  unique (member_id, kind, dedupe_key)
);

create index push_events_created on private.push_events (created_at);
create index push_events_member on private.push_events (member_id, created_at desc);
create index push_events_unsent on private.push_events (created_at) where sent_at is null and error is null;

comment on table private.push_events is
  'Private push outbox: one row per allowed notification, written by producer triggers via private.push_enqueue '
  'and read by the push Edge Function through public.push_event_* service-role RPCs. sent_at/error set by the '
  'function, attempts/claimed_at/claim_token form a fenced 5-minute claim lease, unique (member_id, kind, dedupe_key) keeps one '
  'notification per event. Purged after 7 days; rows go with the account by cascade.';

revoke all on table private.push_events from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ small rules helpers

-- A local clock time inside quiet hours [start, end), wrapping midnight; start = end means no quiet window.
create or replace function private.push_quiet_at(p_time time, p_start time, p_end time)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when p_start = p_end then false
    when p_start < p_end then p_time >= p_start and p_time < p_end
    else p_time >= p_start or p_time < p_end
  end
$$;

-- Whether the owner rollout has this kind enabled (kill switch and per-kind switch).
create or replace function private.push_kind_enabled(p_kind text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, private
as $$
  select coalesce((
    select s.enabled and case p_kind
      when 'follow_request' then s.follow_requests
      when 'follow_accepted' then s.follow_accepted
      when 'like' then s.likes
      when 'note_reply' then s.note_replies
      when 'buddy_invite' then s.buddy_invites
      when 'buddy_reply' then s.buddy_replies
      when 'reading_goal' then s.reading_goal
      else false
    end
    from private.push_settings s
    where s.id
  ), false)
$$;

revoke all on function private.push_quiet_at(time, time, time) from public, anon, authenticated;
revoke all on function private.push_kind_enabled(text) from public, anon, authenticated;

-- The same page count rule as public.home_reading_stats: exact logged page span, capped by the day's end page.
create or replace function private.reading_pages_on(p_member uuid, p_day date)
returns bigint
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(sum(greatest(0, case
    when d.start_percent is null and d.end_page is not null
      then least(d.logged_pages, d.end_page::bigint - coalesce(d.start_page, 0))
    else d.logged_pages
  end)), 0)::bigint
  from public.reading_progress_days d
  join public.reading_sessions s on s.id = d.session_id
  join public.library_entries e on e.id = s.entry_id
  where e.member_id = p_member and d.day = p_day and d.logged_pages > 0
$$;

revoke all on function private.reading_pages_on(uuid, date) from public, anon, authenticated;

-- ------------------------------------------------------------------ preference JSON + RPCs

create or replace function private.notification_prefs_json(p_member uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'configured', p.member_id is not null,
    'follow_requests', coalesce(p.follow_requests, true),
    'follow_accepted', coalesce(p.follow_accepted, true),
    'likes', coalesce(p.likes, true),
    'note_replies', coalesce(p.note_replies, true),
    'buddy_invites', coalesce(p.buddy_invites, true),
    'buddy_replies', coalesce(p.buddy_replies, true),
    'reading_goal', coalesce(p.reading_goal, true),
    'goal_reminder_time', to_char(coalesce(p.goal_reminder_time, time '19:00'), 'HH24:MI'),
    'quiet_start', to_char(coalesce(p.quiet_start, time '21:00'), 'HH24:MI'),
    'quiet_end', to_char(coalesce(p.quiet_end, time '08:00'), 'HH24:MI'),
    'timezone', p.timezone,
    'has_daily_goal', exists (
      select 1 from public.reading_goals g where g.member_id = p_member and g.daily_pages is not null
    ),
    'updated_at', p.updated_at
  )
  from (select p_member as member_id) x
  left join public.notification_prefs p on p.member_id = x.member_id
$$;

revoke all on function private.notification_prefs_json(uuid) from public, anon, authenticated;

create or replace function public.get_notification_prefs()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member uuid := auth.uid();
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return private.notification_prefs_json(v_member);
end
$$;

comment on function public.get_notification_prefs() is
  'The caller''s effective push preferences. configured is false when she has no row yet (an import-only '
  'subscriber): all categories show their defaults but no general push is sent until she opts in. Includes '
  'has_daily_goal for the reminder controls.';

revoke all on function public.get_notification_prefs() from public, anon;
grant execute on function public.get_notification_prefs() to authenticated;

create or replace function public.set_notification_prefs(
  p_follow_requests boolean default null,
  p_follow_accepted boolean default null,
  p_likes boolean default null,
  p_note_replies boolean default null,
  p_buddy_invites boolean default null,
  p_buddy_replies boolean default null,
  p_reading_goal boolean default null,
  p_goal_reminder_time time without time zone default null,
  p_quiet_start time without time zone default null,
  p_quiet_end time without time zone default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member uuid := auth.uid();
  v_row public.notification_prefs;
  v_tz text;
  v_follow_requests boolean;
  v_follow_accepted boolean;
  v_likes boolean;
  v_note_replies boolean;
  v_buddy_invites boolean;
  v_buddy_replies boolean;
  v_reading_goal boolean;
  v_reminder time;
  v_quiet_start time;
  v_quiet_end time;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_row from public.notification_prefs where member_id = v_member for update;

  v_follow_requests := coalesce(p_follow_requests, v_row.follow_requests, true);
  v_follow_accepted := coalesce(p_follow_accepted, v_row.follow_accepted, true);
  v_likes := coalesce(p_likes, v_row.likes, true);
  v_note_replies := coalesce(p_note_replies, v_row.note_replies, true);
  v_buddy_invites := coalesce(p_buddy_invites, v_row.buddy_invites, true);
  v_buddy_replies := coalesce(p_buddy_replies, v_row.buddy_replies, true);
  v_reading_goal := coalesce(p_reading_goal, v_row.reading_goal, true);
  v_reminder := coalesce(p_goal_reminder_time, v_row.goal_reminder_time, time '19:00');
  v_quiet_start := coalesce(p_quiet_start, v_row.quiet_start, time '21:00');
  v_quiet_end := coalesce(p_quiet_end, v_row.quiet_end, time '08:00');

  if p_timezone is not null then
    select tz.name into v_tz from pg_timezone_names tz where tz.name = btrim(p_timezone) limit 1;
    if v_tz is null then
      raise exception 'notification_timezone_invalid' using errcode = '22023';
    end if;
  else
    v_tz := v_row.timezone;
  end if;

  if private.push_quiet_at(v_reminder, v_quiet_start, v_quiet_end) then
    raise exception 'notification_quiet_overlap' using errcode = '22023';
  end if;

  insert into public.notification_prefs (
    member_id, follow_requests, follow_accepted, likes, note_replies, buddy_invites, buddy_replies, reading_goal,
    goal_reminder_time, quiet_start, quiet_end, timezone, updated_at
  ) values (
    v_member, v_follow_requests, v_follow_accepted, v_likes, v_note_replies, v_buddy_invites, v_buddy_replies,
    v_reading_goal, v_reminder, v_quiet_start, v_quiet_end, v_tz, now()
  )
  on conflict (member_id) do update set
    follow_requests = excluded.follow_requests,
    follow_accepted = excluded.follow_accepted,
    likes = excluded.likes,
    note_replies = excluded.note_replies,
    buddy_invites = excluded.buddy_invites,
    buddy_replies = excluded.buddy_replies,
    reading_goal = excluded.reading_goal,
    goal_reminder_time = excluded.goal_reminder_time,
    quiet_start = excluded.quiet_start,
    quiet_end = excluded.quiet_end,
    timezone = excluded.timezone,
    updated_at = now();

  return private.notification_prefs_json(v_member);
end
$$;

comment on function public.set_notification_prefs(boolean, boolean, boolean, boolean, boolean, boolean, boolean, time without time zone, time without time zone, time without time zone, text) is
  'Nullable patch of the caller''s notification preferences; the first call creates the row (the explicit general '
  'push opt-in) with sensible defaults (all categories on, 19:00 reminder, quiet 21:00-08:00). Validates the IANA '
  'timezone (notification_timezone_invalid) and refuses a reminder inside quiet hours (notification_quiet_overlap).';

revoke all on function public.set_notification_prefs(boolean, boolean, boolean, boolean, boolean, boolean, boolean, time without time zone, time without time zone, time without time zone, text) from public, anon;
grant execute on function public.set_notification_prefs(boolean, boolean, boolean, boolean, boolean, boolean, boolean, time without time zone, time without time zone, time without time zone, text) to authenticated;

-- Refreshes the device's timezone on resync without creating a preferences row (import-only subscribers stay
-- import-only). Answers whether a row was updated.
create or replace function public.save_push_timezone(p_timezone text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member uuid := auth.uid();
  v_tz text;
  v_updated integer;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_timezone is null or btrim(p_timezone) = '' then return false; end if;
  select tz.name into v_tz from pg_timezone_names tz where tz.name = btrim(p_timezone) limit 1;
  if v_tz is null then
    raise exception 'notification_timezone_invalid' using errcode = '22023';
  end if;
  update public.notification_prefs set timezone = v_tz, updated_at = now() where member_id = v_member;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$$;

revoke all on function public.save_push_timezone(text) from public, anon;
grant execute on function public.save_push_timezone(text) to authenticated;

-- ------------------------------------------------------------------ rules and enqueue

create or replace function private.push_wanted(
  p_member uuid,
  p_actor uuid,
  p_kind text,
  p_subject_id uuid default null,
  p_subject_date date default null,
  p_at timestamptz default now()
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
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
$$;

comment on function private.push_wanted(uuid, uuid, text, uuid, date, timestamptz) is
  'Whether p_member is to hear of p_kind caused by p_actor: owner rollout switch, recipient prefs row and category, '
  'a device, no block, no self-action, and the event still exists and is visible at p_at (pending request, accepted '
  'follow, existing visible like, visible note reply, pending buddy invite, buddy reply, unmet goal in reminder '
  'window outside quiet hours). Called at enqueue and again at delivery.';

revoke all on function private.push_wanted(uuid, uuid, text, uuid, date, timestamptz) from public, anon, authenticated;

create or replace function private.push_enqueue(
  p_member uuid,
  p_kind text,
  p_actor uuid default null,
  p_subject_id uuid default null,
  p_subject_date date default null,
  p_dedupe_key text default null,
  p_at timestamptz default now()
)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, private
as $$
declare
  v_inserted integer := 0;
begin
  if p_dedupe_key is null or btrim(p_dedupe_key) = '' then return false; end if;
  if not private.push_wanted(p_member, p_actor, p_kind, p_subject_id, p_subject_date, p_at) then return false; end if;
  if p_kind <> 'reading_goal' then
    if (select count(*) from private.push_events where member_id = p_member and created_at > p_at - interval '1 hour') >= 30 then
      return false;
    end if;
  end if;
  insert into private.push_events (member_id, kind, actor_id, subject_id, subject_date, dedupe_key, created_at)
  values (p_member, p_kind, p_actor, p_subject_id, p_subject_date, left(p_dedupe_key, 200), p_at)
  on conflict (member_id, kind, dedupe_key) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
exception when others then
  raise warning 'push: % for % not queued: %', p_kind, p_member, sqlerrm;
  return false;
end
$$;

revoke all on function private.push_enqueue(uuid, text, uuid, uuid, date, text, timestamptz) from public, anon, authenticated;

-- ------------------------------------------------------------------ URL for the notification tap

create or replace function private.push_event_url(p_kind text, p_subject_id uuid, p_subject_date date, p_member uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_path text;
begin
  if p_kind in ('follow_request', 'follow_accepted') then return '/friends/people'; end if;
  if p_kind = 'like' then return '/friends'; end if;
  if p_kind = 'reading_goal' then return '/'; end if;
  if p_kind = 'note_reply' and p_subject_id is not null then
    select '/notes/' || r.book_id::text ||
           case when sec.id is null then ''
                when sec.kind = 'end' then '/whole'
                else '/' || sec.position::text
           end
      into v_path
      from public.room_messages m
      join public.rooms r on r.id = m.room_id
      left join public.room_sections sec on sec.id = m.section_id
     where m.id = p_subject_id;
    return coalesce(v_path, '/');
  end if;
  if p_kind = 'buddy_invite' and p_subject_id is not null then
    return '/friends';
  end if;
  if p_kind = 'buddy_reply' and p_subject_id is not null then
    select '/together/' || m.buddy_read_id::text into v_path from public.buddy_messages m where m.id = p_subject_id;
    return coalesce(v_path, '/friends');
  end if;
  return '/';
end
$$;

revoke all on function private.push_event_url(text, uuid, date, uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ kick and resend

create or replace function private.push_kick(p_event uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_settings private.push_settings;
  v_event private.push_events;
  v_url text;
  v_secret text;
  v_request bigint;
begin
  select * into v_settings from private.push_settings where id;
  if v_settings.id is null or not v_settings.enabled then return 'off'; end if;
  select * into v_event from private.push_events where id = p_event;
  if v_event.id is null then return 'off'; end if;
  if v_event.sent_at is not null or v_event.error is not null then return 'idle'; end if;
  if not private.push_kind_enabled(v_event.kind) then return 'off'; end if;
  if not exists (select 1 from public.push_subscriptions s where s.member_id = v_event.member_id and s.general) then return 'idle'; end if;
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return 'unavailable';
  end if;
  v_url := v_settings.function_url;
  if v_url is null then
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
      into v_url using 'push_function_url';
  end if;
  if nullif(btrim(v_url), '') is null then return 'off'; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_webhook_secret';
  if nullif(btrim(v_secret), '') is null then return 'unavailable'; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 12000)'
    into v_request
    using v_url,
          jsonb_build_object('event_id', p_event),
          jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', btrim(v_secret));
  return 'sent';
end
$$;

revoke all on function private.push_kick(uuid) from public, anon, authenticated;

create or replace function private.push_events_dispatch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.push_kick(new.id);
  exception when others then
    raise warning 'push_events_dispatch: event % not kicked: %', new.id, sqlerrm;
  end;
  return null;
end
$$;

revoke all on function private.push_events_dispatch() from public, anon, authenticated;

create trigger push_events_dispatch
  after insert on private.push_events
  for each row execute function private.push_events_dispatch();

-- Minute safety net: re-kick events whose first hand-off did not get through, at most five attempts.
create or replace function private.push_events_resend()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.push_events_resend() from public, anon, authenticated;

create or replace function public.purge_push_events()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  delete from private.push_events where created_at < now() - interval '7 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$$;

comment on function public.purge_push_events() is
  'Deletes push outbox rows older than seven days; run daily by pg_cron (purge-push-events). Not callable by members.';

revoke all on function public.purge_push_events() from public, anon, authenticated;

-- ------------------------------------------------------------------ daily goal scheduler

create or replace function private.push_goal_reminder_tick(p_at timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member record;
  v_count integer := 0;
  v_goal integer;
begin
  if not private.push_kind_enabled('reading_goal') then return 0; end if;
  for v_member in
    select p.member_id, p.goal_reminder_time, p.quiet_start, p.quiet_end,
           (p_at at time zone p.timezone) as local_ts
      from public.notification_prefs p
      join public.reading_goals g on g.member_id = p.member_id and g.daily_pages is not null
      join pg_timezone_names tz on tz.name = p.timezone
     where p.reading_goal is true
       and p.timezone is not null
       and exists (select 1 from public.push_subscriptions s where s.member_id = p.member_id and s.general)
  loop
    continue when v_member.local_ts::time < v_member.goal_reminder_time;
    continue when private.push_quiet_at(v_member.local_ts::time, v_member.quiet_start, v_member.quiet_end);
    continue when exists (
      select 1 from private.push_events e
       where e.member_id = v_member.member_id and e.kind = 'reading_goal'
         and e.dedupe_key = v_member.local_ts::date::text
    );
    select g.daily_pages into v_goal from public.reading_goals g where g.member_id = v_member.member_id;
    if v_goal is null or private.reading_pages_on(v_member.member_id, v_member.local_ts::date) >= v_goal then
      continue;
    end if;
    begin
      if private.push_enqueue(
        v_member.member_id, 'reading_goal', null, null, v_member.local_ts::date, v_member.local_ts::date::text, p_at
      ) then
        v_count := v_count + 1;
      end if;
    exception when others then
      raise warning 'push goal tick: % skipped: %', v_member.member_id, sqlerrm;
    end;
  end loop;
  return v_count;
end
$$;

comment on function private.push_goal_reminder_tick(timestamptz) is
  'Enqueues one reading_goal event per member and local date when the member has a daily goal, a timezone, a '
  'subscription, the reading_goal switch on, the local clock is at or past the reminder time outside quiet hours, '
  'and today''s logged pages are below the goal. pg_cron runs it every minute; p_at is for tests.';

revoke all on function private.push_goal_reminder_tick(timestamptz) from public, anon, authenticated;

-- ------------------------------------------------------------------ service-role RPCs for the function

create or replace function public.push_event_claim(p_event uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = 'pg_catalog, private'
as $$
declare
  v_token uuid;
begin
  update private.push_events
     set claimed_at = now(), attempts = attempts + 1, claim_token = gen_random_uuid()
   where id = p_event and sent_at is null and error is null
     and attempts < 5
     and (claimed_at is null or claimed_at < now() - interval '5 minutes')
     and created_at > now() - interval '15 minutes'
  returning claim_token into v_token;
  return v_token;
end
$$;

comment on function public.push_event_claim(uuid) is
  'For the push Edge Function (service role only): leases one unsent event for five minutes, counts the attempt and '
  'returns a fresh claim token (null when already handled, claimed by another sender, or at five attempts). The token '
  'fences release/delivered so a slow or duplicate sender cannot clear or overwrite a newer lease.';

revoke all on function public.push_event_claim(uuid) from public, anon, authenticated;
grant execute on function public.push_event_claim(uuid) to service_role;

-- How long a reading-goal push may wait at the push service: until the next quiet-hours start (or local midnight
-- when quiet hours are empty), capped at two hours, at least a minute. A reminder cannot surface after quiet hours.
create or replace function private.push_goal_ttl_seconds(p_member uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_quiet_start time;
  v_quiet_end time;
  v_local timestamp;
  v_target timestamp;
  v_seconds integer;
begin
  select n.timezone, n.quiet_start, n.quiet_end into v_tz, v_quiet_start, v_quiet_end
    from public.notification_prefs n where n.member_id = p_member;
  if v_tz is null or not exists (select 1 from pg_timezone_names tz where tz.name = v_tz) then
    return 7200;
  end if;
  v_local := now() at time zone v_tz;
  if v_quiet_start = v_quiet_end then
    v_target := v_local::date + interval '1 day';
  else
    v_target := v_local::date + v_quiet_start;
    if v_target <= v_local then v_target := v_target + interval '1 day'; end if;
  end if;
  v_seconds := floor(extract(epoch from (v_target - v_local)))::integer;
  return least(7200, greatest(60, v_seconds));
end
$$;

revoke all on function private.push_goal_ttl_seconds(uuid) from public, anon, authenticated;

create or replace function public.push_event_delivery(p_event uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'id', e.id,
    'kind', e.kind,
    'member_id', e.member_id,
    'subject_id', e.subject_id,
    'subject_date', e.subject_date,
    'wanted', private.push_wanted(e.member_id, e.actor_id, e.kind, e.subject_id, e.subject_date, now()),
    'actor_first_name', left(nullif((regexp_split_to_array(btrim(coalesce(private.member_name(e.actor_id), '')), '\s+'))[1], ''), 40),
    'url', private.push_event_url(e.kind, e.subject_id, e.subject_date, e.member_id),
    'ttl_seconds', case when e.kind = 'reading_goal' then private.push_goal_ttl_seconds(e.member_id) else 86400 end,
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'locale', s.locale)
                        order by s.created_at, s.id)
        from public.push_subscriptions s where s.member_id = e.member_id and s.general
    ), '[]'::jsonb)
  )
  from private.push_events e
  where e.id = p_event and e.sent_at is null and e.error is null
$$;

comment on function public.push_event_delivery(uuid) is
  'For the push Edge Function (service role only): one event as it is to be sent now: kind, url, ttl seconds, whether '
  'the rules still allow it, the actor''s first name only, and the recipient''s general-opt-in subscriptions. Null for '
  'unknown or handled events.';

revoke all on function public.push_event_delivery(uuid) from public, anon, authenticated;
grant execute on function public.push_event_delivery(uuid) to service_role;

create or replace function public.push_event_release(p_event uuid, p_token uuid, p_gone uuid[] default '{}')
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, private
as $$
declare
  v_updated integer := 0;
begin
  update private.push_events
     set claimed_at = null, claim_token = null
   where id = p_event and claim_token = p_token and sent_at is null and error is null;
  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
  end if;
end
$$;

revoke all on function public.push_event_release(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.push_event_release(uuid, uuid, uuid[]) to service_role;

create or replace function public.push_event_delivered(p_event uuid, p_token uuid, p_error text default null, p_gone uuid[] default '{}')
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, private
as $$
declare
  v_updated integer := 0;
begin
  update private.push_events
     set sent_at = case when p_error is null then now() else sent_at end,
         error = case when p_error is null then error else left(p_error, 500) end,
         claimed_at = null,
         claim_token = null
   where id = p_event and claim_token = p_token and sent_at is null and error is null;
  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
  end if;
end
$$;

comment on function public.push_event_delivered(uuid, uuid, text, uuid[]) is
  'For the push Edge Function (service role only): marks the event sent (or failed with a reason) when the claim token '
  'is still current, and forgets the subscriptions the push service answered 404/410 for. A stale token is a no-op.';

revoke all on function public.push_event_delivered(uuid, uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.push_event_delivered(uuid, uuid, text, uuid[]) to service_role;

-- ------------------------------------------------------------------ producer triggers

create or replace function private.push_follows()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.push_follows() from public, anon, authenticated;

create trigger follows_push
  after insert or update of accepted_at, declined_at on public.follows
  for each row execute function private.push_follows();

create or replace function private.push_likes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.push_likes() from public, anon, authenticated;

create trigger likes_push
  after insert on public.likes
  for each row execute function private.push_likes();

create or replace function private.push_note_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.push_note_replies() from public, anon, authenticated;

create trigger room_messages_push
  after insert on public.room_messages
  for each row execute function private.push_note_replies();

create or replace function private.push_buddy_invites()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.push_buddy_invites() from public, anon, authenticated;

create trigger buddy_read_members_push
  after insert on public.buddy_read_members
  for each row execute function private.push_buddy_invites();

create or replace function private.push_buddy_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.push_buddy_replies() from public, anon, authenticated;

create trigger buddy_messages_push
  after insert on public.buddy_messages
  for each row execute function private.push_buddy_replies();

-- ------------------------------------------------------------------ pg_cron

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule('push-events-resend', '* * * * *', 'select private.push_events_resend()');
    exception when others then
      raise warning 'push-events-resend could not be scheduled (%): retries rely on the per-event kick only', sqlerrm;
    end;
    begin
      perform cron.schedule('push-goal-reminder', '* * * * *', 'select private.push_goal_reminder_tick()');
    exception when others then
      raise warning 'push-goal-reminder could not be scheduled (%): daily reading-goal reminders are off', sqlerrm;
    end;
    begin
      perform cron.schedule('purge-push-events', '23 3 * * *', 'select public.purge_push_events()');
    exception when others then
      raise warning 'purge-push-events could not be scheduled (%): push events are not purged', sqlerrm;
    end;
  else
    raise warning 'pg_cron is not here: push event retries, goal reminders and purge are not scheduled (docs/OPERATIONS.md, Push notifications)';
  end if;
end
$$;
