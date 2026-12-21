create table private.feedback_linear_settings (
  enabled boolean default true not null,
  function_url text,
  id boolean default true not null,
  include_reports boolean default false not null,
  last_kick_at timestamp with time zone,
  min_interval interval default '00:01:00'::interval not null
);

-- constraints
alter table private.feedback_linear_settings add constraint feedback_linear_settings_function_url_check CHECK ((function_url ~ '^https?://[^[:space:]]+$'::text));
alter table private.feedback_linear_settings add constraint feedback_linear_settings_id_check CHECK (id);
alter table private.feedback_linear_settings add constraint feedback_linear_settings_min_interval_check CHECK ((min_interval >= '00:00:00'::interval));
alter table private.feedback_linear_settings add constraint feedback_linear_settings_pkey PRIMARY KEY (id);

-- row level security
alter table private.feedback_linear_settings enable row level security;

-- no grants to anon, authenticated, service_role, public
