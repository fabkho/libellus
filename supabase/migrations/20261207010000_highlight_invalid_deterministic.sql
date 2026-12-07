-- `save_reader_highlight` refuses an id that is not hers with one code,
-- `highlight_invalid` (22023), whatever PostgreSQL version runs the database.
--
-- The function was SECURITY INVOKER and leaned on RLS. On an id that belongs to
-- another member's highlight the `INSERT ... ON CONFLICT (id) DO UPDATE` cannot
-- take the update path — the update policy's USING clause hides the row — and
-- the server raises
--
--   42501  new row violates row-level security policy (USING expression)
--          for table "reader_highlights"
--
-- which the function never caught: the `highlight_invalid` raise below the
-- upsert was unreachable on that path.
--
-- Whether the upsert got that far depended on the server build, not on the plan.
-- Before PostgreSQL's 9c677791d3 (CVE-2026-120154, backpatched to 14) the
-- ON CONFLICT WHERE clause was evaluated before the conflicting row was checked
-- against the update policy's USING quals. `where h.member_id = v_member ...`
-- was false, the update was skipped, the upsert returned no row and the
-- function's follow-up select missed: `highlight_invalid`. After that commit the
-- USING check runs first, so the same call raises `42501`. Same SQL, same plans;
-- only the patch level differs — and moving the local stack from
-- postgres:17.11.0.002 to 17.12.0.006 moved it across that commit.
--
-- The defect is the function's, not the test's. `22023` `highlight_invalid` is
-- the code the function documents and the code the app reads; an RLS policy
-- violation leaking out of an RPC is not a contract a caller can act on, and it
-- says "you are not allowed" where the truth is "that id is not yours". The
-- function also cannot see the collision to report it: under SECURITY INVOKER
-- its own select is filtered by RLS too, so it can never tell "not hers" from
-- "not there".
--
-- The fix states the intent instead of borrowing RLS for it. The function
-- becomes SECURITY DEFINER — the house pattern for a write RPC here, as every
-- other one is — and checks for itself what RLS was being asked to enforce: the
-- caller is a member, the entry is hers, and the id is free or already hers on
-- this entry. Being definer, its own follow-up select now sees the row that a
-- plain member cannot, so it can name the collision deterministically.
--
-- RLS stays on the table and still guards every plain select and write a member
-- makes. Nothing about how a row is written changes; only who the checks run as,
-- and what a collision is called.
--
-- No table change, no policy change, no grant change.

create or replace function public.save_reader_highlight(
  p_id            uuid,
  p_entry_id      uuid,
  p_file_hash     text,
  p_cfi           text,
  p_section_index integer,
  p_color         text,
  p_excerpt       text default '',
  p_note          text default null,
  p_deleted       boolean default false,
  p_at            timestamptz default now(),
  p_created_at    timestamptz default null
)
returns public.reader_highlights
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_member  uuid := auth.uid();
  v_at      timestamptz;
  v_created timestamptz;
  v_deleted boolean := coalesce(p_deleted, false);
  v_row     public.reader_highlights;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.library_entries e where e.id = p_entry_id and e.member_id = v_member
  ) then
    raise exception 'entry_not_found' using errcode = 'P0002';
  end if;
  if p_id is null
     or p_file_hash is null or p_file_hash !~ '^[0-9a-f]{64}$'
     or p_cfi is null or char_length(p_cfi) not between 1 and 2000
     or p_section_index is null or p_section_index < 0
     or p_color is null or p_color not in ('lamp', 'sage', 'sky', 'rose')
     or char_length(p_note) > 2000 then
    raise exception 'highlight_invalid' using errcode = '22023';
  end if;

  v_at := coalesce(p_at, now());
  if v_at > now() + interval '1 minute' then
    v_at := now();
  end if;
  v_created := least(coalesce(p_created_at, v_at), v_at);

  insert into public.reader_highlights as h
    (id, member_id, entry_id, file_hash, cfi, section_index, color, excerpt, note,
     created_at, updated_at, deleted_at)
  values
    (p_id, v_member, p_entry_id, p_file_hash, p_cfi, p_section_index, p_color,
     case when v_deleted then '' else left(coalesce(p_excerpt, ''), 1000) end,
     case when v_deleted then null else nullif(p_note, '') end,
     v_created, v_at,
     case when v_deleted then v_at end)
  on conflict (id) do update
    set file_hash     = excluded.file_hash,
        cfi           = excluded.cfi,
        section_index = excluded.section_index,
        color         = excluded.color,
        excerpt       = excluded.excerpt,
        note          = excluded.note,
        updated_at    = excluded.updated_at,
        deleted_at    = excluded.deleted_at
    where h.member_id = v_member
      and h.entry_id = excluded.entry_id
      and excluded.updated_at > h.updated_at
  returning h.* into v_row;

  -- Nothing was written. Two things can be behind that, and they are not the
  -- same answer: a newer change of hers is stored already and stands (the normal
  -- case), or the id is in use for a row that is not hers on this entry. The
  -- select below tells them apart because this function is SECURITY DEFINER and
  -- so sees the row a member's own select cannot. Read it against the row's
  -- owner, not through RLS: the collision is a refusal (`highlight_invalid`),
  -- never a policy error, and never "written".
  if v_row.id is null then
    select * into v_row from public.reader_highlights where id = p_id;
    if not found or v_row.member_id <> v_member or v_row.entry_id <> p_entry_id then
      raise exception 'highlight_invalid' using errcode = '22023';
    end if;
  end if;
  return v_row;
end;
$$;

revoke all on function public.save_reader_highlight(uuid, uuid, text, text, integer, text, text, text, boolean, timestamptz, timestamptz) from public, anon;
grant execute on function public.save_reader_highlight(uuid, uuid, text, text, integer, text, text, text, boolean, timestamptz, timestamptz) to authenticated;

comment on function public.save_reader_highlight(uuid, uuid, text, text, integer, text, text, text, boolean, timestamptz, timestamptz) is
  'Issue #131: saves one of the member''s highlights, or its removal (a tombstone with no words), and '
  'returns the row that stands. Last write wins per id: a change older than the stored one is ignored. '
  'An id that is already another member''s, or hers on another entry, is highlight_invalid (22023) on '
  'every PostgreSQL version, not a row-level security error.';
