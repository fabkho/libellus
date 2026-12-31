create table private.push_events (
  actor_id uuid,
  attempts integer default 0 not null,
  claim_token uuid,
  claimed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  dedupe_key text not null,
  error text,
  id uuid default gen_random_uuid() not null,
  kind text not null,
  member_id uuid not null,
  sent_at timestamp with time zone,
  subject_date date,
  subject_id uuid
);

-- constraints
alter table private.push_events add constraint push_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table private.push_events add constraint push_events_attempts_check CHECK ((attempts >= 0));
alter table private.push_events add constraint push_events_dedupe_key_check CHECK (((char_length(dedupe_key) >= 1) AND (char_length(dedupe_key) <= 200)));
alter table private.push_events add constraint push_events_error_check CHECK (((error IS NULL) OR (char_length(error) <= 500)));
alter table private.push_events add constraint push_events_kind_check CHECK ((kind = ANY (ARRAY['follow_request'::text, 'follow_accepted'::text, 'like'::text, 'note_reply'::text, 'buddy_invite'::text, 'buddy_reply'::text, 'reading_goal'::text])));
alter table private.push_events add constraint push_events_member_id_fkey FOREIGN KEY (member_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table private.push_events add constraint push_events_member_id_kind_dedupe_key_key UNIQUE (member_id, kind, dedupe_key);
alter table private.push_events add constraint push_events_pkey PRIMARY KEY (id);

-- indexes
CREATE INDEX push_events_created ON private.push_events USING btree (created_at);
CREATE INDEX push_events_member ON private.push_events USING btree (member_id, created_at DESC);
CREATE INDEX push_events_unsent ON private.push_events USING btree (created_at) WHERE ((sent_at IS NULL) AND (error IS NULL));

-- row level security
-- row level security is OFF on private.push_events

-- no grants to anon, authenticated, service_role, public
