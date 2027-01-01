-- Her own page count when adding a Book straight to Finished (owner request):
-- the Add sheet's "Your page count for this read" sets
-- `library_entries.page_count_override` in the same call as the entry and its
-- first read, so she does not have to open the read's Edit sheet afterwards.
--
-- `p_page_count` is optional (null: follow the edition's count, exactly as
-- before). A total outside 1 … 99999 is `progress_invalid` (as set_read_total
-- has it); a count with any Status other than `finished` is `session_invalid`
-- (only a finished read exposes the field). A total equal to the edition's
-- `books.page_count` is stored as no override (as set_read_total and
-- update_progress do), so a later backfill can still supply the edition's
-- count.
--
-- Additive only: the function is replaced (the old 7-argument signature is
-- dropped; callers naming the existing arguments, or positional calls, resolve
-- to this one through the default), no table changes, existing rows untouched.
-- `sync_write` passes `p_page_count` through for a queued add.

drop function if exists public.add_to_library(jsonb, public.entry_status, date, date, integer, text, boolean);

create or replace function public.add_to_library(
  p_book       jsonb,
  p_status     public.entry_status default 'want_to_read',
  p_started_on date default null,
  p_ended_on   date default null,
  p_rating     integer default null,
  p_review     text default null,
  p_review_spoilers boolean default false,
  p_page_count integer default null
)
returns public.library_entries
language plpgsql
security definer
-- pg_catalog first: a security-definer body must not pick up a function someone
-- shadowed in public.
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member     uuid := auth.uid();
  v_id         uuid;
  v_book_count integer;
  v_entry      public.library_entries;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_page_count is not null then
    if p_page_count not between 1 and 99999 then
      raise exception 'progress_invalid' using errcode = '22023';
    end if;
    if p_status <> 'finished' then
      raise exception 'session_invalid' using errcode = '22023';
    end if;
  end if;

  v_id := public.catalogue_book_for(p_book);

  begin
    insert into public.library_entries (member_id, book_id)
    values (v_member, v_id)
    returning * into v_entry;
  exception when unique_violation then
    raise exception 'already_in_library' using errcode = '23505';
  end;

  -- Raises on anything wrong with the dates, Rating or review, which undoes
  -- the entry (and a Book this call added) with it.
  perform public.add_first_session(v_entry.id, p_status, p_started_on, p_ended_on, p_rating, p_review, p_review_spoilers);

  -- A total that only repeats the edition's is no override.
  if p_page_count is not null then
    select b.page_count into v_book_count from public.books b where b.id = v_entry.book_id;
    if p_page_count is distinct from v_book_count then
      update public.library_entries set page_count_override = p_page_count where id = v_entry.id;
    end if;
  end if;

  -- The status the session gave it, with her count.
  select * into v_entry from public.library_entries where id = v_entry.id;
  return v_entry;
end;
$$;

revoke all on function public.add_to_library(jsonb, public.entry_status, date, date, integer, text, boolean, integer)
  from public, anon;
grant execute on function public.add_to_library(jsonb, public.entry_status, date, date, integer, text, boolean, integer)
  to authenticated;

