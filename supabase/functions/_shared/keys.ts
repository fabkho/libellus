/**
 * The project's API keys in an edge function.
 *
 * Supabase injects named key maps (`SUPABASE_SECRET_KEYS`, `SUPABASE_PUBLISHABLE_KEYS`): JSON
 * objects keyed by key name, each project starting with `default`. The legacy single-key
 * variables (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`) still exist during the migration
 * and are what the local CLI stack provides; `SUPABASE_SECRET_KEY` / `SUPABASE_PUBLISHABLE_KEY`
 * are the single-key local fallbacks the Supabase server SDK also accepts.
 *
 * Outbound clients prefer the named `default` key and fall back to the single/legacy variables.
 * Inbound service authentication may accept every configured secret key while both exist during
 * the migration (`secretKeys`).
 *
 * The secret key bypasses Row Level Security: never send it to the client or log it.
 */

type Env = (name: string) => string | undefined

function trimmed(value: string | undefined): string | null {
  const text = value?.trim()
  return text ? text : null
}

function defaultFromMap(env: Env, name: string): string | null {
  const raw = trimmed(env(name))
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const value = (parsed as Record<string, unknown>).default
    return typeof value === 'string' ? trimmed(value) : null
  } catch {
    return null
  }
}

/** Reads the `default` key out of a named JSON key map, or falls back to the single-key variables. */
export function keyFromEnv(env: Env, plural: string, legacy: string, single: string): string | null {
  return defaultFromMap(env, plural) ?? trimmed(env(single)) ?? trimmed(env(legacy))
}

/** The service-role/secret key (bypasses RLS): `default` of `SUPABASE_SECRET_KEYS`, else the legacy key. */
export function secretKey(env: Env = (name) => Deno.env.get(name)): string | null {
  return keyFromEnv(env, 'SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY')
}

/** The publishable/anon key (subject to RLS): `default` of `SUPABASE_PUBLISHABLE_KEYS`, else the legacy key. */
export function publishableKey(env: Env = (name) => Deno.env.get(name)): string | null {
  return keyFromEnv(env, 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY')
}

/** Every configured secret credential, for authenticating inbound service calls during the key migration. */
export function secretKeys(env: Env = (name) => Deno.env.get(name)): string[] {
  const publishable = new Set(
    [
      defaultFromMap(env, 'SUPABASE_PUBLISHABLE_KEYS'),
      trimmed(env('SUPABASE_PUBLISHABLE_KEY')),
      trimmed(env('SUPABASE_ANON_KEY')),
    ].filter((key): key is string => key !== null),
  )
  const candidates = [
    defaultFromMap(env, 'SUPABASE_SECRET_KEYS'),
    trimmed(env('SUPABASE_SECRET_KEY')),
    trimmed(env('SUPABASE_SERVICE_ROLE_KEY')),
  ].filter((key): key is string => key !== null)
  return [...new Set(candidates)].filter((key) => !key.startsWith('sb_publishable_') && !publishable.has(key))
}
