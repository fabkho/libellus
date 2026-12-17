CREATE OR REPLACE FUNCTION public.invite_code_status(p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
$function$
;
