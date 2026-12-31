-- Friends social D3: public.member_reading_log (plan §4.5).
-- Additive only: one read-only security-definer RPC; no table grants or RLS change.
-- Returns progress days of the last N days (default 7, clamped 1..30) for a visible member whose
-- show_progress is on, honoring hidden entries and the per-read-state switches; rows capped at 60
-- by default (max 100), newest day first. Never returns session ids, entry ids, outcomes or
-- updated timestamps.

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
               'total', r.total)
             order by r.day desc, r.session_id desc)
      from (
        select d.day, d.session_id, d.start_page, d.start_percent, d.end_page, d.end_percent,
               b as book, coalesce(e.page_count_override, b.page_count) as total
          from public.reading_progress_days d
          join public.reading_sessions s on s.id = d.session_id
          join public.library_entries e on e.id = s.entry_id
          join public.books b on b.id = e.book_id
         where e.member_id = p_member and not e.hidden
           and d.day >= current_date - (v_days - 1)
           and d.day <= current_date
           and ((s.outcome is null and v_s.show_reading)
                or (s.outcome = 'finished' and v_s.show_finished)
                or (s.outcome = 'abandoned' and v_s.show_abandoned))
         order by d.day desc, d.session_id desc
         limit v_limit
      ) r
  ), '[]'::jsonb);
end;
$$;

comment on function public.member_reading_log(uuid, integer, integer) is
  'Friends social: recent progress days of a visible member with show_progress on, honoring hidden entries and per-read-state switches; null when not allowed.';

revoke all on function public.member_reading_log(uuid, integer, integer) from public, anon;
grant execute on function public.member_reading_log(uuid, integer, integer) to authenticated;
