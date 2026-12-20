import type { GifPage, GifResult, GifSearch } from '#layers/ui/app/utils/chat/gif'
import { CONTENT_FILTER, MAX_QUERY, PAGE_SIZE } from '#layers/chat/app/utils/klipy'

/**
 * The GIF provider the picker searches (`NotesGifPicker`'s `search` prop; docs/plans/composer-rail.md): KLIPY through the app's own
 * authenticated edge function `supabase/functions/klipy-gif`, so the key stays server-side and the provider never sees a member id,
 * an ad slot or a device. This module is only the client's half: one call per page (`data` is the function's `GifPage` already
 * normalised), and every failure is a code the app words (`notes.error.gif_*`); the picker gets a sentence, never a crash.
 * Framework-free (the caller passes `invoke`). Request constants come from the shared chat layer, as the function's do.
 */

export { CONTENT_FILTER, MAX_QUERY, PAGE_SIZE }

/** What a refusal of the provider's function is worded as (`notes.error.<code>`). */
export type GifErrorCode = 'gif_unavailable' | 'rate_limited' | 'offline' | 'unknown'

/** The function's answer: `{ items, next }` on success, `{ error: <code> }` on a clean failure (no key, upstream down). */
type KlipyAnswer = { items?: GifPage['items']; next?: number | null; error?: string }

/** The call this module makes (`supabase.functions.invoke`'s shape), injected so Vitest drives it without a phone. */
export type GifInvoke = (body: { q: string; page: number; feed: string; locale?: string }) => Promise<{ data: unknown; error: unknown; response?: Response }>

/**
 * The picker's search: `q` empty means the chosen `feed` (the function's trending feed and its own categories), a page is asked for
 * in one call and an answer that is not a page is a refusal. `locale` is the app's `en`/`de`; KLIPY wants `us` for English. An
 * absent locale is left absent so the function applies its own default. `word` turns a code into the sentence the picker shows.
 */
export function klipySearch(invoke: GifInvoke, word: (code: GifErrorCode) => string, locale?: string): GifSearch {
  return async (q, page, feed): Promise<GifResult> => {
    let answer: Awaited<ReturnType<GifInvoke>> | null = null
    const code = locale?.trim().toLowerCase()
    try {
      answer = await invoke({
        q: q.trim().slice(0, MAX_QUERY),
        page: Math.max(1, Math.floor(page)),
        feed,
        ...(code ? { locale: code === 'en' ? 'us' : code } : {}),
      })
    } catch {
      answer = null
    }
    if (!answer) return { data: null, error: word('offline') }
    if (answer.error) return { data: null, error: word(answer.response?.status === 429 ? 'rate_limited' : 'unknown') }
    const body = answer.data as KlipyAnswer | null
    if (!body || body.error || !Array.isArray(body.items)) {
      const reason = body?.error === 'not_configured' || body?.error === 'gif_unavailable' ? 'gif_unavailable' : 'unknown'
      return { data: null, error: word(reason) }
    }
    const next = body.next == null ? null : Number(body.next)
    if (next !== null && (!Number.isInteger(next) || next < 1)) return { data: null, error: word('unknown') }
    return {
      data: {
        items: body.items.map((item) => ({
          id: String(item.id ?? ''),
          width: Number(item.width ?? 0) || 1,
          height: Number(item.height ?? 0) || 1,
          preview: String(item.preview ?? ''),
          ...(item.title ? { title: String(item.title) } : {}),
          url: String(item.url ?? ''),
          sentWidth: Number(item.sentWidth ?? 0) || 1,
          sentHeight: Number(item.sentHeight ?? 0) || 1,
        })),
        next,
      },
      error: null,
    }
  }
}
