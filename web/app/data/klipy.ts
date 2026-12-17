import type { GifPage, GifResult, GifSearch } from '#layers/ui/app/utils/chat/gif'

/**
 * The GIF provider the picker searches (`UiGifPicker`'s `search` prop; docs/plans/composer-rail.md): KLIPY through the app's own
 * authenticated edge function `supabase/functions/klipy-gif`, so the key stays server-side and the provider never sees a member id,
 * an ad slot or a device — the function sends the query, the page and nothing else, with the strictest content filter. This module is
 * only the client's half: one call per page (`data` is the function's `GifPage` already normalised), and every failure is a code the
 * app words (`notes.error.gif_*`); the picker gets a sentence, never a crash. Framework-free (the caller passes `invoke`).
 */

/** What a refusal of the provider's function is worded as (`notes.error.<code>`). */
export type GifErrorCode = 'gif_unavailable' | 'offline' | 'unknown'

/** The function's answer: `{ items, next }` on success, `{ error: <code> }` on a clean failure (no key, upstream down). */
type KlipyAnswer = { items?: GifPage['items']; next?: number | null; error?: string }

/** The call this module makes (`supabase.functions.invoke`'s shape), injected so Vitest drives it without a phone. */
export type GifInvoke = (body: { q: string; page: number; feed: string }) => Promise<{ data: unknown; error: unknown }>

/**
 * The picker's search: `q` empty means the chosen `feed` (the function's trending feed and its own categories), a page is asked for
 * in one call and an answer that is not a page is a refusal. `word` turns a code into the sentence the picker shows.
 */
export function klipySearch(invoke: GifInvoke, word: (code: GifErrorCode) => string): GifSearch {
  return async (q, page, feed): Promise<GifResult> => {
    let answer: Awaited<ReturnType<GifInvoke>> | null = null
    try {
      answer = await invoke({ q: q.trim(), page, feed })
    } catch {
      answer = null
    }
    if (!answer) return { data: null, error: word('offline') }
    if (answer.error) return { data: null, error: word('unknown') }
    const body = answer.data as KlipyAnswer | null
    if (!body || body.error || !Array.isArray(body.items)) return { data: null, error: word(body?.error === 'not_configured' ? 'gif_unavailable' : 'unknown') }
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
        next: body.next == null ? null : Number(body.next),
      },
      error: null,
    }
  }
}
