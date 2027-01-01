-- Push notifications (docs/plans/push-notifications.md): preferences defaults/validation/consent, producer triggers
-- for follows, likes, note replies and buddy invites/replies, rules rechecked at delivery, outbox dedupe and claim,
-- kick/resend/purge, the daily reading-goal tick with timezones/DST/quiet hours, and service-role-only RPCs.
--
--   supabase test db
--
-- Assertions ask about rows this test made; nothing here sends a real push.

begin;
select plan(140);

create schema if not exists tests;

insert into public.invite_codes (code, label, max_uses) values ('T-PUSH-NOTIFY', 'push notifications test', 40);

create or replace function tests.member(p_email text, p_name text)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('invite_code', 'T-PUSH-NOTIFY', 'name', p_name), now(), now(), now());
  return v_id;
end;
$$;

create or replace function tests.act_as(p_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.reset_role()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  reset role;
end;
$$;

-- A member's device, saved through the member RPC as her.
create or replace function tests.subscribe(p_member uuid, p_name text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_member, 'role', 'authenticated')::text, true);
  perform public.save_push_subscription(
    'https://push.example.test/' || p_name || '-' || p_member::text,
    repeat('B', 87), repeat('a', 22), 'en'
  );
  perform public.enable_push_general('https://push.example.test/' || p_name || '-' || p_member::text);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- An import-only device (no general opt-in): save_push_subscription alone leaves general false.
create or replace function tests.subscribe_import(p_member uuid, p_name text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_member, 'role', 'authenticated')::text, true);
  perform public.save_push_subscription(
    'https://push.example.test/' || p_name || '-' || p_member::text,
    repeat('B', 87), repeat('a', 22), 'en'
  );
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- An explicit general opt-in row (timezone UTC) for fixture members, past the validation RPC except in the RPC tests.
create or replace function tests.prefs(p_member uuid)
returns void language sql security definer set search_path = pg_catalog, public as $$
  insert into public.notification_prefs (member_id, timezone) values (p_member, 'UTC')
  on conflict (member_id) do nothing
$$;

create or replace function tests.events(p_member uuid, p_kind text)
returns integer language sql security definer set search_path = pg_catalog, private as $$
  select count(*)::integer from private.push_events where member_id = p_member and kind = p_kind
$$;

create or replace function tests.last_event(p_member uuid, p_kind text)
returns private.push_events language sql security definer set search_path = pg_catalog, private as $$
  select e from private.push_events e where e.member_id = p_member and e.kind = p_kind
   order by e.created_at desc, e.id desc limit 1
$$;

create or replace function tests.follows(p_follower uuid, p_followee uuid, p_accepted boolean)
returns void language sql security definer set search_path = pg_catalog, public as $$
  insert into public.follows (follower_id, followee_id, accepted_at) values (p_follower, p_followee, case when p_accepted then now() end)
  on conflict (follower_id, followee_id) do update set accepted_at = excluded.accepted_at, declined_at = null
$$;

create or replace function tests.block(p_blocker uuid, p_blocked uuid)
returns void language sql security definer set search_path = pg_catalog, public as $$
  insert into public.blocks (blocker_id, blocked_id) values (p_blocker, p_blocked) on conflict do nothing
$$;

create or replace function tests.unblock(p_blocker uuid, p_blocked uuid)
returns void language sql security definer set search_path = pg_catalog, public as $$
  delete from public.blocks where blocker_id = p_blocker and blocked_id = p_blocked
$$;

create or replace function tests.finish_book(p_member uuid, p_title text, p_work text)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_entry public.library_entries;
  v_session uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_member, 'role', 'authenticated')::text, true);
  v_entry := public.add_to_library(
    jsonb_build_object(
      'title', p_title, 'authors', jsonb_build_array('An Author'), 'source', 'apple',
      'apple_id', (9700000000 + floor(random() * 99999999))::bigint::text,
      'openlibrary_work_key', p_work
    ),
    'reading', current_date - 2
  );
  perform public.finish_reading(v_entry.id, current_date - 1);
  select id into v_session from public.reading_sessions where entry_id = v_entry.id and outcome = 'finished' limit 1;
  perform set_config('request.jwt.claims', '', true);
  return v_session;
end;
$$;

create or replace function tests.entry_of_session(p_session uuid)
returns uuid language sql security definer set search_path = pg_catalog, public as $$
  select entry_id from public.reading_sessions where id = p_session
$$;

grant usage on schema tests to authenticated, service_role;
grant execute on all functions in schema tests to authenticated, service_role;

select tests.member('ana@push-notify.pgtap.test', 'Ana Lind') as ana \gset
select tests.member('bea@push-notify.pgtap.test', 'Mr. Wasgehtsiedasan') as bea \gset
select tests.member('cleo@push-notify.pgtap.test', 'Cleo') as cleo \gset
select tests.member('dora@push-notify.pgtap.test', 'Dora') as dora \gset
select tests.member('eva@push-notify.pgtap.test', 'Eva') as eva \gset
select tests.member('fay@push-notify.pgtap.test', 'Fay') as fay \gset
select tests.member('multi@push-notify.pgtap.test', E'  Bea \n  Smith  ') as multi \gset
select tests.member('blank@push-notify.pgtap.test', '   ') as blank \gset
select tests.member('null@push-notify.pgtap.test', null) as nullname \gset
select tests.member('long@push-notify.pgtap.test', repeat('Long ', 20)) as long \gset

