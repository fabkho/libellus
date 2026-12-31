create table public.notification_prefs (
  buddy_invites boolean default true not null,
  buddy_replies boolean default true not null,
  follow_accepted boolean default true not null,
  follow_requests boolean default true not null,
  goal_reminder_time time without time zone default '19:00:00'::time without time zone not null,
  likes boolean default true not null,
  member_id uuid not null,
  note_replies boolean default true not null,
  quiet_end time without time zone default '08:00:00'::time without time zone not null,
  quiet_start time without time zone default '21:00:00'::time without time zone not null,
  reading_goal boolean default true not null,
  timezone text,
  updated_at timestamp with time zone default now() not null
);

-- constraints
alter table public.notification_prefs add constraint notification_prefs_member_id_fkey FOREIGN KEY (member_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.notification_prefs add constraint notification_prefs_pkey PRIMARY KEY (member_id);
alter table public.notification_prefs add constraint notification_prefs_timezone_check CHECK (((timezone IS NULL) OR ((char_length(btrim(timezone)) >= 1) AND (char_length(btrim(timezone)) <= 80))));

-- row level security
alter table public.notification_prefs enable row level security;

-- no grants to anon, authenticated, service_role, public
