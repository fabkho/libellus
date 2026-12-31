-- Friends social: reading-progress and follow-graph switches (plan §4.1–4.3, owner defaults on).
-- Additive only: two defaulted columns on public.social_settings (existing rows read true, no
-- update/backfill) and replaced bodies of private.social_of, private.my_social_json,
-- public.set_social_sections and public.member_profile. member_profile gains sections.progress,
-- sections.follows, follows counts and per-read progress; the closed shape is unchanged.
-- private.social_of's positional row() must match the table's column order (the new columns are
-- appended at the end).

set local lock_timeout = '5s';

alter table public.social_settings
  add column if not exists show_progress boolean not null default true,
  add column if not exists show_follows  boolean not null default true;

comment on column public.social_settings.show_progress is
  'Friends social: share current reading progress and recent progress days with members who can see the profile. On by default.';
comment on column public.social_settings.show_follows is
  'Friends social: share accepted following/followers counts and lists with members who can see the profile. On by default.';

-- Her settings, or the defaults (public, every section on, no link) when she has no row.
-- Column order: member_id, private, show_reading, show_want, show_finished, show_ratings,
-- show_reviews, show_abandoned, show_year, follow_token, updated_at, show_progress, show_follows.
create or replace function private.social_of(p_member uuid)
returns public.social_settings
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_row public.social_settings;
begin
  select * into v_row from public.social_settings where member_id = p_member;
  if not found then
    v_row := row(p_member, false, true, true, true, true, true, true, true, null, now(), true, true)::public.social_settings;
  end if;
  return v_row;
end;
$$;

-- The caller's own settings JSON: the new switches are always present.
create or replace function private.my_social_json(p_member uuid)
returns jsonb
language sql
stable
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'private', s.private,
    'sections', jsonb_build_object(
      'reading', s.show_reading, 'want', s.show_want, 'finished', s.show_finished,
      'ratings', s.show_ratings, 'reviews', s.show_reviews, 'abandoned', s.show_abandoned,
      'year', s.show_year, 'progress', s.show_progress, 'follows', s.show_follows),
    'link', s.follow_token,
    'requests', (select count(*) from public.follows f
                  where f.followee_id = p_member and f.accepted_at is null and f.declined_at is null)
  )
  from (select (private.social_of(p_member)).*) s
$$;

-- Writes the caller's section switches; progress and follows join the seven reading switches.
create or replace function public.set_social_sections(p_sections jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_member uuid := auth.uid();
  v_key    text;
begin
  if v_member is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_sections is null or jsonb_typeof(p_sections) <> 'object' then
    raise exception 'social_sections_invalid' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_sections) loop
    if v_key not in ('reading', 'want', 'finished', 'ratings', 'reviews', 'abandoned', 'year', 'progress', 'follows')
       or jsonb_typeof(p_sections -> v_key) <> 'boolean' then
      raise exception 'social_sections_invalid' using errcode = '22023';
    end if;
  end loop;

  perform private.social_ensure(v_member);
  update public.social_settings
     set show_reading   = coalesce((p_sections ->> 'reading')::boolean, show_reading),
         show_want      = coalesce((p_sections ->> 'want')::boolean, show_want),
         show_finished  = coalesce((p_sections ->> 'finished')::boolean, show_finished),
         show_ratings   = coalesce((p_sections ->> 'ratings')::boolean, show_ratings),
         show_reviews   = coalesce((p_sections ->> 'reviews')::boolean, show_reviews),
         show_abandoned = coalesce((p_sections ->> 'abandoned')::boolean, show_abandoned),
         show_year      = coalesce((p_sections ->> 'year')::boolean, show_year),
         show_progress  = coalesce((p_sections ->> 'progress')::boolean, show_progress),
         show_follows   = coalesce((p_sections ->> 'follows')::boolean, show_follows),
         updated_at     = now()
   where member_id = v_member;
  return private.my_social_json(v_member);
end;
$$;

-- Accepted, non-blocked follow counts of p_owner as p_caller may see them. The same predicate as
-- public.member_follows so counts and lists agree (accepted only, self never counted, rows blocked
-- with the caller excluded on both sides).
create or replace function private.member_follow_counts(p_caller uuid, p_owner uuid)
returns jsonb
language sql
stable
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'following', (
      select count(*) from public.follows f
       where f.follower_id = p_owner and f.accepted_at is not null
         and f.followee_id <> p_owner
         and not private.blocked_either(p_caller, f.followee_id)),
    'followers', (
      select count(*) from public.follows f
       where f.followee_id = p_owner and f.accepted_at is not null
         and f.follower_id <> p_owner
         and not private.blocked_either(p_caller, f.follower_id))
  )
$$;

