CREATE OR REPLACE FUNCTION public.catalogue_check_mismatch(p_book uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_found boolean;
begin
  -- An owner's edit is not evidence that the ISBN names another Book. Keep the
  -- row and every key visible as stored rather than clearing its ISBN and hiding
  -- it as unverified; untouched rows keep the original mismatch rule.
  update public.books
     set checked_at = now(), check_failed = false, check_unknown = true, description = null
   where id = p_book and owner_id is null and checked_at is null
     and coalesce(cardinality(owner_edited_fields), 0) > 0;
  v_found := found;
  if v_found then
    delete from private.catalogue_check_state where book_id = p_book;
    return true;
  end if;

  update public.books
     set checked_at = now(), check_failed = true, description = null,
         isbn13 = null, isbn10 = null, apple_id = null,
         openlibrary_edition_key = null, openlibrary_work_key = null
   where id = p_book and owner_id is null and checked_at is null
     and coalesce(cardinality(owner_edited_fields), 0) = 0;
  v_found := found;
  delete from private.catalogue_check_state where book_id = p_book;
  return v_found;
end;
$function$
;
