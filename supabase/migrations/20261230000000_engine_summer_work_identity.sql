-- Engine Summer: join the owner's Apple ebook row to the canonical Open Library work
-- OL482569W (Wikidata Q5377731), and pin the corrected identity so a stale enrichment save cannot
-- undo it.
--
-- The verified catalogue row:
--   books.id = cd48237a-0942-4526-958b-5a1d8a51e495
--   source = apple, format = ebook, isbn13 = 9780575082953,
--   openlibrary_edition_key is null, openlibrary_work_key = OL35684359W,
--   book_works.work_id = 85c9966a-e8a8-4eb7-a7f7-02475f6c6ea4, matched_by = openlibrary
-- and the canonical work:
--   works.id = d72190c9-1d1e-4f1c-bc26-90688d11a2e1, works.openlibrary_key = OL482569W,
--   works.wikidata_id = Q5377731.
--
-- Only books.openlibrary_work_key and that book_works.work_id change. Edition key, covers, reviews,
-- sessions, library entries, enrichment timestamps, work rows, authors, series and rooms are not
-- touched. The rewrite is guarded and transactional: an absent target is a deliberate no-op, an
-- already-correct target is a no-op (still pinned), and any mismatched state or conflict fails closed.
-- A pin in private.book_identity_pins blocks stale/conflicting enrich_save payloads and is also
-- enforced at the write boundary by triggers on book_works and books and on room creation.
--
-- Data touch: at most one books row (openlibrary_work_key) and one book_works row (work_id); one pin
-- row only when the verified catalogue object exists. Schema: one private table, one guarded repair
-- function, write-boundary triggers, dependent claim/queue helpers, one replaced room writer and
-- public.enrich_save with the pin check.
--
-- Deploy order and rollback note: apply this SQL migration before deploying the matching Edge `enrich`
-- function. Old Edge workers keep working through legacy `enrich_claim`/`enrich_failed` (their claims
-- carry no token, so a tokenless save/failure still acknowledges them); new workers use
-- `enrich_claim_with_token`, `enrich_save` and `enrich_failed_with_token` with their claim token.
-- Drain/pause in-flight enrichment around the cutover when possible. Rollback in reverse: deploy the
-- old Edge function first (or pause/drain new workers), then the compensating SQL migration. The pin
-- is a write-boundary guard: drain in-flight claims first, then delete the pin row in the compensating
-- migration before restoring books/book_works values. Never edit this migration.

set local lock_timeout = '5s';

-- --------------------------------------------------------------- identity pins

-- A verified canonical work identity for a Catalogue Book. Only a guarded migration inserts these;
-- service_role writes through enrich_save, which honours the pin. No client role may read or write.
create table private.book_identity_pins (
  book_id              uuid primary key references public.books (id) on delete cascade,
  work_id              uuid not null references public.works (id) on delete restrict,
  openlibrary_work_key text not null check (openlibrary_work_key ~ '^OL[1-9][0-9]{0,11}W$'),
  wikidata_id          text not null check (wikidata_id ~ '^Q[1-9][0-9]{0,11}$'),
  matched_by           text not null check (matched_by in ('openlibrary', 'isbn')),
  created_at           timestamptz not null default now()
);

comment on table private.book_identity_pins is
  'Verified canonical work identity for a Catalogue Book (guarded migrations only). Triggers enforce '
  'this book_works mapping and work key at the write boundary; enrich_save rejects stale, mixed-'
  'identifier, weak or empty payloads for the pinned Book before writing shared works/authors/series.';

revoke all on private.book_identity_pins from public, anon, authenticated, service_role;

-- Enrichment claims carry a token so a stale worker can acknowledge only its own claim.
alter table private.enrich_queue add column claim_token uuid;

-- ------------------------------------------------------ guarded repair routine

