CREATE OR REPLACE FUNCTION public.restore_collection_entry(p_collection uuid, p_entry uuid, p_position integer)
 RETURNS collection_entries
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$
;
comment on function public.restore_collection_entry(p_collection uuid, p_entry uuid, p_position integer) is 'Restores a Library entry to a Collection at its exact prior position (Undo after remove). Returns the collection_entries row; idempotent when the entry is already on the Collection. Refuses another member''s Collection or entry, and a missing, occupied or out-of-range position.';
