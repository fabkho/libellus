CREATE OR REPLACE FUNCTION private.guard_pinned_book_work()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pin private.book_identity_pins;
begin
  if tg_op = 'DELETE' then
    select * into v_pin from private.book_identity_pins p where p.book_id = old.book_id;
  else
    select * into v_pin from private.book_identity_pins p where p.book_id = new.book_id;
  end if;
  if not found then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'pinned_book_work_delete' using errcode = '23514';
  end if;
  if new.work_id is distinct from v_pin.work_id
     or new.matched_by is distinct from v_pin.matched_by then
    raise exception 'pinned_book_work_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$function$
;
