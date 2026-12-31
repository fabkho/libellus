CREATE OR REPLACE FUNCTION private.guard_pinned_book()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
