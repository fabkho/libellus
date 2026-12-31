create table private.book_identity_pins (
  book_id uuid not null,
  created_at timestamp with time zone default now() not null,
  matched_by text not null,
  openlibrary_work_key text not null,
  wikidata_id text not null,
  work_id uuid not null
);

-- constraints
alter table private.book_identity_pins add constraint book_identity_pins_book_id_fkey FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE;
alter table private.book_identity_pins add constraint book_identity_pins_matched_by_check CHECK ((matched_by = ANY (ARRAY['openlibrary'::text, 'isbn'::text])));
alter table private.book_identity_pins add constraint book_identity_pins_openlibrary_work_key_check CHECK ((openlibrary_work_key ~ '^OL[1-9][0-9]{0,11}W$'::text));
alter table private.book_identity_pins add constraint book_identity_pins_pkey PRIMARY KEY (book_id);
alter table private.book_identity_pins add constraint book_identity_pins_wikidata_id_check CHECK ((wikidata_id ~ '^Q[1-9][0-9]{0,11}$'::text));
alter table private.book_identity_pins add constraint book_identity_pins_work_id_fkey FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE RESTRICT;

-- row level security
-- row level security is OFF on private.book_identity_pins

-- no grants to anon, authenticated, service_role, public
