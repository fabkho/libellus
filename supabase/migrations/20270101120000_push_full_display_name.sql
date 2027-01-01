-- Push notifications: deliver the actor's full display name instead of only its first whitespace token.
-- Additive only: replaces one read-only security-definer RPC's body and comment; same signature, same wire
-- field name `actor_first_name` (kept for rolling-deploy compatibility), same grants; no table or row changes.
-- The name is read at send time from auth.users metadata via private.member_name(uuid).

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
    'actor_first_name', nullif(btrim(left(btrim(regexp_replace(coalesce(private.member_name(e.actor_id), ''), '\s+', ' ', 'g')), 80)), ''),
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
  'the rules still allow it, the actor''s full display name (trimmed, collapsed whitespace, at most 80 characters; '
  'wire field actor_first_name kept for compatibility), and the recipient''s general-opt-in subscriptions. Null for '
  'unknown or handled events.';

revoke all on function public.push_event_delivery(uuid) from public, anon, authenticated;
grant execute on function public.push_event_delivery(uuid) to service_role;
