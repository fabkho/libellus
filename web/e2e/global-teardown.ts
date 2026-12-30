import { recordedAppleIds } from '../tests/support/apple'
import { recordedOpenLibraryKeys } from '../tests/support/openLibrary'
import { sql, sweepRun } from '../tests/support/stack'

// Removes only the members this run signed up (not the dev member or other runs' fixtures), with their
// accounts and Library entries, then Catalogue Books the flows added from recordings once no Library
// holds them (their recorded stand-in covers must not become the developer's kept snapshot).
export default async function globalTeardown() {
  await sweepRun()
  await sql(
    `delete from public.books b where b.owner_id is null
       and (b.apple_id = any($1) or b.openlibrary_edition_key = any($2))
       and not exists (select 1 from public.library_entries e where e.book_id = b.id)`,
    [recordedAppleIds(), recordedOpenLibraryKeys()],
  )
}
