create table private.push_settings (
  buddy_invites boolean default true not null,
  buddy_replies boolean default true not null,
  enabled boolean default false not null,
  follow_accepted boolean default true not null,
  follow_requests boolean default true not null,
  function_url text,
  id boolean default true not null,
  likes boolean default true not null,
  note_replies boolean default true not null,
  reading_goal boolean default true not null,
  updated_at timestamp with time zone default now() not null
);

-- constraints
alter table private.push_settings add constraint push_settings_function_url_check CHECK (((function_url IS NULL) OR (function_url ~ '^https?://[^[:space:]]+$'::text)));
alter table private.push_settings add constraint push_settings_id_check CHECK (id);
alter table private.push_settings add constraint push_settings_pkey PRIMARY KEY (id);

-- row level security
-- row level security is OFF on private.push_settings

-- no grants to anon, authenticated, service_role, public
