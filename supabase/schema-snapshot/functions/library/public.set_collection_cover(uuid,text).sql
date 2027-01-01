CREATE OR REPLACE FUNCTION public.set_collection_cover(p_collection uuid, p_path text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_collection public.collections := public.own_collection(p_collection);
  v_previous   text;
begin
  if p_path is not null then
    if p_path !~ ('^' || v_collection.member_id::text || '/' || v_collection.id::text
                  || '/[0-9a-f]{32}\.(webp|jpg)$') then
      raise exception 'cover_path_invalid' using errcode = '22023';
    end if;
    if not exists (
      select 1 from storage.objects
       where bucket_id = 'collection-covers' and name = p_path
    ) then
      raise exception 'cover_missing' using errcode = '22023';
    end if;
  end if;

  v_previous := v_collection.cover_path;
  update public.collections
     set cover_path = p_path
   where id = v_collection.id;
  return v_previous;
end;
$function$
;
comment on function public.set_collection_cover(p_collection uuid, p_path text) is 'Points the calling member''s Collection at an uploaded custom cover (<member id>/<collection id>/<hash>.webp|jpg in the collection-covers bucket), or clears it (null: mosaic). Returns the previous path.';
