create table private.invite_checks (
  caller_key text not null,
  created_at timestamp with time zone default now() not null,
  id bigint generated always as identity not null
);

-- constraints
alter table private.invite_checks add constraint invite_checks_pkey PRIMARY KEY (id);

-- indexes
CREATE INDEX invite_checks_caller_created_at ON private.invite_checks USING btree (caller_key, created_at);
CREATE INDEX invite_checks_created_at ON private.invite_checks USING btree (created_at);

-- row level security
alter table private.invite_checks enable row level security;

-- no grants to anon, authenticated, service_role, public
