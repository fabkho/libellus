-- Default Book links (issue #116): every account starts with the instance's
-- two default links in the member's own list (`link_templates`), as if she had
-- saved them herself. They are copied once, when the account is made: she can
-- edit, reorder, remove or add links like any other (set_link_templates), and
-- a list she has saved — an empty one included — is never touched again.
--
-- Members who had no row before this migration (never saved a list) get the
-- same defaults; a saved list, `[]` included, stays as it is.

create or replace function private.default_link_templates()
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select '[
    {"label": "Z-Library", "url": "https://z-library.sk/s/{isbn}"},
    {"label": "Z-Library (title)", "url": "https://z-library.sk/s/{title}"}
  ]'::jsonb
$$;

revoke all on function private.default_link_templates() from public, anon, authenticated;

-- Everything a proved address earns: one invite use, an account, its default
-- Book links.
create or replace function public.admit_user(p_id uuid, p_meta jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_invite public.invite_codes%rowtype;
begin
  -- An address can be confirmed more than once (an email change, a row fixed by
  -- hand). The invite was already paid for the first time.
  if exists (select 1 from public.accounts where id = p_id) then
    return;
  end if;

  v_invite := public.signup_invite(p_meta, true);

  update public.invite_codes set uses = uses + 1 where id = v_invite.id;
  insert into public.accounts (id, invite_code_id) values (p_id, v_invite.id);

  insert into public.link_templates (member_id, templates)
  values (p_id, private.default_link_templates())
  on conflict (member_id) do nothing;
end;
$$;

-- Existing members who never saved a list: the defaults from now on.
insert into public.link_templates (member_id, templates)
select a.id, private.default_link_templates()
  from public.accounts a
 where not exists (select 1 from public.link_templates l where l.member_id = a.id)
on conflict (member_id) do nothing;
