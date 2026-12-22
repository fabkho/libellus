CREATE OR REPLACE FUNCTION public.feedback_list_with_linear(p_limit integer DEFAULT 30, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id uuid, kind text, body text, context jsonb, created_at timestamp with time zone, handled_at timestamp with time zone, member_name text, member_email text, linear_state text, linear_identifier text, linear_url text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if not private.is_instance_owner() then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  return query
    select l.id, l.kind, l.body, l.context, l.created_at, l.handled_at,
           l.member_name, l.member_email,
           (case q.status
              when 'pending' then 'pending'
              when 'sent' then 'sent'
              when 'failed' then 'failed'
            end)::text as linear_state,
           (case when q.status = 'sent' then q.linear_identifier end)::text as linear_identifier,
           (case when q.status = 'sent' then q.linear_url end)::text as linear_url
      from public.feedback_list(p_limit, p_before) l
      left join private.feedback_linear_queue q on q.feedback_id = l.id
     order by l.created_at desc, l.id;
end;
$function$
;
comment on function public.feedback_list_with_linear(p_limit integer, p_before timestamp with time zone) is 'The instance owner''s inbox with Linear delivery status, same page as feedback_list (newest first, at most 100, default 30, older than p_before) plus linear_state (pending waiting/retrying, sent with linear_identifier and linear_url, failed, or null when no queue row exists). Read-only delivery metadata: no last_error, no live workflow state, no handled change. Raises not_owner for anyone else.';
