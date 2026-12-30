import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `tests/support/stack.ts` reads its four endpoints from the environment, and the environment it reads in CI is
 * written by a step that can fail without failing (`.github/workflows/e2e.yml`): `eval "$(supabase status -o env)"`
 * substitutes nothing when the command fails, writes five empty strings to `$GITHUB_ENV`, and the step stays green.
 *
 * `??` kept those empty strings, so the suite pointed at nothing and failed three steps later in
 * `global-setup.ts` with "No Supabase stack answering at" — naming neither the CLI nor the key. `||` falls back
 * to the local default instead. This pins the difference, because it is invisible in review: both operators look
 * like a default.
 */
const KEYS = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_DB_URL', 'MAILPIT_URL'] as const

describe('the stack endpoints', () => {
  const saved: Partial<Record<string, string | undefined>> = {}
  beforeEach(() => {
    for (const key of KEYS) saved[key] = process.env[key]
    vi.resetModules()
  })
  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = saved[key]
    }
  })

  it('ignores an empty variable rather than pointing at nothing', async () => {
    for (const key of KEYS) process.env[key] = ''
    const { stack } = await import('./support/stack')
    expect(stack.url).toBe('http://127.0.0.1:55321')
    expect(stack.dbUrl).toBe('postgresql://postgres:postgres@127.0.0.1:55322/postgres')
    expect(stack.mailUrl).toBe('http://127.0.0.1:55324')
    // The key is looked up through `localStackValue` when the variable is empty, so it is never ''.
    expect(stack.anonKey).not.toBe('')
  })

  it('takes a variable that is set', async () => {
    process.env.SUPABASE_URL = 'http://127.0.0.1:9999'
    const { stack } = await import('./support/stack')
    expect(stack.url).toBe('http://127.0.0.1:9999')
  })
})