-- Repairs the verified catalogue object's work key and mapping, then pins the canonical identity.
-- Arguments make the guard exerciseable with synthetic fixtures in pgTAP; the migration calls it with
-- the verified catalogue constants only. Returns 'absent', 'already_correct' or 'repaired'.
-- Locks in a fixed order: target books row, both referenced works rows ordered by id, book_works row.
create function private.repair_book_work_identity(
  p_book uuid,
  p_source public.book_source,
  p_format public.book_format,
  p_isbn13 text,
  p_old_work_key text,
  p_new_work_key text,
  p_old_work_id uuid,
  p_new_work_id uuid,
  p_new_work_wikidata text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_book public.books;
  v_work public.book_works;
  v_old_key text;
  v_canonical_key text;
  v_canonical_wikidata text;
  v_rows integer;
begin
  if p_book is null or p_old_work_id is null or p_new_work_id is null
     or p_old_work_id = p_new_work_id
     or p_old_work_key is null or p_new_work_key is null
     or p_old_work_key = p_new_work_key
     or p_new_work_wikidata is null
     or p_new_work_wikidata !~ '^Q[1-9][0-9]{0,11}$' then
    raise exception 'repair_arguments_invalid' using errcode = '23514';
  end if;

  perform set_config('lock_timeout', '5s', true);

  -- 1. The target Book, if this instance has one (an unrelated instance is a deliberate no-op).
  select b.* into v_book from public.books b where b.id = p_book for update;
  if not found then
    return 'absent';
  end if;

  -- 2. Both referenced works, in a stable id order.
  perform 1 from public.works w where w.id in (p_old_work_id, p_new_work_id) order by w.id for update;

  -- 3. The target mapping.
  select bw.* into v_work from public.book_works bw where bw.book_id = p_book for update;

  -- Fingerprint both work identities under the locks: the legacy work key, the canonical OL key and
  -- its expected Wikidata item.
  select w.openlibrary_key into v_old_key from public.works w where w.id = p_old_work_id;
  if not found then
    raise exception 'repair_old_work_missing' using errcode = '23514';
  end if;
  if v_old_key is distinct from p_old_work_key then
    raise exception 'repair_old_work_mismatch' using errcode = '23514';
  end if;
  select w.openlibrary_key, w.wikidata_id into v_canonical_key, v_canonical_wikidata
    from public.works w where w.id = p_new_work_id;
  if not found
     or v_canonical_key is distinct from p_new_work_key
     or v_canonical_wikidata is distinct from p_new_work_wikidata then
    raise exception 'repair_canonical_work_mismatch' using errcode = '23514';
  end if;

  -- The catalogue object's fingerprint; a changed row is not this repair.
  if v_book.owner_id is not null
     or v_book.source is distinct from p_source
     or v_book.format is distinct from p_format
     or v_book.isbn13 is distinct from p_isbn13
     or v_book.openlibrary_edition_key is not null then
    raise exception 'repair_book_mismatch' using errcode = '23514';
  end if;

  -- Already converted completely: no data write, just make sure the pin is present.
  if v_book.openlibrary_work_key = p_new_work_key then
    if v_work.book_id is null or v_work.work_id is distinct from p_new_work_id
       or v_work.matched_by is distinct from 'openlibrary' then
      raise exception 'repair_partial_state' using errcode = '23514';
    end if;
    insert into private.book_identity_pins (book_id, work_id, openlibrary_work_key, wikidata_id, matched_by)
    values (p_book, p_new_work_id, p_new_work_key, p_new_work_wikidata, 'openlibrary')
    on conflict (book_id) do update
      set work_id = excluded.work_id,
          openlibrary_work_key = excluded.openlibrary_work_key,
          wikidata_id = excluded.wikidata_id,
          matched_by = excluded.matched_by;
    return 'already_correct';
  end if;

  if v_book.openlibrary_work_key is distinct from p_old_work_key then
    raise exception 'repair_work_key_mismatch' using errcode = '23514';
  end if;
  if v_work.book_id is null or v_work.work_id is distinct from p_old_work_id
     or v_work.matched_by is distinct from 'openlibrary' then
    raise exception 'repair_mapping_mismatch' using errcode = '23514';
  end if;

  -- Conflicts: another catalogue row holding the legacy key, or a persistent room keyed to this
  -- Book or either work UUID. Neither is migrated silently.
  if exists (select 1 from public.books b
              where b.id <> p_book and b.openlibrary_work_key = p_old_work_key) then
    raise exception 'repair_work_key_conflict' using errcode = '23514';
  end if;
  if exists (select 1 from public.rooms r
              where r.book_id = p_book
                 or r.work_key in ('b:' || p_book::text,
                                   'w:' || p_old_work_id::text,
                                   'w:' || p_new_work_id::text)) then
    raise exception 'repair_room_conflict' using errcode = '23514';
  end if;

  update public.books b
     set openlibrary_work_key = p_new_work_key
   where b.id = p_book
     and b.owner_id is null
     and b.source = p_source
     and b.format is not distinct from p_format
     and b.isbn13 is not distinct from p_isbn13
     and b.openlibrary_edition_key is null
     and b.openlibrary_work_key = p_old_work_key;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'repair_book_update_count' using errcode = '23514';
  end if;

  update public.book_works bw
     set work_id = p_new_work_id
   where bw.book_id = p_book
     and bw.work_id = p_old_work_id
     and bw.matched_by = 'openlibrary';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'repair_mapping_update_count' using errcode = '23514';
  end if;

  insert into private.book_identity_pins (book_id, work_id, openlibrary_work_key, wikidata_id, matched_by)
  values (p_book, p_new_work_id, p_new_work_key, p_new_work_wikidata, 'openlibrary')
  on conflict (book_id) do update
    set work_id = excluded.work_id,
        openlibrary_work_key = excluded.openlibrary_work_key,
        wikidata_id = excluded.wikidata_id,
        matched_by = excluded.matched_by;

  return 'repaired';
end;
$$;

comment on function private.repair_book_work_identity(uuid, public.book_source, public.book_format, text, text, text, uuid, uuid, text) is
  'Guarded transactional repair of one Catalogue Book''s work key and book_works mapping, plus its '
  'private.book_identity_pins row. Verifies both work keys and the canonical Wikidata item under '
  'locks. Absent/already-correct are no-ops; mismatches and conflicts raise.';

revoke all on function private.repair_book_work_identity(uuid, public.book_source, public.book_format, text, text, text, uuid, uuid, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------- write-boundary pin guards

-- Existing SQL sessions (an already-running old enrich_save body) and direct writes cannot replace or
-- drop the pinned book_works mapping. Repair inserts the pin only after its update, so repair itself
-- writes before the guard exists; rollback deletes the pin first.
create function private.guard_pinned_book_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_pin private.book_identity_pins;
  v_new_pin private.book_identity_pins;
begin
  if tg_op = 'DELETE' then
    select * into v_old_pin from private.book_identity_pins p where p.book_id = old.book_id;
    if found then
      raise exception 'pinned_book_work_delete' using errcode = '23514';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    select * into v_old_pin from private.book_identity_pins p where p.book_id = old.book_id;
    if found and new.book_id is distinct from old.book_id then
      raise exception 'pinned_book_work_rekey' using errcode = '23514';
    end if;
  end if;
  select * into v_new_pin from private.book_identity_pins p where p.book_id = new.book_id;
  if found then
    if new.work_id is distinct from v_new_pin.work_id
       or new.matched_by is distinct from v_new_pin.matched_by then
      raise exception 'pinned_book_work_mismatch' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_pinned_book_work() from public, anon, authenticated, service_role;

drop trigger if exists book_works_guard_pin on public.book_works;
create trigger book_works_guard_pin
  before insert or update or delete on public.book_works
  for each row execute function private.guard_pinned_book_work();

-- A pinned Book's canonical work key cannot be changed (or its row deleted) while the pin exists.
create function private.guard_pinned_book()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pin private.book_identity_pins;
begin
  if tg_op = 'DELETE' then
    select * into v_pin from private.book_identity_pins p where p.book_id = old.id;
    if found then
      raise exception 'pinned_book_delete' using errcode = '23514';
    end if;
    return old;
  end if;
  select * into v_pin from private.book_identity_pins p where p.book_id = new.id;
  if found and new.openlibrary_work_key is distinct from v_pin.openlibrary_work_key then
    raise exception 'pinned_book_key_change' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_pinned_book() from public, anon, authenticated, service_role;

drop trigger if exists books_guard_pin on public.books;
create trigger books_guard_pin
  before update of openlibrary_work_key or delete on public.books
  for each row execute function private.guard_pinned_book();

-- The notes room key must match the Book's current work identity when the room is inserted. This
-- also rejects an already-running old set_book_chapters body that computed the pre-repair key.
create function private.guard_notes_room_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if new.kind <> 'notes' then
    return new;
  end if;
  v_key := private.book_work_key(new.book_id);
  if v_key is null
     or (new.work_key is distinct from v_key
         and new.work_key is distinct from ('b:' || new.book_id::text)) then
    raise exception 'notes_room_identity_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_notes_room_identity() from public, anon, authenticated, service_role;

drop trigger if exists rooms_guard_notes_identity on public.rooms;
create trigger rooms_guard_notes_identity
  before insert on public.rooms
  for each row execute function private.guard_notes_room_identity();

-- --------------------------------------------------- segment claims and acks

-- Existing claim RPC keeps its signature for old callers. Legacy workers cannot echo a token, so this
-- path deliberately leaves claim_token null (clearing any expired tokenized claim) and their tokenless
-- save/failure still acknowledges the claim. New workers use enrich_claim_with_token.
create or replace function public.enrich_claim(
  p_limit integer default 8,
  p_lease interval default interval '5 minutes',
  p_book uuid default null
)
returns setof public.books
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return query
  with due as (
    select q.book_id
      from private.enrich_queue q
     where q.not_before <= now()
       and (q.claimed_until is null or q.claimed_until < now())
       and (p_book is null or q.book_id = p_book)
     order by case q.reason when 'member' then 0 when 'new' then 1 when 'backfill' then 2 else 3 end,
              q.enqueued_at
     limit greatest(1, least(coalesce(p_limit, 8), 100))
     for update skip locked
  ),
  claimed as (
    update private.enrich_queue q
       set claimed_until = now() + p_lease,
           attempts = q.attempts + 1,
           claim_token = null
      from due
     where q.book_id = due.book_id
    returning q.book_id
  )
  select b.* from public.books b join claimed c on c.book_id = b.id;
end;
$$;

-- The Edge worker's claim: same due/lease rules, returning the claim token with each Book row.
create function public.enrich_claim_with_token(
  p_limit integer default 8,
  p_lease interval default interval '5 minutes',
  p_book uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_out jsonb;
begin
  with due as (
    select q.book_id
      from private.enrich_queue q
     where q.not_before <= now()
       and (q.claimed_until is null or q.claimed_until < now())
       and (p_book is null or q.book_id = p_book)
     order by case q.reason when 'member' then 0 when 'new' then 1 when 'backfill' then 2 else 3 end,
              q.enqueued_at
     limit greatest(1, least(coalesce(p_limit, 8), 100))
     for update skip locked
  ),
  claimed as (
    update private.enrich_queue q
       set claimed_until = now() + p_lease,
           attempts = q.attempts + 1,
           claim_token = gen_random_uuid()
      from due
     where q.book_id = due.book_id
    returning q.book_id, q.claim_token
  )
  select coalesce(jsonb_agg(
           to_jsonb(b) || jsonb_build_object('claim_token', c.claim_token)
           order by case q.reason when 'member' then 0 when 'new' then 1 when 'backfill' then 2 else 3 end,
                    q.enqueued_at), '[]'::jsonb)
    into v_out
    from claimed c
    join public.books b on b.id = c.book_id
    join private.enrich_queue q on q.book_id = c.book_id;
  return v_out;
end;
$$;

revoke all on function public.enrich_claim_with_token(integer, interval, uuid) from public, anon, authenticated;
grant execute on function public.enrich_claim_with_token(integer, interval, uuid) to service_role;

-- Acknowledges a queue row only for the caller's own claim (or an unclaimed legacy row when no token
-- was sent). A stale token leaves a newer reclaim's row untouched.
create function private.enrich_ack(p_book uuid, p_claim_token uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_claim_token is null then
    delete from private.enrich_queue q
     where q.book_id = p_book and q.claim_token is null;
  else
    delete from private.enrich_queue q
     where q.book_id = p_book and q.claim_token = p_claim_token;
  end if;
end;
$$;

revoke all on function private.enrich_ack(uuid, uuid) from public, anon, authenticated, service_role;


-- A failed claim goes back into the queue only for its current owner: tokenized failures must match
-- the locked queue row's token; legacy tokenless failures only touch a tokenless legacy claim. A stale
-- worker can neither clear a newer lease nor delete a newer claim at attempt six.
create or replace function public.enrich_failed(p_book uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_attempts integer;
begin
  update private.enrich_queue
     set claimed_until = null,
         last_error = left(p_error, 500),
         not_before = now() + least(interval '10 minutes' * power(2, greatest(attempts - 1, 0)), interval '1 day')
   where book_id = p_book
     and claim_token is null
  returning attempts into v_attempts;
  if not found then
    return;
  end if;
  if v_attempts >= 6 then
    delete from private.enrich_queue where book_id = p_book and claim_token is null;
    insert into public.book_enrichment (book_id, status, enriched_at)
    values (p_book, 'failed', now())
    on conflict (book_id) do update set status = 'failed', enriched_at = now()
     where public.book_enrichment.status <> 'enriched';
  end if;
end;
$$;

create or replace function public.enrich_failed_with_token(p_book uuid, p_error text, p_claim_token uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_attempts integer;
begin
  if p_book is null or p_claim_token is null then
    return;
  end if;
  update private.enrich_queue
     set claimed_until = null,
         last_error = left(p_error, 500),
         not_before = now() + least(interval '10 minutes' * power(2, greatest(attempts - 1, 0)), interval '1 day')
   where book_id = p_book
     and claim_token = p_claim_token
  returning attempts into v_attempts;
  if not found then
    return;
  end if;
  if v_attempts >= 6 then
    delete from private.enrich_queue where book_id = p_book and claim_token = p_claim_token;
    insert into public.book_enrichment (book_id, status, enriched_at)
    values (p_book, 'failed', now())
    on conflict (book_id) do update set status = 'failed', enriched_at = now()
     where public.book_enrichment.status <> 'enriched';
  end if;
end;
$$;

revoke all on function public.enrich_failed_with_token(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.enrich_failed_with_token(uuid, text, uuid) to service_role;

-- --------------------------------------------------- enrich_save with the pin

create or replace function public.enrich_save(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_ref jsonb;
  v_series jsonb;
  v_book jsonb := p_payload -> 'book';
  v_book_id uuid := (p_payload -> 'book' ->> 'id')::uuid;
  v_claim_token uuid := nullif(p_payload ->> 'claimToken', '')::uuid;
  v_claim private.enrich_queue;
  v_work uuid;
  v_author uuid;
  v_authors uuid[] := '{}';
  v_pin private.book_identity_pins;
  v_pinned boolean := false;
  v_pin_work public.works;
  v_payload_work jsonb;
  v_payload_ol text;
  v_payload_wd text;
  v_candidate_ol text;
  v_candidate_wd text;
  v_conflict boolean := false;
begin
  -- Claim ownership is fenced before ANY write. A tokenized save must still own the locked queue row;
  -- a legacy tokenless save must not race a newer tokenized claim. Stale saves return the current
  -- stored state and never acknowledge or clear the newer claim.
  if v_book_id is not null then
    select * into v_claim from private.enrich_queue q where q.book_id = v_book_id for update;
    if v_claim_token is not null then
      if not found or v_claim.claim_token is distinct from v_claim_token then
        return jsonb_build_object(
          'book', v_book_id,
          'work', (select bw.work_id from public.book_works bw where bw.book_id = v_book_id),
          'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                        from public.book_authors a where a.book_id = v_book_id));
      end if;
    elsif found and v_claim.claim_token is not null then
      return jsonb_build_object(
        'book', v_book_id,
        'work', (select bw.work_id from public.book_works bw where bw.book_id = v_book_id),
        'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                      from public.book_authors a where a.book_id = v_book_id));
    end if;
  end if;

  if v_book_id is not null then
    select * into v_pin from private.book_identity_pins where book_id = v_book_id;
    v_pinned := found;
  end if;

  -- Resolve and validate a pinned Book's identity before ANY shared works/authors/series write.
  -- All identifiers in the payload must agree with the pin: canonical OL work key, and Wikidata if
  -- present must be the pinned work's Wikidata item. A legacy OL key, a different OL key or another
  -- Wikidata item is rejected as a whole payload. Every work candidate in top-level works[] (author
  -- bibliographies) and every nested author/series identity is checked before any shared write too.
  if v_pinned then
    if not exists (select 1 from public.books b where b.id = v_book_id and b.owner_id is null) then
      perform private.enrich_ack(v_book_id, v_claim_token);
      return jsonb_build_object('book', null);
    end if;
    select * into v_pin_work from public.works w where w.id = v_pin.work_id;
    v_payload_work := v_book -> 'work';
    v_payload_ol := nullif(v_payload_work ->> 'openlibrary', '');
    v_payload_wd := nullif(v_payload_work ->> 'wikidata', '');
    if not coalesce((
         jsonb_typeof(v_payload_work) = 'object'
         and v_payload_ol is not null
         and v_payload_ol = v_pin.openlibrary_work_key
         and v_pin_work.openlibrary_key = v_pin.openlibrary_work_key
         and v_pin_work.wikidata_id = v_pin.wikidata_id
         and (v_payload_wd is null or v_payload_wd = v_pin.wikidata_id)
       ), false) then
      perform private.enrich_ack(v_book_id, v_claim_token);
      return jsonb_build_object(
        'book', v_book_id,
        'work', v_pin.work_id,
        'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                      from public.book_authors a where a.book_id = v_book_id));
    end if;

    for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'works', '[]')) loop
      if jsonb_typeof(v_item) = 'object' then
        v_candidate_ol := nullif(v_item ->> 'openlibrary', '');
        v_candidate_wd := nullif(v_item ->> 'wikidata', '');
        if (v_candidate_ol = v_pin.openlibrary_work_key
              and v_candidate_wd is not null and v_candidate_wd <> v_pin.wikidata_id)
           or (v_candidate_wd = v_pin.wikidata_id
              and v_candidate_ol is not null and v_candidate_ol <> v_pin.openlibrary_work_key) then
          v_conflict := true;
        end if;
        for v_ref in select * from jsonb_array_elements(coalesce(v_item -> 'authors', '[]')) loop
          if nullif(v_ref ->> 'openlibrary', '') = v_pin.openlibrary_work_key
             or nullif(v_ref ->> 'wikidata', '') = v_pin.wikidata_id then
            v_conflict := true;
          end if;
        end loop;
        for v_ref in select * from jsonb_array_elements(coalesce(v_item -> 'series', '[]')) loop
          v_series := v_ref -> 'series';
          if jsonb_typeof(v_series) = 'object' and (
               nullif(v_series ->> 'openlibrary', '') = v_pin.openlibrary_work_key
               or nullif(v_series ->> 'wikidata', '') = v_pin.wikidata_id
               or nullif(v_series -> 'parent' ->> 'openlibrary', '') = v_pin.openlibrary_work_key
               or nullif(v_series -> 'parent' ->> 'wikidata', '') = v_pin.wikidata_id) then
            v_conflict := true;
          end if;
        end loop;
      end if;
    end loop;
    for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'authors', '[]')) loop
      if jsonb_typeof(v_item) = 'object' and (
           nullif(v_item ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_item ->> 'wikidata', '') = v_pin.wikidata_id) then
        v_conflict := true;
      end if;
    end loop;
    for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'series', '[]')) loop
      if jsonb_typeof(v_item) = 'object' and (
           nullif(v_item ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_item ->> 'wikidata', '') = v_pin.wikidata_id
           or nullif(v_item -> 'parent' ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_item -> 'parent' ->> 'wikidata', '') = v_pin.wikidata_id) then
        v_conflict := true;
      end if;
    end loop;
    for v_item in select * from jsonb_array_elements(coalesce(v_book -> 'authors', '[]')) loop
      v_ref := v_item -> 'author';
      if jsonb_typeof(v_ref) = 'object' and (
           nullif(v_ref ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_ref ->> 'wikidata', '') = v_pin.wikidata_id) then
        v_conflict := true;
      end if;
    end loop;
    for v_ref in select * from jsonb_array_elements(coalesce(v_payload_work -> 'authors', '[]')) loop
      if jsonb_typeof(v_ref) = 'object' and (
           nullif(v_ref ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_ref ->> 'wikidata', '') = v_pin.wikidata_id) then
        v_conflict := true;
      end if;
    end loop;
    for v_ref in select * from jsonb_array_elements(coalesce(v_payload_work -> 'series', '[]')) loop
      v_series := v_ref -> 'series';
      if jsonb_typeof(v_series) = 'object' and (
           nullif(v_series ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_series ->> 'wikidata', '') = v_pin.wikidata_id
           or nullif(v_series -> 'parent' ->> 'openlibrary', '') = v_pin.openlibrary_work_key
           or nullif(v_series -> 'parent' ->> 'wikidata', '') = v_pin.wikidata_id) then
        v_conflict := true;
      end if;
    end loop;
    if v_conflict then
      perform private.enrich_ack(v_book_id, v_claim_token);
      return jsonb_build_object(
        'book', v_book_id,
        'work', v_pin.work_id,
        'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                      from public.book_authors a where a.book_id = v_book_id));
    end if;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'authors', '[]')) loop
    v_author := private.enrich_author(v_item);
    if v_author is not null then
      v_authors := v_authors || v_author;
    end if;
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'series', '[]')) loop
    perform private.enrich_series(v_item);
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'works', '[]')) loop
    perform private.enrich_work(v_item);
  end loop;

  if v_book_id is null then
    return jsonb_build_object('authors', to_jsonb(v_authors));
  end if;
  if not exists (select 1 from public.books where id = v_book_id and owner_id is null) then
    perform private.enrich_ack(v_book_id, v_claim_token);
    return jsonb_build_object('book', null);
  end if;

  if v_pinned then
    v_work := private.enrich_work(v_payload_work);
    if v_work is distinct from v_pin.work_id then
      raise exception 'pinned_work_resolution_mismatch' using errcode = '23514';
    end if;
  elsif jsonb_typeof(v_book -> 'work') = 'object' then
    v_work := private.enrich_work(v_book -> 'work');
  end if;

  if v_pinned then
    insert into public.book_works (book_id, work_id, matched_by)
    values (v_book_id, v_work, v_pin.matched_by)
    on conflict (book_id) do update
      set work_id = excluded.work_id,
          matched_by = excluded.matched_by;
  else
    delete from public.book_works where book_id = v_book_id;
    if v_work is not null then
      insert into public.book_works (book_id, work_id, matched_by)
      values (v_book_id, v_work, coalesce(v_book ->> 'matchedBy', 'openlibrary'));
    end if;
  end if;

  v_authors := '{}';
  delete from public.book_authors where book_id = v_book_id;
  for v_item in select * from jsonb_array_elements(coalesce(v_book -> 'authors', '[]')) loop
    v_author := private.enrich_author(v_item -> 'author');
    if v_author is not null then
      insert into public.book_authors (book_id, position, author_id)
      values (v_book_id, (v_item ->> 'position')::smallint, v_author)
      on conflict (book_id, position) do nothing;
      v_authors := v_authors || v_author;
      if v_work is not null then
        insert into public.work_authors (work_id, author_id, position)
        values (v_work, v_author, (v_item ->> 'position')::smallint)
        on conflict (work_id, author_id) do nothing;
      end if;
    end if;
  end loop;

  if jsonb_typeof(v_book -> 'genres') = 'array' then
    delete from public.book_genres where book_id = v_book_id;
    insert into public.book_genres (book_id, genre_id, rank, source, confidence, map_version)
    select v_book_id, g ->> 'genre', (g ->> 'rank')::smallint, g ->> 'source', (g ->> 'confidence')::real,
           (v_book ->> 'mapVersion')::integer
      from jsonb_array_elements(v_book -> 'genres') g;
  end if;

  insert into public.book_enrichment (book_id, status, sources, signals, map_version, enriched_at)
  values (v_book_id,
          coalesce(v_book ->> 'status', 'enriched'),
          array(select jsonb_array_elements_text(coalesce(v_book -> 'sources', '[]'))),
          coalesce(v_book -> 'signals', '[]'),
          (v_book ->> 'mapVersion')::integer,
          now())
  on conflict (book_id) do update
    set status = excluded.status, sources = excluded.sources, signals = excluded.signals,
        map_version = excluded.map_version, enriched_at = excluded.enriched_at;

  perform private.enrich_ack(v_book_id, v_claim_token);
  return jsonb_build_object('book', v_book_id, 'work', v_work, 'authors', to_jsonb(v_authors));
