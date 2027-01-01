-- Undo a swipe-remove on a Collection: put a Library entry back where it was.
--
-- `restore_collection_entry(p_collection, p_entry, p_position)` adds the
-- member's Library entry to the Collection at the exact prior position. It is
-- the inverse of `remove_from_collection`, which leaves the other positions
-- alone (gaps are fine); restoring at the gap puts the order back as it was.
--
-- Rules, matching the other collection functions:
--   * The Collection must be the caller's (`own_collection` locks it for the
--     transaction, as add/remove/reorder do, so positions are assigned one
--     call at a time).
--   * The entry must be in the caller's Library; another member's entry is
--     not found just like a missing one.
--   * `p_position` must be 1 … (the Collection's highest position + 1). It
--     may fill a gap left by an earlier remove; it may not jump past the end
--     or take a position another entry already has.
--   * Idempotent: if the entry is already on the Collection, the existing
--     membership row is returned unchanged (a retried Undo changes nothing).
--   * The inserted row fires `collection_entries_touch`, so the Collection's
--     `updated_at` moves exactly as it does for add/remove/reorder. The
--     returned row is the restored `collection_entries` row.
--
-- Refusals, as stable messages (mapped by the client):
--   not_signed_in    42501  no member behind the call
--   collection_missing P0002  not one of the caller's Collections
--   entry_missing    P0002  no such entry in the caller's Library
--   position_invalid 22023  position missing, below 1, or past the end
--   position_taken   23505  another entry on the Collection has that position

create function public.restore_collection_entry(
  p_collection uuid,
  p_entry      uuid,
  p_position   integer
)
returns public.collection_entries
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_collection public.collections := public.own_collection(p_collection);
  v_restored   public.collection_entries;
begin
  if p_entry is null or not exists (
    select 1 from public.library_entries
     where id = p_entry and member_id = v_collection.member_id
  ) then
    raise exception 'entry_missing' using errcode = 'P0002';
  end if;

  select * into v_restored
    from public.collection_entries
   where collection_id = v_collection.id and entry_id = p_entry;
  if found then
    return v_restored;
  end if;

  if p_position is null or p_position < 1 then
    raise exception 'position_invalid' using errcode = '22023';
  end if;

  if p_position > coalesce(
       (select max(position) from public.collection_entries where collection_id = v_collection.id),
       0) + 1 then
    raise exception 'position_invalid' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.collection_entries
     where collection_id = v_collection.id and position = p_position
  ) then
    raise exception 'position_taken' using errcode = '23505';
  end if;

  insert into public.collection_entries (collection_id, entry_id, position)
  values (v_collection.id, p_entry, p_position)
  returning * into v_restored;

  return v_restored;
end;
$$;

comment on function public.restore_collection_entry(uuid, uuid, integer) is
  'Restores a Library entry to a Collection at its exact prior position (Undo after remove). Returns the '
  'collection_entries row; idempotent when the entry is already on the Collection. Refuses another member''s '
  'Collection or entry, and a missing, occupied or out-of-range position.';

revoke all on function public.restore_collection_entry(uuid, uuid, integer) from public, anon;
grant execute on function public.restore_collection_entry(uuid, uuid, integer) to authenticated;