delete from vault.secrets where name in ('push_function_url', 'push_webhook_secret');

-- ---------------------------------------------------------------- roles and grants

select ok((select relrowsecurity from pg_class where oid = 'public.notification_prefs'::regclass), 'RLS is on notification_prefs');
select ok(not has_table_privilege('authenticated', 'public.notification_prefs', 'select'), 'members read no preferences row directly');
select ok(not has_table_privilege('authenticated', 'private.push_events', 'select'), 'nor push_events');
select ok(not has_function_privilege('authenticated', 'public.push_event_delivery(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.push_event_claim(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.push_event_delivered(uuid, uuid, text, uuid[])', 'execute'),
  'nor the sender RPCs');
select ok(has_function_privilege('service_role', 'public.push_event_delivery(uuid)', 'execute')
       and has_function_privilege('service_role', 'public.push_event_claim(uuid)', 'execute')
       and has_function_privilege('service_role', 'public.push_event_delivered(uuid, uuid, text, uuid[])', 'execute'),
  'the function (service role) can call them');

-- ---------------------------------------------------------------- preferences

select tests.act_as(:'ana');
select is((public.get_notification_prefs() ->> 'configured')::boolean, false, 'no row yet: configured is false (import-only subscriber)');
select is(public.get_notification_prefs() ->> 'goal_reminder_time', '19:00', 'defaults are shown while unconfigured');
select is(public.get_notification_prefs() ->> 'quiet_start', '21:00', 'quiet start default');
select is(public.get_notification_prefs() ->> 'quiet_end', '08:00', 'quiet end default');
select tests.reset_role();
select is((select count(*)::int from public.notification_prefs where member_id = :'ana'), 0, 'nothing was created by reading preferences');
select tests.act_as(:'ana');
select throws_ok($$ select public.set_notification_prefs(p_timezone => 'Not/AZone') $$, '22023', 'notification_timezone_invalid', 'an invalid IANA timezone is refused');
select throws_ok($$ select public.set_notification_prefs(p_goal_reminder_time => '22:00') $$, '22023', 'notification_quiet_overlap', 'a reminder inside quiet hours is refused');
select is((public.set_notification_prefs(p_timezone => 'Europe/Berlin') ->> 'configured')::boolean, true, 'first save creates the opt-in row');
select tests.reset_role();
select is((select row(follow_requests, follow_accepted, likes, note_replies, buddy_invites, buddy_replies, reading_goal)::text from public.notification_prefs where member_id = :'ana'), '(t,t,t,t,t,t,t)', 'all categories default on for a new opt-in');
select tests.act_as(:'ana');
select is((public.get_notification_prefs() ->> 'timezone'), 'Europe/Berlin', 'the timezone is stored');
select is((public.get_notification_prefs() ->> 'has_daily_goal')::boolean, false, 'no daily goal yet');
select is((public.set_notification_prefs(p_likes => false) ->> 'likes')::boolean, false, 'a nullable patch turns one category off');
select is((public.get_notification_prefs() ->> 'follow_requests')::boolean, true, 'others stay on');
select is((public.set_notification_prefs(p_goal_reminder_time => '18:30', p_quiet_start => '20:00', p_quiet_end => '07:00') ->> 'goal_reminder_time'), '18:30', 'time and quiet hours can be changed');
select throws_ok($$ select public.set_notification_prefs(p_goal_reminder_time => '22:00') $$, '22023', 'notification_quiet_overlap', 'outside quiet hours still validates against the merged row');
select ok(public.save_push_timezone('America/New_York'), 'resync updates an existing row''s timezone');
select is((public.get_notification_prefs() ->> 'timezone'), 'America/New_York', 'to the new zone');
select tests.reset_role();

select tests.act_as(:'bea');
select is(public.save_push_timezone('Europe/Berlin'), false, 'resync for an import-only member creates no prefs row');
select tests.reset_role();
select is((select count(*)::int from public.notification_prefs where member_id = :'bea'), 0, 'consent: no row is still no general opt-in');
select tests.reset_role();

-- ---------------------------------------------------------------- consent and push_wanted

-- Bea has a device but no prefs row; Ana has prefs and a device. Bea follows Ana (private request) after Ana turns private.
select tests.subscribe(:'bea', 'bea');
select tests.subscribe(:'ana', 'ana');
-- Cleo is an import-only subscriber (no prefs row); Bea asks to follow private Cleo. Nothing is enqueued.
select tests.subscribe(:'cleo', 'cleo');
select tests.act_as(:'cleo'); select public.set_private(true); select tests.reset_role();
update private.push_settings set enabled = true where id;
select ok(private.push_kind_enabled('follow_request'), 'owner can enable push');
select tests.follows(:'bea', :'cleo', false);
select is(tests.events(:'cleo', 'follow_request'), 0, 'import-only subscriber (no prefs row) gets no social push');
select ok(not private.push_wanted(:'cleo', :'bea', 'follow_request'), 'the rule refuses without a prefs row');

