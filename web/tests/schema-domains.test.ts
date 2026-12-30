import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

// The domain grouping of the schema snapshot (supabase/schema-snapshot/functions/<domain>/).
//
// scripts/schema-snapshot/snapshot.sql has to stay one self-contained file (the release's drift
// check hands it to `supabase db query --remote --read-only`, which reads that file and nothing
// beside it), so the list of functions-to-domains is inlined there;
// scripts/schema-snapshot/domains.json is the source of truth a person or an agent edits. This
// test is the seam: the two must stay equal, and the committed snapshot must have exactly one
// folder per domain named in them.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sql = readFileSync(join(repo, 'scripts/schema-snapshot/snapshot.sql'), 'utf8')
const rawDomains = readFileSync(join(repo, 'scripts/schema-snapshot/domains.json'), 'utf8')
const domains = JSON.parse(rawDomains) as Record<string, string>

/** The `domains(fname, domain) as (values ...)` list, as snapshot.sql holds it. */
function inlinedDomains(): Record<string, string> {
  const start = sql.indexOf('domains(fname, domain) as (values')
  expect(start, 'snapshot.sql holds domains(fname, domain)').toBeGreaterThan(-1)
  const end = sql.indexOf('\n  ),', start)
  expect(end, 'the domains list is closed').toBeGreaterThan(start)
  const out: Record<string, string> = {}
  for (const m of sql.slice(start, end).matchAll(/\('([^']+)',\s*'([^']+)'\)/g)) out[need(m[1])] = need(m[2])
  return out
}

/**
 * The domains.json key a snapshot file spells: `<schema>.<name>`.
 *
 * A function's file is named after its signature, `format('%I.%I(%s)', nspname, proname,
 * oidvectortypes(proargtypes))` (snapshot.sql, `funcs`), so `<schema>.<name>(<argtypes>).sql`. `%I`
 * quotes a name that is a reserved word (`public."like"(uuid).sql`), hence the quotes to take out.
 * Argument types carry commas but never a parenthesis, and the name cannot, so the first `(` opens
 * the list.
 *
 * A signature longer than 150 characters is written as `left(sig, 140) || '-' || left(md5(sig), 8)`
 * (snapshot.sql, `func_files`): that cuts the argument list, never the `<schema>.<name>(` before it,
 * so the key of a truncated file comes out the same.
 */
function keyOf(file: string): string {
  const signature = file.endsWith('.sql') ? file.slice(0, -'.sql'.length) : file
  const open = signature.indexOf('(')
  return (open === -1 ? signature : signature.slice(0, open)).replaceAll('"', '')
}

describe('schema snapshot domains', () => {
  it('files every function under exactly one domain', () => {
    const keys = Object.keys(domains)
    expect(keys.length).toBeGreaterThan(0)
    // `JSON.parse` keeps the last of two identical keys, so a function filed twice is invisible in
    // `domains` (`inlinedDomains()` reads snapshot.sql the same last-wins way, so its test cannot
    // see it either): count the keys as the file writes them.
    const filed = rawDomains.match(/"[^"]+"\s*:/g) ?? []
    expect(filed.length, 'a function is filed twice in domains.json').toBe(keys.length)
    // <schema>.<name>, schema included: the one name two schemas share
    // (cover_store_kick) is two functions.
    for (const key of keys) expect(key, key).toMatch(/^(public|private)\.[a-z0-9_]+$/)
    for (const key of keys) expect(domains[key], key).toMatch(/^[a-z]+$/)
  })

  it('inlines in snapshot.sql exactly what domains.json says', () => {
    expect(inlinedDomains()).toEqual(domains)
  })

  it('has one folder per domain and no unfiled function', () => {
    const dir = join(repo, 'supabase/schema-snapshot/functions')
    const folders = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    const named = [...new Set(Object.values(domains))].sort()
    expect(folders.sort()).toEqual(named)
    expect(folders, 'a function domains.json does not name lands in unfiled/').not.toContain('unfiled')

    // One file per function, and its folder is the one domains.json gives it. Both directions:
    // the file's own name says which function it is, and every name has exactly one file. A count
    // of files is not enough: moving a file to a neighbouring domain keeps the count.
    const files = folders.flatMap((folder) =>
      readdirSync(join(dir, folder))
        .filter((name) => name.endsWith('.sql'))
        .map((name) => ({ folder, name, key: keyOf(name) })),
    )
    for (const file of files) {
      expect(
        domains[file.key],
        `${file.folder}/${file.name} is filed under ${file.folder}; domains.json files ${file.key} under ${domains[file.key] ?? '(no domain: the function is not in domains.json)'}`,
      ).toBe(file.folder)
    }
    for (const [key, domain] of Object.entries(domains)) {
      const mine = files.filter((file) => file.key === key)
      expect(
        mine.length,
        `${key} is in domains.json under ${domain}: one file expected there, found ${mine.map((file) => `${file.folder}/${file.name}`).join(', ') || 'none'}`,
      ).toBe(1)
      expect(
        need(mine[0]).folder,
        `${need(mine[0]).name} is filed under ${need(mine[0]).folder}; domains.json files ${key} under ${domain}`,
      ).toBe(domain)
    }
  })
})
