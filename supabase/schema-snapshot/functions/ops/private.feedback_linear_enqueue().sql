CREATE OR REPLACE FUNCTION private.feedback_linear_enqueue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_include_reports boolean;
begin
  begin
    select include_reports into v_include_reports from private.feedback_linear_settings where id;
    if new.kind in ('bug', 'feature', 'other')
       or (coalesce(v_include_reports, false) and new.kind = 'report') then
      insert into private.feedback_linear_queue (feedback_id, feedback_kind)
      values (new.id, new.kind)
      on conflict (feedback_id) do nothing;
      if coalesce(current_setting('feedback_linear.kicked', true), '') <> 'on' then
        perform set_config('feedback_linear.kicked', 'on', true);
        perform private.feedback_linear_kick();
      end if;
    end if;
  exception when others then
    raise warning 'feedback-linear: message % not queued: %', new.id, sqlerrm;
  end;
  return null;
end;
$function$
;