-- A device with a prefs row but only an import-style subscription (general false) gets no general push until opted in.
select tests.member('hana@push-notify.pgtap.test', 'Hana') as hana \gset
select tests.subscribe_import(:'hana', 'hana');
select tests.prefs(:'hana');
select tests.follows(:'bea', :'hana', false);
select is(tests.events(:'hana', 'follow_request'), 0, 'an import-only device gets no general push even with preferences');
select ok(not private.push_wanted(:'hana', :'bea', 'follow_request'), 'general rules require an endpoint opted in from Settings');
select tests.act_as(:'hana'); select ok(public.enable_push_general('https://push.example.test/hana-' || :'hana'::text), 'the member can opt this endpoint in');
select tests.reset_role();
select ok(private.push_wanted(:'hana', :'bea', 'follow_request'), 'after the explicit opt-in the rule allows it');
select is(tests.events(:'hana', 'follow_request'), 0, 'the earlier request was not queued while the device was import-only');
delete from public.follows where follower_id = :'bea' and followee_id = :'hana';
select tests.follows(:'bea', :'hana', false);
select is(tests.events(:'hana', 'follow_request'), 1, 'a new request after the opt-in is queued');
select tests.act_as(:'hana'); select public.save_push_subscription('https://push.example.test/hana-' || :'hana'::text, repeat('C', 87), repeat('c', 22), 'en'); select tests.reset_role();
select ok((select general from public.push_subscriptions where member_id = :'hana'), 'saving the same browser keeps the general opt-in');
select tests.act_as(:'bea'); select public.save_push_subscription('https://push.example.test/hana-' || :'hana'::text, repeat('C', 87), repeat('c', 22), 'en'); select tests.reset_role();
select ok(not (select general from public.push_subscriptions where member_id = :'bea' and endpoint = 'https://push.example.test/hana-' || :'hana'::text), 'another member taking over the browser starts without the general opt-in');

-- ---------------------------------------------------------------- follow request + accepted

select tests.subscribe(:'dora', 'dora');
select tests.prefs(:'dora');
select tests.act_as(:'dora'); select public.set_private(true); select tests.reset_role();
select tests.follows(:'eva', :'dora', false);
select is(tests.events(:'dora', 'follow_request'), 1, 'a pending follow request enqueues one follow_request');
select is((tests.last_event(:'dora', 'follow_request')).actor_id, :'eva'::uuid, 'actor is the follower');
select ok(not private.push_wanted(:'eva', :'dora', 'follow_request'), 'not for the requester');
select tests.block(:'dora', :'eva');
select ok(not private.push_wanted(:'dora', :'eva', 'follow_request'), 'a block suppresses the pending request');
select tests.unblock(:'dora', :'eva');
select tests.reset_role();
-- A public accepted follow is no request and no accepted-request notification.
select tests.follows(:'bea', :'ana', true);
select is(tests.events(:'ana', 'follow_accepted'), 0, 'an auto-accepted public follow notifies nobody');
-- Accepting Eva's request notifies Eva (who has a device and opt-in), not Dora.
select tests.subscribe(:'eva', 'eva');
select tests.prefs(:'eva');
update public.follows set accepted_at = now() where follower_id = :'eva' and followee_id = :'dora';
select is(tests.events(:'eva', 'follow_accepted'), 1, 'accepting a pending request notifies the requester');
select is((tests.last_event(:'eva', 'follow_accepted')).actor_id, :'dora'::uuid, 'with the accepter as actor');
select is(tests.events(:'dora', 'follow_accepted'), 0, 'not the accepter');
select is(tests.events(:'dora', 'follow_request'), 1, 'no second request event');
-- Declining before delivery suppresses the pending request at delivery.
select tests.follows(:'fay', :'eva', false);
select is(tests.events(:'eva', 'follow_request'), 1, 'Fay''s request reaches Eva');
update public.follows set declined_at = now() where follower_id = :'fay' and followee_id = :'eva';
select ok(not private.push_wanted(:'eva', :'fay', 'follow_request'), 'a declined request is no longer wanted at send time');

-- ---------------------------------------------------------------- like on a finished read