create or replace function public.sync_write(p_request_id uuid, p_action text, p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member  uuid := auth.uid();
  v_today   date := (now() at time zone 'utc')::date;
  v_args    jsonb := coalesce(p_args, '{}'::jsonb);
  v_result  jsonb := '{}'::jsonb;
  v_entry   public.library_entries;
  v_session public.reading_sessions;
  v_day     date;
  v_mine    uuid;
  v_first   uuid;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'request_invalid' using errcode = '22023';
  end if;

  -- Claimed first: a second send of the same write waits here until the first
  -- commits (and then answers from it) or rolls back (and then applies it).
  insert into public.synced_writes (request_id, member_id, action)
  values (p_request_id, v_member, p_action)
  on conflict (request_id) do nothing;
  if not found then
    select member_id, result into v_mine, v_result from public.synced_writes where request_id = p_request_id;
    if v_mine is distinct from v_member then
      raise exception 'request_invalid' using errcode = '22023';
    end if;
    return jsonb_build_object('replayed', true) || v_result;
  end if;

  case p_action
    when 'add_to_library' then
      select * into v_entry from public.add_to_library(
        p_book       => v_args -> 'p_book',
        p_status     => coalesce((v_args ->> 'p_status')::public.entry_status, 'want_to_read'),
        p_started_on => (v_args ->> 'p_started_on')::date,
        p_ended_on   => (v_args ->> 'p_ended_on')::date,
        p_rating     => (v_args ->> 'p_rating')::integer,
        p_review     => v_args ->> 'p_review',
        p_review_spoilers => coalesce((v_args ->> 'p_review_spoilers')::boolean, false),
        p_page_count => (v_args ->> 'p_page_count')::integer
      );
      select s.id into v_first from public.latest_session(v_entry) s;
      v_result := jsonb_strip_nulls(jsonb_build_object('entry_id', v_entry.id, 'session_id', v_first));

    when 'start_reading' then
      select * into v_session from public.start_reading(
        p_entry_id   => (v_args ->> 'p_entry_id')::uuid,
        p_started_on => (v_args ->> 'p_started_on')::date
      );
      v_result := jsonb_build_object('entry_id', v_session.entry_id, 'session_id', v_session.id);

    when 'read_again' then
      select * into v_session from public.read_again(
        p_entry_id   => (v_args ->> 'p_entry_id')::uuid,
        p_started_on => (v_args ->> 'p_started_on')::date
      );
      v_result := jsonb_build_object('entry_id', v_session.entry_id, 'session_id', v_session.id);

    when 'finish_reading' then
      perform public.finish_reading(
        p_entry_id => (v_args ->> 'p_entry_id')::uuid,
        p_ended_on => (v_args ->> 'p_ended_on')::date,
        p_rating   => (v_args ->> 'p_rating')::integer,
        p_review   => v_args ->> 'p_review',
        p_review_spoilers => coalesce((v_args ->> 'p_review_spoilers')::boolean, false)
      );

    when 'abandon_reading' then
      perform public.abandon_reading(
        p_entry_id => (v_args ->> 'p_entry_id')::uuid,
        p_ended_on => (v_args ->> 'p_ended_on')::date,
        p_reason   => v_args ->> 'p_reason'
      );

    when 'update_progress' then
      -- The member's day, moved into the window when the write waited longer (see above).
      v_day := (v_args ->> 'p_day')::date;
      if v_day < v_today - 1 then
        v_day := v_today - 1;
      end if;
      perform public.update_progress(
        p_entry_id       => (v_args ->> 'p_entry_id')::uuid,
        p_page           => (v_args ->> 'p_page')::integer,
        p_percent        => (v_args ->> 'p_percent')::integer,
        p_set_page_count => coalesce((v_args ->> 'p_set_page_count')::boolean, false),
        p_page_count     => (v_args ->> 'p_page_count')::integer,
        p_day            => v_day,
        p_clear          => coalesce((v_args ->> 'p_clear')::boolean, false)
      );

    when 'set_progress_day' then
      -- An earlier day as queued: not moved into update_progress's window (see above).
      perform public.set_progress_day(
        p_entry_id => (v_args ->> 'p_entry_id')::uuid,
        p_day      => (v_args ->> 'p_day')::date,
        p_page     => (v_args ->> 'p_page')::integer,
        p_percent  => (v_args ->> 'p_percent')::integer
      );

    when 'delete_progress_day' then
      perform public.delete_progress_day(
        p_entry_id => (v_args ->> 'p_entry_id')::uuid,
        p_day      => (v_args ->> 'p_day')::date
      );

    when 'update_session' then
      perform public.update_session(
        p_session_id     => (v_args ->> 'p_session_id')::uuid,
        p_started_on     => (v_args ->> 'p_started_on')::date,
        p_ended_on       => (v_args ->> 'p_ended_on')::date,
        p_rating         => (v_args ->> 'p_rating')::integer,
        p_review         => v_args ->> 'p_review',
        p_abandon_reason => v_args ->> 'p_abandon_reason',
        p_review_spoilers => coalesce((v_args ->> 'p_review_spoilers')::boolean, false)
      );

    when 'remove_from_library' then
      perform public.remove_from_library(p_entry_id => (v_args ->> 'p_entry_id')::uuid);

    when 'add_to_collection' then
      select * into v_entry from public.add_to_collection(
        p_collection => (v_args ->> 'p_collection')::uuid,
        p_book       => v_args -> 'p_book'
      );
      v_result := jsonb_build_object('entry_id', v_entry.id);

    when 'remove_from_collection' then
      perform public.remove_from_collection(
        p_collection => (v_args ->> 'p_collection')::uuid,
        p_entry      => (v_args ->> 'p_entry')::uuid
      );

    when 'reorder_collection' then
      perform public.reorder_collection(
        p_collection => (v_args ->> 'p_collection')::uuid,
        p_entries    => array(select jsonb_array_elements_text(v_args -> 'p_entries')::uuid)
      );

    when 'rename_collection' then
      perform public.rename_collection(
        p_collection => (v_args ->> 'p_collection')::uuid,
        p_name       => v_args ->> 'p_name'
      );

    when 'delete_collection' then
      perform public.delete_collection(p_collection => (v_args ->> 'p_collection')::uuid);

    when 'save_reader_highlight' then
      perform public.save_reader_highlight(
        p_id            => (v_args ->> 'p_id')::uuid,
        p_entry_id      => (v_args ->> 'p_entry_id')::uuid,
        p_file_hash     => v_args ->> 'p_file_hash',
        p_cfi           => v_args ->> 'p_cfi',
        p_section_index => (v_args ->> 'p_section_index')::integer,
        p_color         => v_args ->> 'p_color',
        p_excerpt       => v_args ->> 'p_excerpt',
        p_note          => v_args ->> 'p_note',
        p_deleted       => coalesce((v_args ->> 'p_deleted')::boolean, false),
        p_at            => (v_args ->> 'p_at')::timestamptz,
        p_created_at    => (v_args ->> 'p_created_at')::timestamptz
      );

    when 'set_entry_hidden' then
      perform public.set_entry_hidden(
        p_entry  => (v_args ->> 'p_entry')::uuid,
        p_hidden => (v_args ->> 'p_hidden')::boolean
      );

    when 'set_read_total' then
      -- Her own page count on an entry, a finished one included: the override only, never the edition's
      -- count and never recorded progress. A total that only repeats the edition's is stored as none.
      perform public.set_read_total(
        p_entry_id   => (v_args ->> 'p_entry_id')::uuid,
        p_page_count => (v_args ->> 'p_page_count')::integer
      );

    else
      raise exception 'action_invalid' using errcode = '22023';
  end case;

  update public.synced_writes set result = v_result where request_id = p_request_id;
  -- Housekeeping: her own old rows, a handful at most.
  delete from public.synced_writes where member_id = v_member and synced_at < now() - interval '60 days';
  return jsonb_build_object('replayed', false) || v_result;
end;
$$;
