import { assert, assertEquals } from '@std/assert'
import { keyFromEnv, publishableKey, secretKey, secretKeys } from './keys.ts'

const envOf = (values: Record<string, string | undefined>) => (name: string) => values[name]

Deno.test('keyFromEnv: the named default wins over every fallback', () => {
  const env = envOf({
    KEYS: JSON.stringify({ default: 'sb_secret_default', other: 'sb_secret_other' }),
    SINGLE: 'sb_secret_single',
    LEGACY: 'legacy',
  })
  assertEquals(keyFromEnv(env, 'KEYS', 'LEGACY', 'SINGLE'), 'sb_secret_default')
})

Deno.test('keyFromEnv: a map without a default is not used, and falls back to the single then legacy key', () => {
  assertEquals(keyFromEnv(envOf({ KEYS: JSON.stringify({ automations: 'sb_secret_auto' }) }), 'KEYS', 'LEGACY', 'SINGLE'), null)
  assertEquals(
    keyFromEnv(envOf({ KEYS: JSON.stringify({ automations: 'a', other: 'b' }), LEGACY: 'legacy' }), 'KEYS', 'LEGACY', 'SINGLE'),
    'legacy',
  )
  assertEquals(
    keyFromEnv(envOf({ KEYS: JSON.stringify({ default: 42 }), SINGLE: 'single', LEGACY: 'legacy' }), 'KEYS', 'LEGACY', 'SINGLE'),
    'single',
  )
})

Deno.test('keyFromEnv: falls back past an empty, malformed or non-object map to the single and legacy keys', () => {
  assertEquals(keyFromEnv(envOf({ KEYS: '{', LEGACY: 'legacy' }), 'KEYS', 'LEGACY', 'SINGLE'), 'legacy')
  assertEquals(keyFromEnv(envOf({ KEYS: '[]', SINGLE: 'single' }), 'KEYS', 'LEGACY', 'SINGLE'), 'single')
  assertEquals(keyFromEnv(envOf({ KEYS: '"text"', LEGACY: '  legacy  ' }), 'KEYS', 'LEGACY', 'SINGLE'), 'legacy')
  assertEquals(keyFromEnv(envOf({ KEYS: JSON.stringify({ default: '  ' }), SINGLE: ' single ' }), 'KEYS', 'LEGACY', 'SINGLE'), 'single')
})

Deno.test('keyFromEnv: null when nothing is set', () => {
  assertEquals(keyFromEnv(envOf({}), 'KEYS', 'LEGACY', 'SINGLE'), null)
})

Deno.test('secretKey and publishableKey read the new maps, then the legacy variables', () => {
  assertEquals(secretKey(envOf({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_x' }) })), 'sb_secret_x')
  assertEquals(secretKey(envOf({ SUPABASE_SERVICE_ROLE_KEY: 'legacy-service' })), 'legacy-service')
  assertEquals(publishableKey(envOf({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_x' }) })), 'sb_publishable_x')
  assertEquals(publishableKey(envOf({ SUPABASE_ANON_KEY: 'legacy-anon' })), 'legacy-anon')
  assert(secretKey(envOf({})) === null)
})

Deno.test('secretKeys lists every configured service credential once, named first, for inbound auth', () => {
  assertEquals(
    secretKeys(envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default', other: 'not-accepted' }),
      SUPABASE_SECRET_KEY: 'sb_secret_single',
      SUPABASE_SERVICE_ROLE_KEY: 'legacy-service',
    })),
    ['sb_secret_default', 'sb_secret_single', 'legacy-service'],
  )
  assertEquals(
    secretKeys(envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'same' }),
      SUPABASE_SERVICE_ROLE_KEY: 'same',
    })),
    ['same'],
  )
  assertEquals(secretKeys(envOf({ SUPABASE_SECRET_KEYS: JSON.stringify({ other: 'ignored' }) })), [])
  assertEquals(secretKeys(envOf({})), [])
})

Deno.test('secretKeys never trusts a publishable credential even when it is put in a secret variable', () => {
  assertEquals(
    secretKeys(envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default' }),
      SUPABASE_SECRET_KEY: 'legacy-anon',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_single',
      SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_mapped' }),
      SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_smuggled',
      SUPABASE_ANON_KEY: 'legacy-anon',
    })),
    ['sb_secret_default'],
  )
  assertEquals(secretKeys(envOf({ SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_only' })), [])
  assertEquals(secretKeys(envOf({ SUPABASE_SERVICE_ROLE_KEY: 'legacy-anon', SUPABASE_ANON_KEY: 'legacy-anon' })), [])
})