select tests.finish_book(:'ana', 'Like Book', 'OL7778001W') as like_session \gset
update public.notification_prefs set likes = true, timezone = 'UTC', quiet_start = '21:00', quiet_end = '08:00', goal_reminder_time = '19:00' where member_id = :'ana';
insert into public.likes (member_id, session_id) values (:'bea', :'like_session');
select is(tests.events(:'ana', 'like'), 1, 'a like on a finished read notifies its owner');
select is((tests.last_event(:'ana', 'like')).subject_id, :'like_session'::uuid, 'the event names the finished session');
select is((tests.last_event(:'ana', 'like')).actor_id, :'bea'::uuid, 'and the liker as actor');
insert into public.likes (member_id, session_id) values (:'ana', :'like_session') on conflict do nothing;
select is(tests.events(:'ana', 'like'), 1, 'a self like is never a second notification');
update public.notification_prefs set likes = false where member_id = :'ana';
select ok(not private.push_wanted(:'ana', :'bea', 'like', :'like_session'), 'turning likes off suppresses it');
update public.notification_prefs set likes = true where member_id = :'ana';
update public.library_entries set hidden = true where id = tests.entry_of_session(:'like_session');
select ok(not private.push_wanted(:'ana', :'bea', 'like', :'like_session'), 'a hidden finished read suppresses it');
update public.library_entries set hidden = false where id = tests.entry_of_session(:'like_session');
select tests.act_as(:'ana'); select public.set_social_sections('{"finished": false}'::jsonb); select tests.reset_role();
select ok(not private.push_wanted(:'ana', :'bea', 'like', :'like_session'), 'show_finished off suppresses it');
select tests.act_as(:'ana'); select public.set_social_sections('{"finished": true}'::jsonb); select tests.reset_role();
select tests.block(:'bea', :'ana');
select ok(not private.push_wanted(:'ana', :'bea', 'like', :'like_session'), 'a block suppresses the like at send time');
select tests.unblock(:'bea', :'ana');
delete from public.likes where member_id = :'bea' and session_id = :'like_session';
select ok(not private.push_wanted(:'ana', :'bea', 'like', :'like_session'), 'an unlike before delivery suppresses it');
insert into public.likes (member_id, session_id) values (:'bea', :'like_session');
select is(tests.events(:'ana', 'like'), 1, 'unlike and like again is deduped to one event per liker and read');

-- ---------------------------------------------------------------- note replies

select tests.finish_book(:'ana', 'Note Book', 'OL7778002W') as note_session \gset
select book_id as note_book from public.library_entries where id = tests.entry_of_session(:'note_session') \gset
select tests.follows(:'ana', :'bea', true);
select tests.follows(:'bea', :'ana', true);
select tests.act_as(:'ana'); select public.set_book_chapters(:'note_book', 2); select tests.reset_role();
select id as note_room from public.rooms where book_id = :'note_book' and kind = 'notes' \gset
select id as note_section from public.room_sections where room_id = :'note_room' and position = 1 \gset
insert into public.room_messages (room_id, section_id, author_id, client_id, body, visibility)
values (:'note_room', :'note_section', :'ana', gen_random_uuid(), 'parent note body secret', 'friends') returning id as parent_note \gset
insert into public.room_messages (room_id, section_id, author_id, client_id, body, visibility, reply_to)
values (:'note_room', :'note_section', :'bea', gen_random_uuid(), 'reply text secret', 'friends', :'parent_note') returning id as note_reply \gset
select is(tests.events(:'ana', 'note_reply'), 1, 'a reply to my note notifies me');
select is((tests.last_event(:'ana', 'note_reply')).subject_id, :'note_reply'::uuid, 'the event names the reply');
select ok(not private.push_wanted(:'bea', :'ana', 'note_reply', :'note_reply'), 'never the replier');
insert into public.room_messages (room_id, section_id, author_id, client_id, body, visibility, reply_to)
values (:'note_room', :'note_section', :'bea', gen_random_uuid(), 'second reply', 'private', :'parent_note') returning id as private_reply \gset
select is(tests.events(:'ana', 'note_reply'), 1, 'a private reply the author cannot see is not pushed');
insert into public.room_messages (room_id, section_id, author_id, client_id, body, visibility, reply_to)
values (:'note_room', :'note_section', :'bea', gen_random_uuid(), 'second public reply', 'friends', :'parent_note') returning id as second_reply \gset
select is(tests.events(:'ana', 'note_reply'), 1, 'at most one note_reply per note and hour');
select tests.block(:'bea', :'ana');
select ok(not private.push_wanted(:'ana', :'bea', 'note_reply', :'second_reply'), 'a block suppresses note replies');
select tests.unblock(:'bea', :'ana');
update public.room_messages set deleted_at = now(), body = '' where id = :'second_reply';
select ok(not private.push_wanted(:'ana', :'bea', 'note_reply', :'second_reply'), 'a deleted reply suppresses it');

-- ---------------------------------------------------------------- buddy invite + buddy reply

