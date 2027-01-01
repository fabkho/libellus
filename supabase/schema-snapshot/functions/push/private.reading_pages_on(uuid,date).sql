CREATE OR REPLACE FUNCTION private.reading_pages_on(p_member uuid, p_day date)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select coalesce(sum(greatest(0, case
    when d.start_percent is null and d.end_page is not null
      then least(d.logged_pages, d.end_page::bigint - coalesce(d.start_page, 0))
    else d.logged_pages
  end)), 0)::bigint
  from public.reading_progress_days d
  join public.reading_sessions s on s.id = d.session_id
  join public.library_entries e on e.id = s.entry_id
  where e.member_id = p_member and d.day = p_day and d.logged_pages > 0
$function$
;
