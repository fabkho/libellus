#!/usr/bin/env node
// Writes supabase/schema-snapshot/: the CURRENT definitions of the database, one file per object.
//
//   pnpm schema:snapshot                     local stack -> supabase/schema-snapshot/
//   node run.mjs --out <dir>                 local stack -> <dir>
//   node run.mjs --remote --out <dir>        the linked project (read-only catalog query through
//                                            `supabase db query --remote --read-only`) -> <dir>; the
//                                            release job's drift check compares it with the committed one
//                                            (`--linked`, the v2 spelling, is still accepted as an alias)
//
// Any other argument is an error: see `ACCEPTED` below.
//
// The query is snapshot.sql (next to this file). Which local database: the container of the
// project_id in $SUPABASE_WORKDIR/supabase/config.toml (CI sets SUPABASE_WORKDIR; default: this
// repo), or $SNAPSHOT_DB_CONTAINER. `docker exec`, so no psql on the host is needed.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const sqlFile = join(here, 'snapshot.sql')

const args = process.argv.slice(2)
// The Supabase CLI v3 renamed the target flag: `--remote` targets the linked project (or one named
// `--remote=<ref>`), `--linked` is deprecated and prints a warning. Both are read here so an older
// checkout, or a hand run with the v2 spelling, still works.
//
// Anything else is refused. A flag this script does not read is not a harmless extra: a checkout
// whose script predates `--remote` silently fell through to the local `docker exec` branch, whose
// `No such container: supabase_db_libellus` says nothing about the real cause.
function fail(msg) {
  console.error(`schema-snapshot: ${msg}`)
  process.exit(1)
}

const ACCEPTED = '--remote, --linked, --remote=<ref>, --out <dir>'
const linked = args.includes('--remote') || args.includes('--linked') || args.some((a) => a.startsWith('--remote='))
const outIdx = args.indexOf('--out')
// `--out` takes the next argument as its value: a directory, not a flag, so it is skipped rather
// than read. Everything else must be one of the four spellings (`--remote=<ref>` by prefix).
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (outIdx >= 0 && i === outIdx + 1) continue
  else if (arg === '--out' || arg === '--remote' || arg === '--linked' || arg.startsWith('--remote=')) continue
  else fail(`unknown argument '${arg}' (accepted: ${ACCEPTED})`)
}
if (outIdx >= 0 && args[outIdx + 1] === undefined) fail(`--out needs a directory (accepted: ${ACCEPTED})`)
const out = resolve(outIdx >= 0 ? args[outIdx + 1] : join(repo, 'supabase/schema-snapshot'))

function container() {
  if (process.env.SNAPSHOT_DB_CONTAINER) return process.env.SNAPSHOT_DB_CONTAINER
  const workdir = process.env.SUPABASE_WORKDIR ? resolve(process.env.SUPABASE_WORKDIR) : repo
  const config = join(workdir, 'supabase/config.toml')
  if (!existsSync(config)) fail(`${config} not found; set SUPABASE_WORKDIR or SNAPSHOT_DB_CONTAINER`)
  const id = /^project_id\s*=\s*"([^"]+)"/m.exec(readFileSync(config, 'utf8'))?.[1]
  if (!id) fail(`no project_id in ${config}`)
  return `supabase_db_${id}`
}

const maxBuffer = 256 * 1024 * 1024
let raw
try {
  if (linked) {
    // `--read-only`: v3 asks for confirmation before a statement against a hosted project and, with
    // no terminal (CI), fails with HostedMutationConsentRequiredError unless `--yes`. This query is a
    // read (`snapshot.sql` selects the catalog), and a read-only transaction is exempt from the
    // prompt, so this asks for exactly what the query does rather than blanket-confirming a write.
    // The `Target: …` line v3 prints goes to stderr, which execFileSync hands to ours: stdout stays
    // the JSON below, and no stderr line is ever parsed as an answer.
    raw = execFileSync('supabase', ['db', 'query', '--remote', '--read-only', '-o', 'json', '-f', sqlFile], { encoding: 'utf8', maxBuffer })
  } else {
    raw = execFileSync('docker', ['exec', '-i', container(), 'psql', '-U', 'postgres', '-At', '-q', '-v', 'ON_ERROR_STOP=1'], {
      input: readFileSync(sqlFile), encoding: 'utf8', maxBuffer, stdio: ['pipe', 'pipe', 'inherit'],
    })
  }
} catch (e) {
  fail(`the query failed (${linked ? 'linked project' : 'is the local stack up and migrated? `supabase start`'}): ${e.message.split('\n')[0]}`)
}

// The local run prints the json array; the linked run wraps it (rows, a column, a string):
// look for the array of {path, content} wherever it sits.
function findFiles(v) {
  if (typeof v === 'string') {
    const t = v.trim()
    if (!t.startsWith('[') && !t.startsWith('{')) return null
    try { return findFiles(JSON.parse(t)) } catch { return null }
  }
  if (Array.isArray(v)) {
    if (v.length && v.every((x) => x && typeof x.path === 'string' && typeof x.content === 'string')) return v
    for (const x of v) { const f = findFiles(x); if (f) return f }
    return null
  }
  if (v && typeof v === 'object') {
    for (const x of Object.values(v)) { const f = findFiles(x); if (f) return f }
  }
  return null
}

const files = findFiles(raw)
if (!files || files.length < 10) fail('the query returned no snapshot (empty database, or an unexpected answer)')

// Wipe what an earlier run wrote (keep the README), then write.
mkdirSync(out, { recursive: true })
for (const entry of readdirSync(out)) if (entry !== 'README.md') rmSync(join(out, entry), { recursive: true, force: true })
for (const { path, content } of files) {
  if (path.includes('..') || path.startsWith('/')) fail(`unsafe path ${path}`)
  const target = join(out, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content)
}
console.log(`schema-snapshot: ${files.length} files in ${out}`)