select tests.follows(:'ana', :'dora', true);
select tests.act_as(:'ana');
select public.create_buddy_read(:'note_book', gen_random_uuid(), '[{"kind":"part","label":"Section 1","to_fraction":0.5},{"kind":"end","label":"The whole book","to_fraction":1}]'::jsonb, array[:'dora']::uuid[]) as buddy_made \gset
select tests.reset_role();
select (:'buddy_made'::jsonb ->> 'id') as buddy_read \gset
select is(tests.events(:'dora', 'buddy_invite'), 1, 'a buddy-read invitation notifies the invitee');
select is((tests.last_event(:'dora', 'buddy_invite')).subject_id, :'buddy_read'::uuid, 'with the read as subject');
select tests.block(:'dora', :'ana');
select ok(not private.push_wanted(:'dora', :'ana', 'buddy_invite', :'buddy_read'), 'a block suppresses the invitation');
select tests.unblock(:'dora', :'ana');
select tests.act_as(:'dora'); select public.answer_buddy_invite(:'buddy_read', true); select tests.reset_role();
select ok(not private.push_wanted(:'dora', :'ana', 'buddy_invite', :'buddy_read'), 'an answered invitation is no longer wanted');
select id as buddy_section from public.buddy_read_sections where buddy_read_id = :'buddy_read' order by position limit 1 \gset
select tests.act_as(:'dora');
select (public.post_buddy_message(:'buddy_read', :'buddy_section', gen_random_uuid(), 'text', 'first buddy message secret', null) ->> 'id') as buddy_msg \gset
select tests.reset_role();
select tests.act_as(:'ana');
select (public.post_buddy_message(:'buddy_read', :'buddy_section', gen_random_uuid(), 'text', 'a direct reply secret', :'buddy_msg') ->> 'id') as buddy_reply_id \gset
select tests.reset_role();
select is(tests.events(:'dora', 'buddy_reply'), 1, 'a direct reply in a buddy read notifies the parent author');
select is((tests.last_event(:'dora', 'buddy_reply')).subject_id, :'buddy_reply_id'::uuid, 'the event names the reply');
select ok(private.push_wanted(:'dora', :'ana', 'buddy_reply', :'buddy_reply_id'), 'while the buddy reply exists it is wanted');
update public.buddy_messages set deleted_at = now(), body = '' where id = :'buddy_reply_id';
select ok(not private.push_wanted(:'dora', :'ana', 'buddy_reply', :'buddy_reply_id'), 'the deleted buddy reply is suppressed');
select is(private.push_event_url('note_reply', :'second_reply', null, :'ana'), '/notes/' || :'note_book' || '/1', 'the note reply tap opens its book chapter');
select is(private.push_event_url('buddy_invite', :'buddy_read', null, :'dora'), '/friends', 'the buddy invite tap opens Friends, where the invitation waits');

-- ---------------------------------------------------------------- daily reading goal

select tests.subscribe(:'fay', 'fay');
select tests.prefs(:'fay');
update public.notification_prefs set timezone = 'UTC', goal_reminder_time = '19:00', quiet_start = '21:00', quiet_end = '08:00', reading_goal = true where member_id = :'fay';
select tests.finish_book(:'fay', 'Goal Book', 'OL7778003W') as goal_session \gset
insert into public.reading_goals (member_id, daily_pages) values (:'fay', 10);
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages)
values (:'goal_session', date '2026-06-15', 0, 5, 5) on conflict do nothing;
select is(private.push_goal_reminder_tick(timestamptz '2026-06-15 18:59:00+00'), 0, 'before the reminder time nothing is queued');
select is(private.push_goal_reminder_tick(timestamptz '2026-06-15 19:00:00+00'), 1, 'at the local reminder time an unmet daily goal gets one event');
select is((tests.last_event(:'fay', 'reading_goal')).subject_date, date '2026-06-15', 'the event carries the local date');
select is(private.push_goal_reminder_tick(timestamptz '2026-06-15 19:15:00+00'), 0, 'a second tick the same local day queues nothing');
select is(private.push_goal_reminder_tick(timestamptz '2026-06-16 19:00:00+00'), 1, 'the next local day queues a fresh reminder');
select is(tests.events(:'fay', 'reading_goal'), 2, 'two events for two local dates');
insert into public.reading_progress_days (session_id, day, start_page, end_page, logged_pages)
values (:'goal_session', date '2026-06-17', 0, 10, 10) on conflict do nothing;
select is(private.push_goal_reminder_tick(timestamptz '2026-06-17 19:00:00+00'), 0, 'the goal already met skips the reminder');
update public.notification_prefs set quiet_start = '19:00', quiet_end = '20:00' where member_id = :'fay';
select is(private.push_goal_reminder_tick(timestamptz '2026-06-18 19:05:00+00'), 0, 'quiet hours skip the reminder');
update public.notification_prefs set quiet_start = '21:00', quiet_end = '08:00' where member_id = :'fay';
update public.reading_goals set daily_pages = null, weekly_pages = 50 where member_id = :'fay';
select is(private.push_goal_reminder_tick(timestamptz '2026-06-18 19:05:00+00'), 0, 'a weekly-only goal gets no daily reminder');
update public.reading_goals set daily_pages = 10, weekly_pages = null where member_id = :'fay';
update public.notification_prefs set timezone = null where member_id = :'fay';
select is(private.push_goal_reminder_tick(timestamptz '2026-06-18 19:05:00+00'), 0, 'a missing timezone skips the reminder instead of guessing');
update public.notification_prefs set timezone = 'UTC' where member_id = :'fay';
-- DST (Europe/Berlin: 19:00 CEST = 17:00 UTC in July, CET = 18:00 UTC in December) and a half-hour zone.
select tests.subscribe(:'eva', 'eva-goal');
select tests.prefs(:'eva');
update public.notification_prefs set timezone = 'Europe/Berlin', goal_reminder_time = '19:00', quiet_start = '22:00', quiet_end = '07:00' where member_id = :'eva';
insert into public.reading_goals (member_id, daily_pages) values (:'eva', 5) on conflict (member_id) do update set daily_pages = 5, weekly_pages = null;
select tests.finish_book(:'eva', 'Summer Book', 'OL7778004W') as eva_session \gset
select is(private.push_goal_reminder_tick(timestamptz '2026-07-01 16:59:00+00'), 0, 'Berlin summer: 18:59 local is still too early');
select is(private.push_goal_reminder_tick(timestamptz '2026-07-01 17:00:00+00'), 1, 'Berlin summer: 19:00 CEST fires');
select is(private.push_goal_reminder_tick(timestamptz '2026-12-01 17:00:00+00'), 0, 'Berlin winter: 18:00 CET is too early');
select is(private.push_goal_reminder_tick(timestamptz '2026-12-01 18:00:00+00'), 1, 'Berlin winter: 19:00 CET fires');
select tests.subscribe(:'dora', 'dora-goal');
update public.notification_prefs set timezone = 'Asia/Kolkata', goal_reminder_time = '19:00', quiet_start = '22:00', quiet_end = '07:00' where member_id = :'dora';
insert into public.reading_goals (member_id, daily_pages) values (:'dora', 5) on conflict (member_id) do update set daily_pages = 5;
select is(private.push_goal_reminder_tick(timestamptz '2026-08-01 13:29:00+00'), 0, 'half-hour zone: 18:59 local does not fire yet');
select is(private.push_goal_reminder_tick(timestamptz '2026-08-01 13:30:00+00'), 1, 'half-hour zone: 19:00 local fires');

