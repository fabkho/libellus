create policy reading_goals_own on public.reading_goals as permissive for all to authenticated
  using ((member_id = ( SELECT auth.uid() AS uid)))
  with check ((member_id = ( SELECT auth.uid() AS uid)));
