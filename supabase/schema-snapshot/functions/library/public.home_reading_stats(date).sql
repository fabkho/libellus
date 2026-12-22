CREATE OR REPLACE FUNCTION public.home_reading_stats(p_today date)
 RETURNS TABLE(pages_today bigint, streak_days integer, finished_today bigint, goal_pages integer, pages_this_week bigint, goal_weekly_pages integer, books_this_year bigint, goal_yearly_books integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  with recursive owner as (
    select
      auth.uid() as id,
      date_trunc('week', p_today)::date as week_start,
      date_trunc('year', p_today)::date as year_start
  ),
  streak(day, active) as (
    select p_today + 1, false from owner
    where id is not null and p_today between date '0001-01-01' and date '9999-12-31'
    union all
    select previous.day - 1, logged.active
    from streak previous
    cross join lateral (
      select exists (
        select 1 from public.reading_progress_days d
        join public.reading_sessions s on s.id = d.session_id
        join public.library_entries e on e.id = s.entry_id
        left join public.books b on b.id = e.book_id and (
          (d.end_page is not null and d.start_percent is not null)
          or (d.end_percent is not null and d.start_page is not null)
        )
        where d.day = previous.day - 1 and e.member_id = (select id from owner)
          and case
            -- A unit switch can establish direction when the page count is known,
            -- but never contributes estimated pages to the daily total below.
            when d.end_page is not null and d.start_percent is not null then
              d.end_page > round(d.start_percent::numeric * coalesce(e.page_count_override, b.page_count) / 100.0)
            when d.end_percent is not null and d.start_page is not null then
              d.end_percent > round(d.start_page * 100.0 / nullif(coalesce(e.page_count_override, b.page_count), 0))
            when d.end_page is not null then d.end_page > coalesce(d.start_page, 0)
            else d.end_percent > coalesce(d.start_percent, 0)
          end
      ) or exists (
        select 1 from public.reading_sessions s
        join public.library_entries e on e.id = s.entry_id
        where s.outcome = 'finished' and s.ended_on = previous.day - 1
          and e.member_id = (select id from owner)
      ) as active
    ) logged
    -- Look back only to the first gap. Today may still be open, but yesterday cannot be skipped.
    where logged.active or previous.day = p_today + 1
  )
  select
    (
      -- A day edit may move the start forward. Credit no more than the remaining
      -- exact page span, without erasing logged pages if that edit is undone.
      select coalesce(sum(greatest(0, case
        when d.start_percent is null and d.end_page is not null
          then least(d.logged_pages, d.end_page::bigint - coalesce(d.start_page, 0))
        else d.logged_pages
      end)), 0)::bigint
      from public.reading_progress_days d
      join public.reading_sessions s on s.id = d.session_id
      join public.library_entries e on e.id = s.entry_id
      where e.member_id = owner.id and d.day = p_today and d.logged_pages > 0
    ),
    (select count(*)::integer from streak where active),
    (
      select count(*) from public.reading_sessions s
      join public.library_entries e on e.id = s.entry_id
      where e.member_id = owner.id and s.outcome = 'finished' and s.ended_on = p_today
    ),
    (select g.daily_pages from public.reading_goals g where g.member_id = owner.id),
    (
      -- Calendar week (Monday to Sunday) of the device-local today, exact logged pages only.
      select coalesce(sum(greatest(0, case
        when d.start_percent is null and d.end_page is not null
          then least(d.logged_pages, d.end_page::bigint - coalesce(d.start_page, 0))
        else d.logged_pages
      end)), 0)::bigint
      from public.reading_progress_days d
      join public.reading_sessions s on s.id = d.session_id
      join public.library_entries e on e.id = s.entry_id
      where e.member_id = owner.id and d.logged_pages > 0
        and d.day >= owner.week_start and d.day <= p_today
    ),
    (select g.weekly_pages from public.reading_goals g where g.member_id = owner.id),
    (
      select count(*) from public.reading_sessions s
      join public.library_entries e on e.id = s.entry_id
      where e.member_id = owner.id and s.outcome = 'finished'
        and s.ended_on >= owner.year_start
        and s.ended_on < (owner.year_start + interval '1 year')::date
    ),
    (select g.yearly_books from public.reading_goals g where g.member_id = owner.id)
  from owner
  where owner.id is not null and p_today between date '0001-01-01' and date '9999-12-31';
$function$
;
