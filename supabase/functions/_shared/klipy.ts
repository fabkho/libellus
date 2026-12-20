/**
 * The KLIPY constants and answer parsing the GIF picker's Edge Function shares with the chat layer,
 * copied from `@fabkho/chat/app/utils/klipy.ts` (an Edge Function cannot import the app's pinned npm
 * package: Deno does not resolve it). `web/tests/klipy-shared-parity.test.ts` keeps this copy equal
 * to the layer's exports and behaviour — change both together.
 *
 * Only what the server needs is copied: the strictest content filter, the media host the database
 * accepts, the page size, the query cap and the answer parsing. The layer's client half
 * (`createKlipy`, the public key in the request path, `customerIdFor`, the share ping) is deliberately
 * NOT copied: the function holds the key server-side and sends no member id, no customer_id and no
 * share call (docs/plans/composer-rail.md).
 */

/** Where KLIPY's media lives (docs: "Network requirements"); the database accepts only these hosts. */
export const KLIPY_MEDIA_HOST = /^https:\/\/static[0-9]*\.klipy\.com\//

/** Results per page: a dozen, so a screen of the grid is one call. */
export const PAGE_SIZE = 12
/** KLIPY's strictest content filter level, on every request (the Partner Panel's setting is the same). */
export const CONTENT_FILTER = 'high'

/** The longest search words the function sends. */
export const MAX_QUERY = 50

// --------------------------------------------------------------- responses

/** A GIF in the picker: KLIPY's slug, the grid's preview, and what a tap sends. */
export type GifItem = {
  id: string
  width: number
  height: number
  preview: string
  url: string
  sentWidth: number
  sentHeight: number
}
/** One page; `next` is the number of the next page, null on the last. */
export type GifPage = { items: GifItem[]; next: number | null }

type Rendition = { url?: unknown; width?: unknown; height?: unknown }
type Sizes = Record<string, Record<string, Rendition | undefined> | undefined>

const num = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

/** The first of `sizes` that has an animated WebP: its URL and size, or null. */
function webp(file: Sizes | undefined, sizes: readonly string[]): { url: string; width: number; height: number } | null {
  for (const size of sizes) {
    const r = file?.[size]?.webp
    if (!r || typeof r.url !== 'string' || !KLIPY_MEDIA_HOST.test(r.url)) continue
    const width = num(r.width)
    const height = num(r.height)
    if (width > 0 && height > 0) return { url: r.url, width, height }
  }
  return null
}

/** One result as the picker's item; null when it has no usable WebP or no slug. */
export function toGif(raw: unknown): GifItem | null {
  const gif = raw as { slug?: unknown; file?: Sizes } | null
  if (!gif || typeof gif.slug !== 'string' || gif.slug === '') return null
  const preview = webp(gif.file, ['sm', 'md', 'xs', 'hd'])
  const sent = webp(gif.file, ['md', 'sm', 'hd', 'xs'])
  if (!preview || !sent) return null
  return {
    id: gif.slug,
    width: preview.width,
    height: preview.height,
    preview: preview.url,
    url: sent.url,
    sentWidth: sent.width,
    sentHeight: sent.height,
  }
}

/** A page from the body of a search or trending answer; null when it is not one. */
export function toPage(body: unknown): GifPage | null {
  const root = body as { result?: unknown; data?: { data?: unknown; current_page?: unknown; has_next?: unknown } } | null
  if (!root || root.result !== true || !root.data || !Array.isArray(root.data.data)) return null
  const items: GifItem[] = []
  const seen = new Set<string>()
  for (const raw of root.data.data) {
    const gif = toGif(raw)
    if (gif && !seen.has(gif.id)) {
      seen.add(gif.id)
      items.push(gif)
    }
  }
  const page = num(root.data.current_page) || 1
  return { items, next: root.data.has_next === true ? page + 1 : null }
}
