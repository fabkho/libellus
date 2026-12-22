-- The daily start/end pair preserves the timeline, but can lose which units were used
-- within the day. Book only the net advances explicitly saved in pages. Existing days
-- still count toward streaks; do not guess page credit for writes made before this column.
alter table public.reading_progress_days add column logged_pages bigint not null default 0;
comment on column public.reading_progress_days.logged_pages is
  'Signed net of explicit page-to-page changes (including a booked first advance from zero); unit conversions do not add pages.';

-- Record the exact delta on the normal (including offline replay) update path.
CREATE OR REPLACE FUNCTION public.update_progress(p_entry_id uuid, p_page integer DEFAULT NULL::integer, p_percent integer DEFAULT NULL::integer, p_set_page_count boolean DEFAULT false, p_page_count integer DEFAULT NULL::integer, p_day date DEFAULT NULL::date, p_clear boolean DEFAULT false)
 RETURNS reading_sessions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_member     uuid := auth.uid();
  v_today      date := (now() at time zone 'utc')::date;
  v_day        date;
  v_override   integer;
  v_book_count integer;
  v_page_count integer;
  v_session    public.reading_sessions;
  v_before     public.reading_sessions;
  v_row        public.reading_progress_days;
  v_page       integer := p_page;
  v_percent    integer := p_percent;
  v_cleared    boolean;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  -- The member's day: hers when it is one some time zone has now.
  v_day := coalesce(p_day, v_today);
  if v_day not between v_today - 1 and v_today + 1 then
    raise exception 'date_invalid' using errcode = '22023';
  end if;
  -- Locked, so progress from two devices lands one after the other.
  select e.page_count_override, b.page_count into v_override, v_book_count
    from public.library_entries e
    join public.books b on b.id = e.book_id
   where e.id = p_entry_id and e.member_id = v_member
     for update of e;
  if not found then
    raise exception 'entry_not_found' using errcode = 'P0002';
  end if;

  select * into v_session from public.reading_sessions
   where entry_id = p_entry_id and outcome is null
     for update;
  if not found then
    raise exception 'not_reading' using errcode = '22023';
  end if;
  v_before := v_session;

  if p_set_page_count then
    if p_page_count is not null and p_page_count not between 1 and 99999 then
      raise exception 'progress_invalid' using errcode = '22023';
    end if;
    -- A total that only repeats the edition's is no override.
    v_override := case when p_page_count is not distinct from v_book_count then null else p_page_count end;
  end if;
  v_page_count := coalesce(v_override, v_book_count);

  -- p_clear takes the read's progress back to none, so it names no value; the
  -- total may go with it (Undo of a first save that also set the total).
  if num_nonnulls(p_page, p_percent) > 1
     or (p_clear and num_nonnulls(p_page, p_percent) > 0)
     or (num_nonnulls(p_page, p_percent) = 0 and not p_set_page_count and not p_clear)
     or (p_page is not null and not public.progress_page_fits(p_page, v_page_count))
     or p_percent not between 0 and 100 then
    raise exception 'progress_invalid' using errcode = '22023';
  end if;

  if p_set_page_count then
    update public.library_entries set page_count_override = v_override where id = p_entry_id;
    perform public.clamp_session_progress(p_entry_id, v_page_count);
  end if;

  -- Cleared: none again (progress_updated_at is null exactly then). The day
  -- books it as a return to 0 in the unit the read had, so the day it undoes
  -- ends where it started and has no row.
  v_cleared := p_clear and num_nonnulls(v_before.progress_page, v_before.progress_percent) = 1;
  if v_cleared then
    v_page    := case when v_before.progress_page is not null then 0 end;
    v_percent := case when v_before.progress_percent is not null then 0 end;
  end if;

  if num_nonnulls(v_page, v_percent) = 1 then
    update public.reading_sessions
       set progress_page       = case when v_cleared then null else p_page end,
           progress_percent    = case when v_cleared then null else p_percent end,
           progress_updated_at = case when v_cleared then null else now() end
     where id = v_session.id
    returning * into v_session;

    -- The day: never before the read's last recorded one.
    select greatest(v_day, max(day)) into v_day
      from public.reading_progress_days where session_id = v_session.id;
    -- A first value well after the start is where the read already was: no day.
    if num_nonnulls(v_before.progress_page, v_before.progress_percent) = 0
       and (v_session.started_on is null or v_day > v_session.started_on + 1) then
      return v_session;
    end if;
    insert into public.reading_progress_days as d
           (session_id, day, start_page, start_percent, end_page, end_percent, logged_pages)
    values (v_session.id, v_day, v_before.progress_page, v_before.progress_percent, v_page, v_percent,
      case when v_page is not null and v_before.progress_percent is null then
        v_page::bigint - coalesce(public.clamp_progress_page(v_before.progress_page, v_page_count), 0)
      else 0 end)
    on conflict (session_id, day) do update
       set end_page = excluded.end_page,
           end_percent = excluded.end_percent,
           logged_pages = d.logged_pages + excluded.logged_pages,
           updated_at = now()
    returning * into v_row;
    -- A day that ends where it started (none counts as page or percent 0) read nothing.
    if coalesce(v_row.start_page, case when v_row.start_percent is null and v_row.end_page is not null then 0 end)
         is not distinct from v_row.end_page
       and coalesce(v_row.start_percent, case when v_row.start_page is null and v_row.end_percent is not null then 0 end)
         is not distinct from v_row.end_percent then
      delete from public.reading_progress_days where session_id = v_row.session_id and day = v_row.day;
    end if;
  else
    select * into v_session from public.reading_sessions where id = v_session.id;
  end if;
  return v_session;
