CREATE OR REPLACE FUNCTION private.guard_pinned_book_work()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
