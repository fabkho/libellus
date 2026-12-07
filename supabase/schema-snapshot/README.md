# Schema snapshot

**Generated. Read-only. Never edit a file here.** The current definition of every database object
(functions in `public` and `private`, tables, policies, triggers, views, grants, pg_cron jobs, the realtime
publication), one file per object, so "what is `add_entry` today" is one file, not the newest of 98 migrations.
The migrations in `supabase/migrations/` stay the source of truth; this folder is what they add up to.

| Path | Content |
| --- | --- |
| `functions/<domain>/<schema>.<name>(<arg types>).sql` | `pg_get_functiondef` and, where the author wrote one, its `comment on function`, one file per overload, filed by domain |
| `tables/<schema>.<table>.sql` | columns (sorted by name, not by their physical order), constraints, indexes, RLS on/off, grants |
| `policies/<schema>.<table>.sql` | all RLS policies of a table (`public`, `private` and `storage`) |
| `triggers/<schema>.<table>.sql` | all triggers of a table (ours on `auth.users` and `storage.objects` too) |
| `views/` | views and materialized views |
| `types/` | enums |
| `grants/` | schema, table, function, sequence and default privileges of `public` and `private`, for anon, authenticated, service_role, public |
| `grants/callable.sql` | who may really call each function: `anon`, `authenticated` and `security_definer`, one line per function |
| `cron/jobs.sql` | pg_cron jobs: name, schedule, command |
| `realtime/publication.sql` | the app's publication, `supabase_realtime`, and its tables |
| `extensions.sql` | installed extensions |

## The domains

The functions are filed by domain, about 430 of them into seven folders, because one flat directory of
`<schema>.<name>(<args>).sql` is not a place a person or an agent can find anything in:

| Domain | What is in it |
| --- | --- |
| `catalogue` | Books, editions, authors, works, series, genres, covers as content, search, the lookup sources, enrichment |
| `social` | Following, the feed, likes, Notes, sharing, blocking, a member as others see her, the reading page |
| `buddy` | Buddy reads: the room, its sections, the thread, reactions, voice |
| `library` | Library entries, collections, reading sessions, progress, status, ratings, the reader's place, the offline write queue |
| `import` | Import jobs, their rows, the concurrency slots, the dedupe |
| `account` | Avatar, photos, invites, the waitlist, push, profile links, the follow link, the owner's tools |
| `ops` | The instance's machinery: pg_cron entry points, purge and GC, the cover store's queue, the pg_net kicks, rate limits, telemetry, the shelf's publish dispatch |

**`scripts/schema-snapshot/domains.json` is the source of truth for that mapping**, one key per function
(`<schema>.<name>`, the schema included because a name may exist in both: `cover_store_kick` does). `snapshot.sql`
carries the same list inline, since it has to stay one self-contained file for the release's drift check;
`web/tests/schema-domains.test.ts` fails when the two differ and when a function has no domain. A new function that
nobody names lands in `functions/unfiled/`, a folder that must stay empty.

`comment on function` is captured because `pg_get_functiondef` leaves it out: it is the author's own sentence on what
the function is for, and the point of reading the file. `grants/callable.sql` is the true endpoint split — Supabase's
bootstrap grants EXECUTE on every public function to PUBLIC, so `grants/functions.sql` cannot answer "what may a
member call"; `authenticated=no` is the cron jobs' and the Edge Functions'.

Left out on purpose: `auth`, `storage` (except its policies and our triggers on it, and not its own
grants: those come from the storage image's version, not from a migration), `realtime`, `extensions`,
`graphql_public` and the other platform schemas; versions, OIDs, timestamps and data. From the publications only
`supabase_realtime`: the realtime platform's `supabase_realtime_messages_publication` gains a
`realtime.messages_YYYY_MM_DD` table every day. A table's columns are listed by name and not in their physical
order, which two parallel migrations land in either way and no migration can change afterwards. So the release's
drift check compares like with like, and a warning there means a change that really is missing from the migrations.

## Regenerate

After any migration, with the local stack up and migrated (`supabase start` or `supabase db reset`):

```sh
pnpm schema:snapshot   # from web/; or: node scripts/schema-snapshot/run.mjs
```

Commit the result with the migration. The PR check (`ci.yml`, `backend`, after `supabase test db`) fails with
`git diff --exit-code supabase/schema-snapshot` when it is stale. The release (`release.yml`, `deploy`) runs the
same query read-only against production and warns (never fails) when production differs from this folder, e.g. a
dashboard change that never became a migration.

The query is `scripts/schema-snapshot/snapshot.sql`; `run.mjs` writes the files; `domains.json` beside them says which
domain each function goes in. The database is the container of
the `project_id` in `$SUPABASE_WORKDIR/supabase/config.toml` (default: this repo's, `libellus`), or
`$SNAPSHOT_DB_CONTAINER`.
