-- Stop adding default Book links to new accounts (owner's decision, Dec 2026).
-- Existing public.link_templates rows — every current member's, production included —
-- keep whatever they have: this migration updates and deletes no row. Only accounts
-- admitted after it start empty: admit_user still copies private.default_link_templates()
-- into the new member's own row, and it now answers an empty list.
--
-- 20261214010000_default_link_templates.sql is applied and stays as it is.

create or replace function private.default_link_templates()
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select '[]'::jsonb
$$;

revoke all on function private.default_link_templates() from public, anon, authenticated;