create or replace function public.member_profile(p_member uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private, pg_temp
as $$
declare
  v_caller   uuid := auth.uid();
  v_s        public.social_settings;
  v_follow   public.follows;
  v_state    text;
  v_card     jsonb;
  v_since    date;
  v_read     bigint;
  v_reading  bigint;
  v_want     bigint;
  v_readings jsonb := '[]'::jsonb;
  v_wants    jsonb := '[]'::jsonb;
  v_finished jsonb := '[]'::jsonb;
begin
  if v_caller is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.reachable(v_caller, p_member) then
    return null;
  end if;

  v_s := private.social_of(p_member);
  v_card := private.member_card(v_caller, p_member);

  select * into v_follow from public.follows
   where follower_id = v_caller and followee_id = p_member;
  v_state := case
    when not found then 'none'
    when v_follow.accepted_at is not null then 'following'
    else 'requested'              -- asked, or declined: the asker cannot tell
  end;

  if not private.visible(v_caller, p_member) then
    return jsonb_build_object('member', v_card, 'private', v_s.private, 'state', v_state, 'visible', false);
  end if;

  -- The earliest start or end of a closed read she shows (an off section shows no date either).
  select min(least(s.started_on, s.ended_on)) into v_since
    from public.library_entries e
    join public.reading_sessions s on s.entry_id = e.id
   where e.member_id = p_member and not e.hidden
     and ((s.outcome = 'finished' and v_s.show_finished)
          or (s.outcome = 'abandoned' and v_s.show_abandoned));

  if v_s.show_finished then
    select count(*) into v_read
      from public.library_entries e
     where e.member_id = p_member and not e.hidden
       and exists (select 1 from public.reading_sessions s
                    where s.entry_id = e.id and s.outcome = 'finished');

    select coalesce(jsonb_agg(
             jsonb_build_object(
               'book', private.social_book_json(b),
               'endedOn', f.ended_on,
               'rating', case when v_s.show_ratings then f.rating end,
               'review', case when v_s.show_reviews then f.review end,
               'sessionId', f.session_id,
               'spoilers', (v_s.show_reviews and f.review is not null and f.review_spoilers),
               'folded', (v_s.show_reviews and f.review is not null
                          and private.review_folded(v_caller, p_member, f.book_id, f.review_spoilers)),
               'likes', private.like_count(f.session_id),
               'liked', private.liked_by(v_caller, f.session_id)
             ) order by f.ended_on desc nulls last, f.created_at desc), '[]'::jsonb)
      into v_finished
      from (
        select x.* from (
          select distinct on (e.id) e.book_id, s.ended_on, s.rating, s.review, s.created_at,
                 s.id as session_id, s.review_spoilers
            from public.library_entries e
            join public.reading_sessions s on s.entry_id = e.id and s.outcome = 'finished'
           where e.member_id = p_member and not e.hidden
           order by e.id, s.ended_on desc nulls last, s.created_at desc
        ) x
        order by x.ended_on desc nulls last, x.created_at desc
        limit 12
      ) f
      join public.books b on b.id = f.book_id;
  end if;

  if v_s.show_reading then
    select count(*) into v_reading
      from public.library_entries e
     where e.member_id = p_member and not e.hidden
       and exists (select 1 from public.reading_sessions s
                    where s.entry_id = e.id and s.outcome is null);

    select coalesce(jsonb_agg(
             jsonb_build_object(
               'book', private.social_book_json(b),
               'startedOn', r.started_on,
               'progress', case
                 when v_s.show_progress then jsonb_build_object(
                   'page', r.progress_page,
                   'percent', r.progress_percent,
                   'total', coalesce(r.page_count_override, r.page_count))
               end)
             order by r.started_on desc nulls last, r.created_at desc), '[]'::jsonb)
      into v_readings
      from (
        select e.book_id, s.started_on, s.created_at, s.progress_page, s.progress_percent,
               e.page_count_override, b.page_count
          from public.library_entries e
          join public.reading_sessions s on s.entry_id = e.id and s.outcome is null
          join public.books b on b.id = e.book_id
         where e.member_id = p_member and not e.hidden
         order by s.started_on desc nulls last, s.created_at desc
         limit 6
      ) r
      join public.books b on b.id = r.book_id;
  end if;

  if v_s.show_want then
    select count(*) into v_want
      from public.library_entries e
     where e.member_id = p_member and not e.hidden and e.status = 'want_to_read';

    select coalesce(jsonb_agg(
             jsonb_build_object('book', private.social_book_json(b), 'addedOn', w.added_at::date)
             order by w.added_at desc, w.id desc), '[]'::jsonb)
      into v_wants
      from (
        select e.id, e.book_id, e.added_at
          from public.library_entries e
         where e.member_id = p_member and not e.hidden and e.status = 'want_to_read'
         order by e.added_at desc, e.id desc
         limit 12
      ) w
      join public.books b on b.id = w.book_id;
  end if;

  return jsonb_build_object(
    'member', v_card,
    'private', v_s.private,
    'state', v_state,
    'visible', true,
    'followsYou', exists (select 1 from public.follows
                           where follower_id = p_member and followee_id = v_caller
                             and accepted_at is not null),
    'sections', jsonb_build_object(
      'reading', v_s.show_reading, 'want', v_s.show_want, 'finished', v_s.show_finished,
      'ratings', v_s.show_ratings, 'reviews', v_s.show_reviews, 'abandoned', v_s.show_abandoned,
      'year', v_s.show_year, 'progress', v_s.show_progress, 'follows', v_s.show_follows),
    'since', v_since,
    'counts', jsonb_build_object('read', v_read, 'reading', v_reading, 'want', v_want),
    'follows', case
      when v_s.show_follows then private.member_follow_counts(v_caller, p_member)
      else jsonb_build_object('following', null, 'followers', null)
    end,
    'reading', v_readings,
    'want', v_wants,
    'finished', v_finished
  );
end;
$$;

revoke all on function private.member_follow_counts(uuid, uuid) from public, anon, authenticated;
