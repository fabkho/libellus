create table private.feedback_linear_queue (
  attempts integer default 0 not null,
  claimed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  feedback_deleted_at timestamp with time zone,
  feedback_id uuid,
  feedback_kind text,
  id bigint generated always as identity not null,
  last_error text,
  linear_identifier text,
  linear_issue_id text,
  linear_url text,
  next_attempt_at timestamp with time zone default now() not null,
  sent_at timestamp with time zone,
  status text default 'pending'::text not null
);

-- constraints
alter table private.feedback_linear_queue add constraint feedback_linear_queue_attempts_check CHECK ((attempts >= 0));
alter table private.feedback_linear_queue add constraint feedback_linear_queue_feedback_id_fkey FOREIGN KEY (feedback_id) REFERENCES feedback(id) ON DELETE SET NULL;
alter table private.feedback_linear_queue add constraint feedback_linear_queue_feedback_id_key UNIQUE (feedback_id);
alter table private.feedback_linear_queue add constraint feedback_linear_queue_last_error_check CHECK (((last_error IS NULL) OR (char_length(last_error) <= 500)));
alter table private.feedback_linear_queue add constraint feedback_linear_queue_pkey PRIMARY KEY (id);
alter table private.feedback_linear_queue add constraint feedback_linear_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text])));

-- indexes
CREATE INDEX feedback_linear_queue_due ON private.feedback_linear_queue USING btree (status, next_attempt_at);

-- row level security
alter table private.feedback_linear_queue enable row level security;

-- no grants to anon, authenticated, service_role, public