end;
$$;

revoke all on function public.enrich_save(jsonb) from public, anon, authenticated;
grant execute on function public.enrich_save(jsonb) to service_role;

-- ------------------------------------------------------------ room creation

-- Make the Book's chapters, once. The Book share lock coordinates with private.repair_book_work_identity
-- (which takes it FOR UPDATE): if repair went first, the identity below is re-read after the lock and
-- the room uses the canonical work key; if we went first, repair waits, then sees the room and fails
-- closed instead of silently retargeting it.
create or replace function public.set_book_chapters(p_book uuid, p_count integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_owner  uuid;
  v_key    text;
  v_room   uuid;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  perform 1 from public.books b where b.id = p_book for share;
  select b.owner_id into v_owner from public.books b where b.id = p_book;
  if not found or (v_owner is not null and v_owner <> v_caller) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  v_key := private.book_work_key(p_book);
  if v_key is null then
    raise exception 'notes_unavailable' using errcode = '22023';
  end if;
  if p_count is null or p_count not between 1 and 300 then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  if not private.has_work(v_caller, v_key) then
    raise exception 'notes_need_book' using errcode = 'PT403';
  end if;

  -- Two at once: the second waits here and then finds the first's room.
  perform private.notes_lock('notes_work', v_key);
  if (private.notes_room_for(p_book)).id is not null then
    raise exception 'chapters_already_set' using errcode = 'PT409';
  end if;
  perform private.note_rate(v_caller, 'chapters', 20, interval '1 day');

  insert into public.rooms (kind, work_key, book_id, chapters_set_by)
  values ('notes', v_key, p_book, v_caller)
  returning id into v_room;
  insert into public.room_sections (room_id, position, kind)
  select v_room, k::smallint, 'part' from generate_series(1, p_count) k
  union all
  select v_room, (p_count + 1)::smallint, 'end';

  return private.notes_page(v_caller, v_key, v_room);
end;
$$;

-- ------------------------------------------------------------ the one row

do $$
declare
  v_status text;
begin
  v_status := private.repair_book_work_identity(
    'cd48237a-0942-4526-958b-5a1d8a51e495'::uuid,
    'apple'::public.book_source,
    'ebook'::public.book_format,
    '9780575082953',
    'OL35684359W',
    'OL482569W',
    '85c9966a-e8a8-4eb7-a7f7-02475f6c6ea4'::uuid,
    'd72190c9-1d1e-4f1c-bc26-90688d11a2e1'::uuid,
    'Q5377731'
  );
  if v_status = 'repaired' then
    raise notice 'Engine Summer work identity repaired and pinned';
  elsif v_status = 'already_correct' then
    raise notice 'Engine Summer work identity already canonical; pinned';
  else
    raise notice 'Engine Summer work identity target absent; no-op';
  end if;
end;
$$;
