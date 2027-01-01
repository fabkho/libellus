/**
 * The `enrich` edge function (issues #166–#168): handler.ts with the real
 * store (the service-role RPCs of the enrichment migrations), the real sources
 * (http.ts: identified, rate-limited per host, retried) and the caller check.
 * README.md says how to run and deploy it.
 *
 * `verify_jwt` is off (supabase/config.toml): the function checks the caller
 * itself. The service-role key and the shared secret ENRICH_TOKEN (what
 * pg_cron's call sends) are the service; a signed-in member's access token is
 * a member (only `book` and `author`); anything else is refused.
 */
import { createClient } from '@supabase/supabase-js'
import { isGenreId } from '../../../web/app/data/enrich/genres.ts'
import { type Caller, createHandler, MEMBER_LIMIT, MEMBER_WINDOW_SECONDS } from './handler.ts'
import { createHttp, userAgent } from './http.ts'
import { sameSecret } from './secret.ts'
import { createSources } from './sources.ts'
import { createSupabaseStore } from './store.ts'
import { secretKeys } from '../_shared/keys.ts'
import { bearerToken, presentsServiceKey } from '../_shared/caller.ts'

const url = Deno.env.get('SUPABASE_URL')
const serviceKeys = secretKeys()
const serviceKey = serviceKeys[0] ?? null
if (!url || !serviceKey) throw new Error('enrich needs SUPABASE_URL and a secret key')
const enrichToken = Deno.env.get('ENRICH_TOKEN')?.trim() || null
const languages = (Deno.env.get('ENRICH_LANGUAGES') ?? 'en,de')
  .split(',')
  .map((lang) => lang.trim().toLowerCase())
  .filter((lang) => /^[a-z]{2}$/.test(lang))

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

const http = createHttp({
  fetch: (input, init) => fetch(input, init),
  userAgent: userAgent(Deno.env.get('LIBELLUS_SITE_URL'), Deno.env.get('ENRICH_CONTACT')),
})

const handler = createHandler({
  store: createSupabaseStore(supabase),
  sources: createSources(http, languages.length ? languages : ['en'], {
    // The `google-books` function as the service role (its key, cache and daily budget are its own); nothing while it has no key
    // or when enrich's slice of the day is spent: `unavailable` is simply no genre from Google (the Book keeps what the others gave).
    async googleGenres(isbn13) {
      const response = await fetch(`${url}/functions/v1/google-books`, {
        method: 'POST',
        headers: { apikey: serviceKey, 'content-type': 'application/json' },
        // `purpose: 'enrich'` (the service role's alone): its own slice of the day's budget (ENRICH_DAILY_BUDGET), so a big import cannot use the members' share up.
        body: JSON.stringify({ action: 'isbn', isbn13, purpose: 'enrich' }),
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) return []
      const answer = (await response.json()) as { status?: string; volume?: { genres?: unknown } }
      return answer.status === 'found' && Array.isArray(answer.volume?.genres) ? answer.volume.genres.filter(isGenreId) : []
    },
  }),
  async authorize(request): Promise<Caller> {
    if (await presentsServiceKey(request, serviceKeys)) return 'service'
    const token = bearerToken(request)
    if (!token) return null
    if (enrichToken && (await sameSecret(token, enrichToken))) return 'service'
    const { data, error } = await supabase.auth.getUser(token)
    return !error && data.user ? { member: data.user.id } : null
  },
  async throttle(member) {
    const { data, error } = await supabase.rpc('edge_rate_hit', {
      p_member: member,
      p_bucket: 'enrich',
      p_limit: MEMBER_LIMIT,
      p_window_seconds: MEMBER_WINDOW_SECONDS,
    })
    if (error) throw new Error(error.message)
    return data === true
  },
})

Deno.serve(handler)