-- The skip is keyed by the member's local date, not the UTC date or a re-run of the rules.
select tests.member('hugo@push-notify.pgtap.test', 'Hugo') as hugo \gset
select tests.subscribe(:'hugo', 'hugo-goal');
select tests.prefs(:'hugo');
update public.notification_prefs set timezone = 'America/Los_Angeles', goal_reminder_time = '19:00', quiet_start = '22:00', quiet_end = '07:00' where member_id = :'hugo';
insert into public.reading_goals (member_id, daily_pages) values (:'hugo', 5);
select is(private.push_goal_reminder_tick(timestamptz '2026-09-02 02:00:00+00'), 1, 'an evening reminder uses the local date even when UTC is already the next day');
select is((tests.last_event(:'hugo', 'reading_goal')).subject_date, date '2026-09-01', 'the reading_goal event carries the local date');
select is(private.push_goal_reminder_tick(timestamptz '2026-09-02 03:00:00+00'), 0, 'a later tick the same local date skips the existing event');
select is(tests.events(:'hugo', 'reading_goal'), 1, 'no duplicate event for the local date');

-- ---------------------------------------------------------------- kick, resend, delivery, purge

delete from net.http_request_queue;
update private.push_settings set function_url = null where id;
select is(private.push_kick((tests.last_event(:'fay', 'reading_goal')).id), 'off', 'without a function address the kick is off');
update private.push_settings set function_url = 'https://example.supabase.test/functions/v1/push' where id;
delete from vault.secrets where name = 'push_webhook_secret';
select is(private.push_kick((tests.last_event(:'fay', 'reading_goal')).id), 'unavailable', 'without the Vault secret nothing is posted');
select vault.create_secret(repeat('s', 40), 'push_webhook_secret');
select id as goal_event from private.push_events where member_id = :'fay' and kind = 'reading_goal' order by created_at desc limit 1 \gset
select is(private.push_kick(:'goal_event'), 'sent', 'with address and secret the event is posted');
select is((select count(*)::int from net.http_request_queue q where convert_from(q.body, 'utf8')::jsonb = jsonb_build_object('event_id', :'goal_event')), 1, 'once, with only the event id in the body');
select is((select q.headers ->> 'x-push-secret' from net.http_request_queue q where convert_from(q.body, 'utf8')::jsonb = jsonb_build_object('event_id', :'goal_event') limit 1), repeat('s', 40), 'and the shared secret in x-push-secret');
update private.push_settings set likes = false where id;
select is(private.push_kick((tests.last_event(:'ana', 'like')).id), 'off', 'a per-kind switch off stops its kick');
update private.push_settings set likes = true where id;
update private.push_settings set enabled = false where id;
select is(private.push_kick(:'goal_event'), 'off', 'the master kill switch answers off');
update private.push_settings set enabled = true where id;
update private.push_settings set function_url = null where id;
delete from net.http_request_queue;
insert into private.push_events (member_id, kind, actor_id, dedupe_key, created_at)
values (:'ana', 'like', :'bea', 'sweep-1', now() - interval '2 minutes') returning id as sweep_event \gset
insert into private.push_events (member_id, kind, actor_id, dedupe_key, attempts, created_at)
values (:'ana', 'like', :'bea', 'exhausted-1', 5, now() - interval '2 minutes') returning id as exhausted_event \gset
insert into private.push_events (member_id, kind, actor_id, dedupe_key, created_at)
values (:'ana', 'like', :'bea', 'fresh-1', now() - interval '30 seconds') returning id as fresh_event \gset
insert into private.push_events (member_id, kind, actor_id, dedupe_key)
values (:'ana', 'like', :'multi', 'name-multi') returning id as name_multi_event \gset
insert into private.push_events (member_id, kind, actor_id, dedupe_key)
values (:'ana', 'like', :'blank', 'name-blank') returning id as name_blank_event \gset
insert into private.push_events (member_id, kind, actor_id, dedupe_key)
values (:'ana', 'like', :'nullname', 'name-null') returning id as name_null_event \gset
insert into private.push_events (member_id, kind, actor_id, dedupe_key)
values (:'ana', 'like', :'long', 'name-long') returning id as name_long_event \gset
update private.push_settings set function_url = 'https://example.supabase.test/functions/v1/push' where id;
select is(private.push_events_resend(), 1, 'the minute sweep re-kicks a due unsent event');
select is((select count(*)::int from net.http_request_queue q where convert_from(q.body, 'utf8')::jsonb = jsonb_build_object('event_id', :'sweep_event')), 1, 'the sweep posts that event');
select is((select error from private.push_events where id = :'exhausted_event'), 'attempts_exhausted', 'five attempts mark an event exhausted');
select private.push_events_resend();
select is((select count(*)::int from net.http_request_queue q where convert_from(q.body, 'utf8')::jsonb = jsonb_build_object('event_id', :'fresh_event')), 0, 'a fresh event is left to its own kick, not swept');
delete from net.http_request_queue;
-- The function's RPCs.
select tests.act_as(:'ana');
select throws_ok(format($$ select public.push_event_delivery(%L) $$, :'sweep_event'), '42501', null, 'a member cannot read an event');
select tests.reset_role();
set local role service_role;
select public.push_event_claim(:'sweep_event') as sweep_token \gset
select ok(:'sweep_token'::uuid is not null, 'the function claims an unsent event with a lease token');
select ok(public.push_event_claim(:'sweep_event') is null, 'a second claim while leased is refused');
select is((public.push_event_delivery(:'sweep_event') ->> 'actor_first_name'), 'Mr. Wasgehtsiedasan', 'delivery hands over the actor''s full display name');
select is(jsonb_array_length(public.push_event_delivery(:'sweep_event') -> 'subscriptions'), 1, 'and the recipient''s devices');
select ok(position('Mr. Wasgehtsiedasan' in public.push_event_delivery(:'sweep_event')::text) > 0 and position('@push-notify' in public.push_event_delivery(:'sweep_event')::text) = 0, 'never her email address');
select is((public.push_event_delivery(:'name_multi_event') ->> 'actor_first_name'), 'Bea Smith', 'multi-word display names are kept whole with inner whitespace and newlines collapsed');
select is((public.push_event_delivery(:'name_blank_event') ->> 'actor_first_name'), null, 'a blank display name stays absent');
select is((public.push_event_delivery(:'name_null_event') ->> 'actor_first_name'), null, 'a missing display name stays absent');
select ok(char_length(public.push_event_delivery(:'name_long_event') ->> 'actor_first_name') between 1 and 80, 'a long display name is capped at most 80 characters');
-- An expired lease can be reclaimed; the old token's release and delivered are no-ops.
select tests.reset_role();
update private.push_events set claimed_at = now() - interval '6 minutes' where id = :'sweep_event';
set local role service_role;
select public.push_event_claim(:'sweep_event') as new_token \gset
select ok(:'new_token'::uuid <> :'sweep_token'::uuid, 'an expired lease is reclaimed with a fresh token');
select public.push_event_release(:'sweep_event', :'sweep_token', '{}');
reset role;
select is((select claimed_at is not null and claim_token = :'new_token'::uuid from private.push_events where id = :'sweep_event'), true, 'a stale release does not clear the new lease');
set local role service_role;
select public.push_event_delivered(:'sweep_event', :'sweep_token', 'refused', '{}');
reset role;
select is((select sent_at is null and error is null and claim_token = :'new_token'::uuid from private.push_events where id = :'sweep_event'), true, 'a stale delivered does not mark the event');
set local role service_role;
select public.push_event_delivered(:'sweep_event', :'new_token', 'not_wanted', '{}');
reset role;
select is((select sent_at is null and error = 'not_wanted' and claim_token is null from private.push_events where id = :'sweep_event'), true, 'the current token marks the event');
-- The note reply event carries no note text; stale delivered prunes nothing.
select id as note_event from private.push_events where member_id = :'ana' and kind = 'note_reply' order by created_at desc limit 1 \gset
set local role service_role;
select public.push_event_claim(:'note_event') as note_token \gset
select ok(position('secret' in coalesce(public.push_event_delivery(:'note_event')::text, '')) = 0, 'the event payload never carries note text');
reset role;
select tests.subscribe(:'cleo', 'cleo-gone');
select id as gone_sub from public.push_subscriptions where member_id = :'cleo' order by created_at desc limit 1 \gset
set local role service_role;
select public.push_event_delivered(:'note_event', :'sweep_token', null, array[:'gone_sub']::uuid[]);
reset role;
select is((select sent_at is null from private.push_events where id = :'note_event'), true, 'a stale delivered does not mark the note event sent');
select is((select count(*)::int from public.push_subscriptions where id = :'gone_sub'), 1, 'a stale delivered prunes no subscription');
set local role service_role;
select public.push_event_delivered(:'note_event', :'note_token', null, array[:'gone_sub']::uuid[]);
reset role;
select isnt((select sent_at from private.push_events where id = :'note_event'), null, 'delivered marks the event sent');
select is((select count(*)::int from public.push_subscriptions where id = :'gone_sub'), 0, 'and deletes the gone subscription');
select is(public.push_event_delivery(:'note_event'), null, 'a handled event is not handed out again');
-- Release with the current token clears the lease; an unwanted event is marked and stops.
set local role service_role;
select public.push_event_claim(:'fresh_event') as fresh_token \gset
select public.push_event_release(:'fresh_event', :'fresh_token', '{}');
reset role;
select is((select claimed_at is null and claim_token is null from private.push_events where id = :'fresh_event'), true, 'release with the current token clears the lease for the next retry');
select tests.act_as(:'eva');
select tests.reset_role();
select tests.follows(:'fay', :'eva', false); -- no prefs row? eva has prefs; pending request event may be enqueued
set local role service_role;
select public.push_event_claim((tests.last_event(:'eva', 'follow_request')).id) as eva_token \gset
select public.push_event_delivered((tests.last_event(:'eva', 'follow_request')).id, :'eva_token', 'not_wanted', '{}');
reset role;
select is((select error from private.push_events where id = (tests.last_event(:'eva', 'follow_request')).id), 'not_wanted', 'a skipped event records its reason');
-- Purge.
insert into private.push_events (member_id, kind, dedupe_key, created_at)
values (:'fay', 'like', 'old-1', now() - interval '8 days');
select ok(public.purge_push_events() >= 1, 'purge removes events older than seven days');
select is((select count(*)::int from private.push_events where dedupe_key = 'old-1'), 0, 'the old row is gone');
select is((select count(*)::int from private.push_events where dedupe_key = 'sweep-1'), 1, 'younger rows stay');
select is((select schedule from cron.job where jobname = 'push-events-resend'), '* * * * *', 'resend runs every minute');
select is((select schedule from cron.job where jobname = 'push-goal-reminder'), '* * * * *', 'goal reminders run every minute');
select is((select schedule from cron.job where jobname = 'purge-push-events'), '23 3 * * *', 'purge daily');