end;
$function$
;

-- Record the exact delta on the explicit day-edit path and re-chain the next day.
CREATE OR REPLACE FUNCTION private.progress_day_write(p_session reading_sessions, p_page_count integer, p_day date, p_page integer, p_percent integer, p_remove boolean)
 RETURNS reading_sessions
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_cur        public.reading_progress_days;
  v_prev       public.reading_progress_days;
  v_next       public.reading_progress_days;
  v_last       public.reading_progress_days;
  v_has_cur    boolean;
  v_has_prev   boolean;
  v_has_next   boolean;
  v_has_last   boolean;
  v_unit       text;
  v_start_page integer;   -- the day's start, as stored
  v_start_pct  integer;
  v_start      integer;   -- and in the unit
  v_cur_end    integer;
  v_p          integer;
  v_lead       boolean;
  v_limit      integer;
  v_lo         integer;
  v_hi         integer;
  v_x          integer;
  v_end_page   integer;   -- where the day ends now, as stored (none after a remove from none)
  v_end_pct    integer;
  v_new_page   integer;
  v_new_pct    integer;
  v_logged_pages bigint;
begin
  select * into v_cur from public.reading_progress_days where session_id = p_session.id and day = p_day;
  v_has_cur := found;
  if p_remove and not v_has_cur then
    return p_session;
  end if;
  select * into v_prev from public.reading_progress_days
   where session_id = p_session.id and day < p_day order by day desc limit 1;
  v_has_prev := found;
  select * into v_next from public.reading_progress_days
   where session_id = p_session.id and day > p_day order by day limit 1;
  v_has_next := found;
  select * into v_last from public.reading_progress_days
   where session_id = p_session.id order by day desc limit 1;
  v_has_last := found;

  v_unit := case
    when p_remove then case when v_cur.end_page is not null then 'page' else 'percent' end
    when p_page is not null then 'page'
    else 'percent'
  end;

  -- The day's start (R2): its own, else where the day before ended, else the base.
  if v_has_cur then
    v_start_page := v_cur.start_page;  v_start_pct := v_cur.start_percent;
  elsif v_has_prev then
    v_start_page := v_prev.end_page;   v_start_pct := v_prev.end_percent;
  elsif v_has_next then
    v_start_page := v_next.start_page; v_start_pct := v_next.start_percent;
  end if;
  v_start := coalesce(private.progress_value_in(v_start_page, v_start_pct, v_unit, p_page_count), 0);

  -- Do the days lead the read's value (R5)? No rows and no value counts as leading.
  v_p := private.progress_value_in(p_session.progress_page, p_session.progress_percent, v_unit, p_page_count);
  v_lead := v_p is not null
            and v_p = case when v_has_last
                           then private.progress_value_in(v_last.end_page, v_last.end_percent, v_unit, p_page_count)
                           else 0 end;

  if p_remove then
    v_x := v_start;
  else
    -- The range (R3), widened to the row's own end, then the clamp (lo wins over hi).
    v_limit := case when v_unit = 'page' then p_page_count else 100 end;
    v_hi := case
      when v_has_next then private.progress_value_in(v_next.end_page, v_next.end_percent, v_unit, p_page_count)
      when v_lead then v_limit
      else v_p
    end;
    v_hi := least(v_hi, v_limit);
    v_lo := v_start;
    v_x := coalesce(p_page, p_percent);
    if v_has_cur then
      v_cur_end := private.progress_value_in(v_cur.end_page, v_cur.end_percent, v_unit, p_page_count);
      v_lo := least(v_lo, v_cur_end);
      if v_hi is not null then
        v_hi := greatest(v_hi, v_cur_end);
      end if;
    end if;
    v_x := greatest(least(v_x, v_hi), v_lo);
    if v_has_cur and v_cur_end = v_x then
      return p_session;                                     -- R9: the end it has (after the clamp too)
    end if;
  end if;

  if v_x = v_start then
    -- R6: the day ends where it starts, so it has no row.
    if not v_has_cur then
      return p_session;
    end if;
    delete from public.reading_progress_days where session_id = p_session.id and day = p_day;
    v_end_page := v_start_page;
    v_end_pct  := v_start_pct;
  else
    v_end_page := case when v_unit = 'page' then v_x end;
    v_end_pct  := case when v_unit = 'percent' then v_x end;
    -- On the bound it was clamped to or set at (equal in the unit): the bound's STORED value, so
    -- the day ends exactly where the next day ended (it goes below, and the day after it still
    -- starts where this one ends) or exactly at the read's value (the days then lead it in both
    -- units). Otherwise a percent could stop a page short of the page it stands for.
    if v_has_next
       and v_x = private.progress_value_in(v_next.end_page, v_next.end_percent, v_unit, p_page_count) then
      v_end_page := v_next.end_page;
      v_end_pct  := v_next.end_percent;
    elsif not v_has_next and not v_lead and v_x = v_p
          and num_nonnulls(p_session.progress_page, p_session.progress_percent) = 1 then
      v_end_page := p_session.progress_page;
      v_end_pct  := p_session.progress_percent;
    end if;
    -- Do not convert a percent endpoint to manufacture a page delta.
    v_logged_pages := coalesce(v_cur.logged_pages, 0) +
      case when v_end_page is not null and v_unit = 'page' then
        case
          when v_has_cur and v_cur.end_page is not null then v_end_page::bigint - v_cur.end_page
          when not v_has_cur and v_start_pct is null then v_end_page::bigint - coalesce(v_start_page, 0)
          else 0
        end
      else 0 end;
    if v_has_cur then
      update public.reading_progress_days
         set end_page = v_end_page, end_percent = v_end_pct, logged_pages = v_logged_pages, updated_at = now()
       where session_id = p_session.id and day = p_day;
    else
      insert into public.reading_progress_days (session_id, day, start_page, start_percent, end_page, end_percent, logged_pages)
      values (p_session.id, p_day, v_start_page, v_start_pct, v_end_page, v_end_pct, v_logged_pages);
    end if;
  end if;

  -- R4: the next day starts where this one ends now; a next day that then reads nothing goes.
  if v_has_next then
    if private.progress_value_in(v_end_page, v_end_pct, v_unit, p_page_count)
       = private.progress_value_in(v_next.end_page, v_next.end_percent, v_unit, p_page_count) then
      delete from public.reading_progress_days where session_id = p_session.id and day = v_next.day;
    elsif (v_next.start_page, v_next.start_percent) is distinct from (v_end_page, v_end_pct) then
      update public.reading_progress_days
         set start_page = v_end_page, start_percent = v_end_pct, updated_at = now()
       where session_id = p_session.id and day = v_next.day;
    end if;
  end if;

  -- R5: the read's value follows only a latest day the days lead with; written only when it
  -- changes, so nothing else (the buddy Section trigger) runs for a day that leaves it alone.
  if not v_lead
     or exists (select 1 from public.reading_progress_days where session_id = p_session.id and day > p_day) then
    return p_session;
  end if;
  if num_nonnulls(v_end_page, v_end_pct) = 0 then
    if num_nonnulls(p_session.progress_page, p_session.progress_percent) = 0 then
      return p_session;
    end if;
    update public.reading_sessions
       set progress_page = null, progress_percent = null, progress_updated_at = null
     where id = p_session.id
    returning * into p_session;
    return p_session;
  end if;
  v_new_page := public.clamp_progress_page(v_end_page, p_page_count);
  v_new_pct  := v_end_pct;
  if v_p is not distinct from private.progress_value_in(v_new_page, v_new_pct, v_unit, p_page_count)
     and num_nonnulls(p_session.progress_page, p_session.progress_percent) = 1 then
    return p_session;
  end if;
  update public.reading_sessions
     set progress_page = v_new_page,
         progress_percent = v_new_pct,
         progress_updated_at = coalesce(progress_updated_at, now())
   where id = p_session.id
  returning * into p_session;
  return p_session;
end;
$function$
;

-- Home reads the recorded page deltas; the progress endpoints still determine streaks.
CREATE OR REPLACE FUNCTION public.home_reading_stats(p_today date)
 RETURNS TABLE(pages_today bigint, streak_days integer, finished_today bigint, goal_pages integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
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
    (select g.daily_pages from public.reading_goals g where g.member_id = owner.id)
  from owner
  where owner.id is not null and p_today between date '0001-01-01' and date '9999-12-31';
$function$
;
