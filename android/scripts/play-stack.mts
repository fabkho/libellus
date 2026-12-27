/** Private Play stack only. Import before tests/support/stack, which snapshots its environment on load. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { work } from './play-shots.mts'

const cwd = join(work, 'stack')
assert.match(readFileSync(join(cwd, 'supabase/config.toml'), 'utf8'), /^project_id = "betterreads-play"$/m)
const env = parseEnv(execFileSync('supabase', ['status', '-o', 'env'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
export const api = 'http://127.0.0.1:55961'
const db = new URL(env.DB_URL!)
assert(env.API_URL === api && env.MAILPIT_URL === 'http://127.0.0.1:55964' && env.ANON_KEY)
assert(db.host === '127.0.0.1:55962' && !db.search && db.protocol === 'postgresql:')
Object.assign(process.env, {
  SUPABASE_URL: api, SUPABASE_ANON_KEY: env.ANON_KEY, SUPABASE_DB_URL: env.DB_URL,
  MAILPIT_URL: env.MAILPIT_URL, LIBELLUS_TEST_RUN: 'play',
})

// The e2e build contains stand-ins. Only the local static server needs the runtime values.
if (import.meta.main) {
  assert(/^\d+$/.test(process.argv[2] ?? ''), 'Pass a localhost port')
  execFileSync(process.execPath, ['e2e/serve.mjs', process.argv[2]!], {
    cwd: new URL('../../web/', import.meta.url), stdio: 'inherit',
    env: { ...process.env, LIBELLUS_SERVE_HOST: '127.0.0.1', NUXT_PUBLIC_SUPABASE_URL: api, NUXT_PUBLIC_SUPABASE_ANON_KEY: env.ANON_KEY },
  })
}
