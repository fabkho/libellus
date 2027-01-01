CREATE OR REPLACE FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_locale text DEFAULT 'en'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_member uuid := auth.uid();
begin
  if v_member is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth, locale)
  values (v_member, p_endpoint, p_p256dh, p_auth, coalesce(p_locale, 'en'))
  on conflict (endpoint) do update
     set member_id = excluded.member_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         locale = excluded.locale,
         created_at = case when push_subscriptions.member_id = excluded.member_id then push_subscriptions.created_at else now() end,
         last_ok_at = case when push_subscriptions.member_id = excluded.member_id then push_subscriptions.last_ok_at else null end,
         general = case when push_subscriptions.member_id = excluded.member_id then push_subscriptions.general else false end
   where push_subscriptions.member_id = excluded.member_id
      or (push_subscriptions.p256dh = excluded.p256dh and push_subscriptions.auth = excluded.auth);
  delete from public.push_subscriptions
   where member_id = v_member
     and id in (select id from public.push_subscriptions where member_id = v_member order by created_at desc, id offset 10);
end
$function$
;
comment on function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_locale text) is 'Stores (or confirms) the caller''s push subscription on this browser. An endpoint another member left behind moves to the caller only when the presented p256dh/auth keys match that same browser subscription; with other keys it is left alone silently. At most ten devices per member (oldest removed).';
