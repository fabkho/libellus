-- invite_code_status is the only call a visitor makes before she has an account, and it was an
-- oracle: no rate limit at all, and one of four byte-exact verdicts (valid, missing, expired,
-- exhausted, invalid) for any code typed at it over raw PostgREST. public.invite_codes takes
-- owner-chosen codes of 4 characters (invite_codes_code_len, 4 to 32; create_invite_code accepts
-- any p_code), and 4 characters is a small space: one fast caller could walk it and learn every
-- live code before the first friend is invited. Two floors, both for codes minted and calls made
-- from now on; nothing that exists is touched.
--
-- 1. The checks are counted. private.invite_checks holds one row per call, in the shape of
--    private.waitlist_joins (the ledger join_waitlist draws on; note_calls keys on a member and
--    waitlist_joins is join_waitlist's own budget, so neither could serve — no new kind of
--    mechanism, the same call ledger the other limits use). The caller is who join_waitlist says a
--    signed-out caller is: a salted hash of the address the request came from
--    (private.client_error_salt; the address itself is never kept), 'unknown' when there is none.
--    The limits come before the code is judged, exactly as join_waitlist orders it, so a refusal
--    never says a thing about the code:
--
--    * 20 checks an hour per caller. A person types one code at the form, gets a wrong one back and
--      tries again; 20 leaves room for mistypes and for several signups behind one shared address
--      (a household, a cafe's wifi), and cuts a single-address sweep to 480 guesses a day.
--    * 200 an hour for all callers together, because one caller can be many addresses — the same
--      reason join_waitlist has a global cap: a spread-out sweep is capped at 4 800 a day, which
--      the length floor below makes worthless anyway.
--
--    Over a limit raises `rate_limited` (PT429, which PostgREST answers as HTTP 429 — the shape
--    private.feedback_rate_limit and the note rate clock raise in), which the sign-up form words
--    as auth.error.rate_limited ("Too many attempts. Please wait a moment."). The function is no
--    longer `stable`: it writes its own count. Rows older than a day are forgotten by the next
--    call, as join_waitlist forgets its own.
--
-- 2. The code floor is 8 characters. create_invite_code is where codes are minted (the owner's
--    script, and owner_waitlist_prepare_invite — which generates 8 characters and a hyphen anyway,
--    so the waitlist pipeline is untouched), so it refuses a p_code of 7 characters or fewer with
--    `invite_code_too_short` (check_violation, the signup gate's family). The table's CHECK stays
--    4 to 32 on purpose: a tighter one would fail against a short code that already exists the
--    moment that code is used — consuming one is `update … set uses = uses + 1`, which re-tests
--    every CHECK, even a NOT VALID one — and would turn a live short code into a confirmation-time
--    failure, exactly what "never alter a member's live code" forbids. A short row that predates
--    this migration therefore stays exactly as it is: still judged, still consumable; only its
--    like can never be minted again.

-- What the limits count: a caller's key and when, without the address it came from. Forgotten after a day.
create table private.invite_checks (
  id         bigint generated always as identity primary key,
  caller_key text not null,
  created_at timestamptz not null default now()
);

create index invite_checks_caller_created_at on private.invite_checks (caller_key, created_at);
create index invite_checks_created_at on private.invite_checks (created_at);

comment on table private.invite_checks is
  'One row per call of invite_code_status, with its caller''s salted key and the time: the hourly limits of the '
  'invite oracle. Holds no address and is emptied of rows older than a day by invite_code_status itself.';

alter table private.invite_checks enable row level security;
revoke all on private.invite_checks from public, anon, authenticated;

-- The pre-flight for the sign-up form, as it was, with the limits in front of the verdict.
create or replace function public.invite_code_status(p_code text)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_headers jsonb;
  v_address text;
  v_caller  text;
  v_recent  integer;
begin
  -- Who the caller is, as join_waitlist knows a signed-out one: a salted hash of the first address.
  v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_address := coalesce(
    nullif(btrim(v_headers ->> 'cf-connecting-ip'), ''),
    nullif(btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)), ''),
    nullif(btrim(v_headers ->> 'x-real-ip'), ''),
    'unknown');
  v_caller := left(encode(sha256(convert_to(
    'invite:' || v_address || (select salt from private.client_error_salt), 'UTF8')), 'hex'), 32);

  -- One check of a caller at a time, and one of all callers at a time, so two at once cannot both slip under a limit.
  perform pg_advisory_xact_lock(hashtext('invite_status:all'));
  perform pg_advisory_xact_lock(hashtext('invite_status:' || v_caller));

  delete from private.invite_checks where created_at < now() - interval '1 day';

  -- The limits come before the code is judged: a refusal never tells whether a code is live.
  select count(*) into v_recent from private.invite_checks c
   where c.caller_key = v_caller and c.created_at > now() - interval '1 hour';
  if v_recent >= 20 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  select count(*) into v_recent from private.invite_checks c
   where c.created_at > now() - interval '1 hour';
  if v_recent >= 200 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  insert into private.invite_checks (caller_key) values (v_caller);

  perform public.signup_invite(jsonb_build_object('invite_code', p_code), false);
  return 'valid';
exception when check_violation then
  return case sqlerrm
    when 'invite_code_required' then 'missing'
    when 'invite_code_expired' then 'expired'
    when 'invite_code_exhausted' then 'exhausted'
    else 'invalid'
  end;
end;
$$;

-- The owner's tool, as it was, with the length floor in front of the insert.
create or replace function public.create_invite_code(
  p_max_uses integer default 1,
  p_expires_at timestamptz default null,
  p_label text default null,
  p_code text default null
)
returns public.invite_codes
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text := nullif(trim(p_code), '');
  v_row public.invite_codes;
begin
  if v_code is null then
    v_code := '';
    for i in 1..8 loop
      -- 256 is a multiple of 32, so every character is equally likely.
      v_code := v_code || substr(v_alphabet,
        1 + (get_byte(extensions.gen_random_bytes(1), 0) % length(v_alphabet)), 1);
      if i = 4 then v_code := v_code || '-'; end if;
    end loop;
  elsif char_length(v_code) < 8 then
    -- The floor is for codes minted from now on (the header): a short one that already exists is
    -- never minted again, and the table's own 4-to-32 check leaves it working.
    raise exception 'invite_code_too_short' using errcode = 'check_violation';
  end if;

  insert into public.invite_codes (code, label, max_uses, expires_at)
  values (v_code, p_label, p_max_uses, p_expires_at)
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_invite_code(integer, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.create_invite_code(integer, timestamptz, text, text)
  to service_role;
