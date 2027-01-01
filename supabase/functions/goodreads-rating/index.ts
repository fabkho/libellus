/**
 * The `goodreads-rating` edge function (issue #69): handler.ts with the real
 * cache (`goodreads_ratings`, written with the service role), the real
 * Goodreads (client.ts: identified, one request a second, three seconds each)
 * and the member check. README.md says how to run and deploy it.
 *
 * `verify_jwt` is off (supabase/config.toml): the function checks the caller
 * itself, so it works with either kind of API key. A signed-in member's
 * access token passes, and so does the service-role key (the cache warm-up
 * script, warm_library.ts); the anon key does not.
 */
import { createClient } from '@supabase/supabase-js'
import { createGoodreads, userAgent } from './client.ts'
import type { GoodreadsAnswer } from './goodreads.ts'
import { BUCKETS, type CacheKey, type CachedAnswer, createHandler } from './handler.ts'
import { createCallerCheck } from '../_shared/caller.ts'
import { secretKey, secretKeys } from '../_shared/keys.ts'

const url = Deno.env.get('SUPABASE_URL')
const serviceKey = secretKey()
const serviceKeys = secretKeys()
if (!url || !serviceKey) throw new Error('goodreads-rating needs SUPABASE_URL and a secret key')

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

type Row = {
  isbn13?: string
  title_key?: string
  status: 'found' | 'not_found'
  matched_by: 'isbn' | 'title' | null
  goodreads_id: string | null
  rating: number | string | null
  ratings_count: number | null
  reviews_count: number | null
  /** null: never asked for a cover; '': asked, Goodreads has none. */
  cover_url?: string | null
  checked_at: string
}

function fromRow(row: Row): CachedAnswer {
  if (row.status !== 'found') return { status: 'not_found', checkedAt: row.checked_at }
  return {
    status: 'found',
    matchedBy: row.matched_by ?? 'isbn',
    goodreadsId: row.goodreads_id!,
    rating: Number(row.rating),
    ratingsCount: row.ratings_count!,
    reviewsCount: row.reviews_count,
    ...(row.cover_url == null ? {} : { coverUrl: row.cover_url || null }),
    checkedAt: row.checked_at,
  }
}

/** Where an answer is cached: by ISBN-13, or by title and authors for a Book without an ISBN. */
function table(key: CacheKey) {
  return 'isbn13' in key
    ? { name: 'goodreads_ratings', column: 'isbn13', value: key.isbn13 }
    : { name: 'goodreads_title_ratings', column: 'title_key', value: key.titleKey }
}

function toRow(key: CacheKey, answer: GoodreadsAnswer & { checkedAt: string }): Row {
  const found = answer.status === 'found' ? answer : null
  return {
    [table(key).column]: table(key).value,
    status: answer.status,
    matched_by: found?.matchedBy ?? null,
    goodreads_id: found?.goodreadsId ?? null,
    rating: found?.rating ?? null,
    ratings_count: found?.ratingsCount ?? null,
    reviews_count: found?.reviewsCount ?? null,
    // A rating refresh that never asked for a cover leaves the stored one alone (the column is not in the upsert).
    ...(found?.coverUrl !== undefined ? { cover_url: found?.coverUrl ?? '' } : answer.status === 'not_found' ? { cover_url: null } : {}),
    checked_at: answer.checkedAt,
  }
}

const handler = createHandler({
  cache: {
    async get(key) {
      const { name, column, value } = table(key)
      const { data, error } = await supabase.from(name).select('*').eq(column, value).maybeSingle<Row>()
      if (error) throw new Error(error.message)
      return data ? fromRow(data) : null
    },
    async put(key, answer) {
      const { error } = await supabase.from(table(key).name).upsert(toRow(key, answer))
      if (error) throw new Error(error.message)
    },
  },
  goodreads: createGoodreads({ fetch: (input, init) => fetch(input, init), userAgent: userAgent(Deno.env.get('LIBELLUS_SITE_URL')) }),
  // The service role on `apikey` (production's `sb_secret_…` key) or as the bearer token, else a member: _shared/caller.ts.
  authorize: createCallerCheck({
    serviceKey: serviceKeys,
    async member(token) {
      const { data, error } = await supabase.auth.getUser(token)
      return !error && data.user ? data.user.id : null
    },
  }),
  async throttle(member, bucket) {
    const { data, error } = await supabase.rpc('edge_rate_hit', {
      p_member: member,
      p_bucket: bucket,
      p_limit: BUCKETS[bucket].limit,
      p_window_seconds: BUCKETS[bucket].windowSeconds,
    })
    if (error) throw new Error(error.message)
    return data === true
  },
})

Deno.serve(handler)
