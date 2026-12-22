-- Private Home stats, on the calendar day sent by the reader's device.
create table public.reading_goals (
  member_id uuid primary key references auth.users(id) on delete cascade,
  daily_pages integer not null check (daily_pages between 1 and 9999)
);

alter table public.reading_goals enable row level security;
revoke all on table public.reading_goals from public, anon, authenticated;
grant select, insert, update, delete on table public.reading_goals to authenticated;
create policy reading_goals_own on public.reading_goals to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

-- Let the Home query start from the day, without paging through a member's history.
create index reading_progress_days_by_day on public.reading_progress_days (day, session_id);
create index reading_sessions_finished_by_day on public.reading_sessions (ended_on, entry_id)
  where outcome = 'finished' and ended_on is not null;

create function public.home_reading_stats(p_today date)
returns table (pages_today bigint, streak_days integer, finished_today bigint, goal_pages integer)
language sql stable security invoker
set search_path = pg_catalog
as $$
  with recursive owner as (select auth.uid() as id),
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
      select coalesce(sum(d.end_page - coalesce(d.start_page, 0)), 0)
      from public.reading_progress_days d
      join public.reading_sessions s on s.id = d.session_id
      join public.library_entries e on e.id = s.entry_id
      where e.member_id = owner.id and d.day = p_today and d.start_percent is null
        and d.end_page > coalesce(d.start_page, 0)
    ),
    (select count(*)::integer from streak where active),
    (
      select count(*) from public.reading_sessions s
      join public.library_entries e on e.id = s.entry_id
      where e.member_id = owner.id and s.outcome = 'finished' and s.ended_on = p_today
    ),
    (select g.daily_pages from public.reading_goals g where g.member_id = owner.id)
  from owner
  where owner.id is not null and p_today between date '0001-01-01' and date '9999-12-31';
$$;

revoke all on function public.home_reading_stats(date) from public, anon, authenticated;
grant execute on function public.home_reading_stats(date) to authenticated;
