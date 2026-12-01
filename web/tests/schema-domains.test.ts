import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The domain grouping of the schema snapshot (supabase/schema-snapshot/functions/<domain>/).
//
// scripts/schema-snapshot/snapshot.sql has to stay one self-contained file (the release's drift
// check hands it to `supabase db query --linked`, which reads that file and nothing beside it), so
// the list of functions-to-domains is inlined there. scripts/schema-snapshot/domains.json is the
// source of truth a person or an agent edits. This test is the seam: the two must stay equal, and
// the committed snapshot must have exactly one folder per domain named in them.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sql = readFileSync(join(repo, 'scripts/schema-snapshot/snapshot.sql'), 'utf8')
const domains = JSON.parse(readFileSync(join(repo, 'scripts/schema-snapshot/domains.json'), 'utf8')) as Record<string, string>

/** The `domains(fname, domain) as (values ...)` list, as snapshot.sql holds it. */
function inlinedDomains(): Record<string, string> {
  const start = sql.indexOf('domains(fname, domain) as (values')
  expect(start, 'snapshot.sql holds domains(fname, domain)').toBeGreaterThan(-1)
  const end = sql.indexOf('\n  ),', start)
  expect(end, 'the domains list is closed').toBeGreaterThan(start)
  const out: Record<string, string> = {}
  for (const m of sql.slice(start, end).matchAll(/\('([^']+)',\s*'([^']+)'\)/g)) out[m[1]!] = m[2]!
  return out
}

describe('schema snapshot domains', () => {
  it('files every function under exactly one domain', () => {
    const keys = Object.keys(domains)
    expect(keys.length).toBeGreaterThan(0)
    expect(new Set(keys).size, 'no function twice').toBe(keys.length)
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
    // Every function is one file: the count of files equals the count of names.
    const files = folders.flatMap((f) => readdirSync(join(dir, f)).filter((n) => n.endsWith('.sql')))
    expect(files.length).toBe(Object.keys(domains).length)
  })
})
