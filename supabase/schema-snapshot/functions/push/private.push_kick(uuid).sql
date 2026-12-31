CREATE OR REPLACE FUNCTION private.push_kick(p_event uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings private.push_settings;
  v_event private.push_events;
  v_url text;
  v_secret text;
  v_request bigint;
begin
  select * into v_settings from private.push_settings where id;
  if v_settings.id is null or not v_settings.enabled then return 'off'; end if;
  select * into v_event from private.push_events where id = p_event;
  if v_event.id is null then return 'off'; end if;
  if v_event.sent_at is not null or v_event.error is not null then return 'idle'; end if;
  if not private.push_kind_enabled(v_event.kind) then return 'off'; end if;
  if not exists (select 1 from public.push_subscriptions s where s.member_id = v_event.member_id and s.general) then return 'idle'; end if;
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return 'unavailable';
  end if;
  v_url := v_settings.function_url;
  if v_url is null then
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
      into v_url using 'push_function_url';
  end if;
  if nullif(btrim(v_url), '') is null then return 'off'; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_webhook_secret';
  if nullif(btrim(v_secret), '') is null then return 'unavailable'; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 12000)'
    into v_request
    using v_url,
          jsonb_build_object('event_id', p_event),
          jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', btrim(v_secret));
  return 'sent';
end
$function$
;
