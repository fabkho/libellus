-- Collections: a custom cover uploaded by the member.
--
-- A Collection's default face is the mosaic of its first Books. A member may
-- replace it with a cover she uploads herself; no Book picker field is added.
-- The path lives in `collections.cover_path`, in the private bucket
-- `collection-covers` (no public URL, no R2, no server resize), shaped:
--
--   collection-covers/<member id>/<collection id>/<hash>.webp|jpg
--
-- `<hash>` is the first 32 lowercase hex digits of the file's SHA-256 (the
-- avatar layout): a new cover is a new path, so a device that kept the old one
-- knows it must fetch again. The bucket takes WebP and JPEG up to 512 kB.
-- Only the member's own folder is writable, readable, replaceable and
-- deletable, through the storage policies below.
--
-- `collections.cover_path` is nullable (null: the mosaic) and its check keeps
-- the path to the row's own member and Collection, so a row can never point at
-- someone else's folder or another Collection's upload. It is written only
-- through `set_collection_cover`; members keep SELECT-only access to the
-- table. Changing or clearing the cover is an edit: `collections_touch` now
-- also bumps `collections.updated_at` when `cover_path` changes, so the list
-- by last edited moves the Collection just as a rename does.
--
-- `set_collection_cover(p_collection, p_path)` mirrors `set_avatar`:
--   * checks the Collection is the caller's (`own_collection` locks it),
--   * null clears the path (back to the mosaic),
--   * a non-null path must have the shape above for this member and this
--     Collection and its object must exist in `storage.objects` for the
--     `collection-covers` bucket,
--   * returns the previous path so the client can delete the old object.
--
-- Refusals, as stable messages (mapped by the client):
--   not_signed_in       42501  no member behind the call
--   collection_missing  P0002  not one of the caller's Collections
--   cover_path_invalid  22023  not this member/Collection's <hash>.webp|jpg path
--   cover_missing       22023  no object at that path in collection-covers
--
-- Account deletion is not blocked by remaining cover files in this cut:
-- `delete_my_account` is unchanged (the client empties the member's folder
-- through the Storage API first, as it does for avatars).

set local lock_timeout = '5s';

-- ------------------------------------------------------------------ the column

alter table public.collections
  add column cover_path text,
  add constraint collections_cover_path_shape check (
    cover_path is null
    or cover_path ~ ('^' || member_id::text || '/' || id::text || '/[0-9a-f]{32}\.(webp|jpg)$')
  );

comment on column public.collections.cover_path is
  'Her custom Collection cover in the private bucket collection-covers, '
  '<member id>/<collection id>/<hash>.webp|jpg; null: the Books mosaic. Set by set_collection_cover.';

comment on table public.collections is
  'A member''s custom shelf. Private to its member. Written only through create_collection, rename_collection, '
  'delete_collection and set_collection_cover; deleting one never deletes a Library entry.';

-- ------------------------------------------------------------- edited when set

-- As 20261026020000_collections_updated_at.sql left it, plus the cover: a
-- rename and a changed or cleared cover are edits of the Collection's own row.
create or replace function public.collections_touch()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.name is distinct from old.name or new.cover_path is distinct from old.cover_path then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------ the bucket

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('collection-covers', 'collection-covers', false, 512 * 1024, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- The path a member may write: her own folder, one Collection id, a 32-hex
-- hash and one of the two types. Spelled out in each policy rather than in a
-- helper: the schema `private` stays closed to the API roles. Like avatars,
-- the policy compares the path rather than `owner_id`, so an object she owns
-- elsewhere cannot be used to enter another member's folder.

create policy collection_covers_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'collection-covers'
    and name ~ ('^' || (select auth.uid())::text
                || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}\.(webp|jpg)$')
  );

-- Uploading a new cover under the same name again (upsert) replaces it in place.
create policy collection_covers_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'collection-covers'
    and name ~ ('^' || (select auth.uid())::text
                || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}\.(webp|jpg)$')
  )
  with check (
    bucket_id = 'collection-covers'
    and name ~ ('^' || (select auth.uid())::text
                || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}\.(webp|jpg)$')
  );

create policy collection_covers_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'collection-covers'
    and name ~ ('^' || (select auth.uid())::text
                || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}\.(webp|jpg)$')
  );

-- Her own files only: reading/downloading them, listing her folder (to clear
-- it) and the upsert's own read of the row it replaces.
create policy collection_covers_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'collection-covers'
    and name ~ ('^' || (select auth.uid())::text
                || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}\.(webp|jpg)$')
  );

-- ---------------------------------------------------------------- set cover

-- The member sets (a path) or clears (null) a Collection's custom cover. The
-- file is uploaded first; this only points the Collection at it, once it is
-- there. Returns the path it replaced, so the client can delete the old file.
create function public.set_collection_cover(p_collection uuid, p_path text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_collection public.collections := public.own_collection(p_collection);
  v_previous   text;
begin
  if p_path is not null then
    if p_path !~ ('^' || v_collection.member_id::text || '/' || v_collection.id::text
                  || '/[0-9a-f]{32}\.(webp|jpg)$') then
      raise exception 'cover_path_invalid' using errcode = '22023';
    end if;
    if not exists (
      select 1 from storage.objects
       where bucket_id = 'collection-covers' and name = p_path
    ) then
      raise exception 'cover_missing' using errcode = '22023';
    end if;
  end if;

  v_previous := v_collection.cover_path;
  update public.collections
     set cover_path = p_path
   where id = v_collection.id;
  return v_previous;
end;
$$;

comment on function public.set_collection_cover(uuid, text) is
  'Points the calling member''s Collection at an uploaded custom cover '
  '(<member id>/<collection id>/<hash>.webp|jpg in the collection-covers bucket), or clears it (null: mosaic). '
  'Returns the previous path.';

revoke all on function public.set_collection_cover(uuid, text) from public, anon;
grant execute on function public.set_collection_cover(uuid, text) to authenticated;