-- ---------------------------------------------------------------- cascade and failure isolation

select tests.member('gina@push-notify.pgtap.test', 'Gina') as gina \gset
select tests.subscribe(:'gina', 'gina');
select tests.prefs(:'gina');
insert into private.push_events (member_id, kind, dedupe_key) values (:'gina', 'like', 'cascade-1');
delete from auth.users where id = :'gina';
select is((select count(*)::int from public.push_subscriptions where member_id = :'gina'), 0, 'devices go with the account');
select is((select count(*)::int from public.notification_prefs where member_id = :'gina'), 0, 'preferences go with the account');
select is((select count(*)::int from private.push_events where member_id = :'gina'), 0, 'events go with the account');

alter table private.push_events add constraint push_events_test_broken check (false) not valid;
insert into public.likes (member_id, session_id) values (:'bea', :'like_session') on conflict do nothing;
-- That is a no-op (row exists); a fresh like row with a new session tests the trigger failure path.
select tests.finish_book(:'bea', 'Broken Push Book', 'OL7778005W') as broken_session \gset
set local client_min_messages = error;
select lives_ok(format($$ insert into public.likes (member_id, session_id) values (%L, %L) $$, :'ana', :'broken_session'), 'a failing push enqueue never blocks the like');
alter table private.push_events drop constraint push_events_test_broken;
reset client_min_messages;
select is((select count(*)::int from public.likes where member_id = :'ana' and session_id = :'broken_session'), 1, 'the like row is there');

-- The minute sweep isolates a failing kick: later events are still attempted.
update private.push_events set claimed_at = now() where sent_at is null and error is null;
insert into private.push_events (member_id, kind, dedupe_key, created_at)
values (:'ana', 'like', 'iso-fail-1', now() - interval '3 minutes');
insert into private.push_events (member_id, kind, dedupe_key, created_at)
values (:'bea', 'like', 'iso-ok-1', now() - interval '2 minutes');
create temp table push_sweep_test_log (event uuid);
create or replace function private.push_kick(p_event uuid)
returns text
language plpgsql
as $$
begin
  if (select dedupe_key from private.push_events where id = p_event) = 'iso-fail-1' then
    raise exception 'simulated kick failure';
  end if;
  insert into push_sweep_test_log values (p_event);
  return 'sent';
end
$$;
select is(private.push_events_resend(), 1, 'the minute sweep isolates a failing kick and continues with later events');
select is((select dedupe_key from private.push_events where id = (select event from push_sweep_test_log limit 1)), 'iso-ok-1', 'the later event was attempted');
select is((select error from private.push_events where dedupe_key = 'iso-fail-1'), null, 'the failing event stays queued for the next attempt');

select * from finish();
rollback;
