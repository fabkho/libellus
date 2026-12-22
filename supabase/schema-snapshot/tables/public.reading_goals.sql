create table public.reading_goals (
  daily_pages integer not null,
  member_id uuid not null
);

-- constraints
alter table public.reading_goals add constraint reading_goals_daily_pages_check CHECK (((daily_pages >= 1) AND (daily_pages <= 9999)));
alter table public.reading_goals add constraint reading_goals_member_id_fkey FOREIGN KEY (member_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.reading_goals add constraint reading_goals_pkey PRIMARY KEY (member_id);

-- row level security
alter table public.reading_goals enable row level security;

-- grants (anon, authenticated, service_role, public)
grant delete on table public.reading_goals to authenticated;
grant delete on table public.reading_goals to service_role;
grant insert on table public.reading_goals to authenticated;
grant insert on table public.reading_goals to service_role;
grant maintain on table public.reading_goals to service_role;
grant references on table public.reading_goals to service_role;
grant select on table public.reading_goals to authenticated;
grant select on table public.reading_goals to service_role;
grant trigger on table public.reading_goals to service_role;
grant truncate on table public.reading_goals to service_role;
grant update on table public.reading_goals to authenticated;
grant update on table public.reading_goals to service_role;
