CREATE OR REPLACE FUNCTION private.push_enqueue(p_member uuid, p_kind text, p_actor uuid DEFAULT NULL::uuid, p_subject_id uuid DEFAULT NULL::uuid, p_subject_date date DEFAULT NULL::date, p_dedupe_key text DEFAULT NULL::text, p_at timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private'
AS $function$
declare
  v_inserted integer := 0;
begin
  if p_dedupe_key is null or btrim(p_dedupe_key) = '' then return false; end if;
  if not private.push_wanted(p_member, p_actor, p_kind, p_subject_id, p_subject_date, p_at) then return false; end if;
  if p_kind <> 'reading_goal' then
    if (select count(*) from private.push_events where member_id = p_member and created_at > p_at - interval '1 hour') >= 30 then
      return false;
    end if;
  end if;
  insert into private.push_events (member_id, kind, actor_id, subject_id, subject_date, dedupe_key, created_at)
  values (p_member, p_kind, p_actor, p_subject_id, p_subject_date, left(p_dedupe_key, 200), p_at)
  on conflict (member_id, kind, dedupe_key) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
exception when others then
  raise warning 'push: % for % not queued: %', p_kind, p_member, sqlerrm;
  return false;
end
$function$
;
