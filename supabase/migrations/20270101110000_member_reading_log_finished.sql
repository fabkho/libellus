-- Friends social D3 follow-up: public.member_reading_log includes finished reads on their finish day.
-- Additive only: replaces one read-only security-definer RPC; no table, row, grant or RLS change.
-- A finished session (outcome = 'finished', ended_on in the window) whose ended_on has no
-- reading_progress_days row contributes a finish-event row on ended_on (finishing writes no progress day).
-- Every row carries `finished` (true for finished sessions, false otherwise) so the client can keep a
-- zero-movement finish row and label it Finished. Progress days of finished sessions keep their values
-- and are marked finished too. DNF/abandoned finish days are out of scope. Finish rows use the session's
-- stored final progress, else its latest progress day's end, else no end, with start = end (zero movement).
-- Never returns session ids, entry ids, outcomes, DNF reasons, review text or timestamps.

create or replace function public.member_reading_log(
  p_member uuid,
  p_days   integer default 7,
  p_limit  integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_caller uuid := auth.uid();
  v_s      public.social_settings;
  v_days   integer;
  v_limit  integer;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if not private.visible(v_caller, p_member) then
    return null;
  end if;
  v_s := private.social_of(p_member);
  if not v_s.show_progress then
    return null;
  end if;
  v_days := least(greatest(coalesce(p_days, 7), 1), 30);
  v_limit := least(greatest(coalesce(p_limit, 60), 1), 100);

  return coalesce((
    select jsonb_agg(
             jsonb_build_object(
               'day', r.day,
               'book', private.social_book_json(r.book),
               'startPage', r.start_page,
               'startPercent', r.start_percent,
               'endPage', r.end_page,
               'endPercent', r.end_percent,
               'total', r.total,
               'finished', r.finished)
             order by r.day desc, r.session_id desc)
      from (
        (select d.day, d.session_id, d.start_page, d.start_percent, d.end_page, d.end_percent,
                b as book, coalesce(e.page_count_override, b.page_count) as total,
                coalesce(s.outcome = 'finished', false) as finished
           from public.reading_progress_days d
           join public.reading_sessions s on s.id = d.session_id
           join public.library_entries e on e.id = s.entry_id
           join public.books b on b.id = e.book_id
          where e.member_id = p_member and not e.hidden
            and d.day >= current_date - (v_days - 1)
            and d.day <= current_date
            and ((s.outcome is null and v_s.show_reading)
                 or (s.outcome = 'finished' and v_s.show_finished)
                 or (s.outcome = 'abandoned' and v_s.show_abandoned)))
        union all
        (select f.day, f.session_id, f.end_page as start_page, f.end_percent as start_percent,
                f.end_page, f.end_percent, f.book, f.total, true as finished
           from (
             select s.ended_on as day, s.id as session_id,
                    case when s.progress_page is not null then s.progress_page
                         when s.progress_percent is not null then null
                         else l.end_page end as end_page,
                    case when s.progress_percent is not null then s.progress_percent
                         when s.progress_page is not null then null
                         else l.end_percent end as end_percent,
                    b as book, coalesce(e.page_count_override, b.page_count) as total
               from public.reading_sessions s
               join public.library_entries e on e.id = s.entry_id
               join public.books b on b.id = e.book_id
               left join lateral (
                 select d.end_page, d.end_percent
                   from public.reading_progress_days d
                  where d.session_id = s.id
                  order by d.day desc
                  limit 1
               ) l on true
              where s.outcome = 'finished' and v_s.show_finished
                and s.ended_on is not null
                and e.member_id = p_member and not e.hidden
                and s.ended_on >= current_date - (v_days - 1)
                and s.ended_on <= current_date
                and not exists (
                  select 1 from public.reading_progress_days d
                   where d.session_id = s.id and d.day = s.ended_on)
           ) f)
        order by day desc, session_id desc
        limit v_limit
      ) r
  ), '[]'::jsonb);
end;
$$;

comment on function public.member_reading_log(uuid, integer, integer) is
  'Friends social: recent progress days and finished-read finish-day events of a visible member with show_progress on, honoring hidden entries and per-read-state switches; rows carry finished and never ids, outcomes, reasons, reviews or timestamps; null when not allowed.';

revoke all on function public.member_reading_log(uuid, integer, integer) from public, anon;
grant execute on function public.member_reading_log(uuid, integer, integer) to authenticated;
