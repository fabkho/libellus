CREATE OR REPLACE FUNCTION private.push_event_url(p_kind text, p_subject_id uuid, p_subject_date date, p_member uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_path text;
begin
  if p_kind in ('follow_request', 'follow_accepted') then return '/friends/people'; end if;
  if p_kind = 'like' then return '/friends'; end if;
  if p_kind = 'reading_goal' then return '/'; end if;
  if p_kind = 'note_reply' and p_subject_id is not null then
    select '/notes/' || r.book_id::text ||
           case when sec.id is null then ''
                when sec.kind = 'end' then '/whole'
                else '/' || sec.position::text
           end
      into v_path
      from public.room_messages m
      join public.rooms r on r.id = m.room_id
      left join public.room_sections sec on sec.id = m.section_id
     where m.id = p_subject_id;
    return coalesce(v_path, '/');
  end if;
  if p_kind = 'buddy_invite' and p_subject_id is not null then
    return '/friends';
  end if;
  if p_kind = 'buddy_reply' and p_subject_id is not null then
    select '/together/' || m.buddy_read_id::text into v_path from public.buddy_messages m where m.id = p_subject_id;
    return coalesce(v_path, '/friends');
  end if;
  return '/';
end
$function$
;
