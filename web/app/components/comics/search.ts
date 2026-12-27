/**
 * Pure search over a comic page document's text layers (PDF).
 *
 * Iterates pages sequentially with an AbortController; each page's full visible
 * source text is prepared through `PageDocument.prepareText` and its layer is
 * released in a `finally` even when the run is aborted or a page fails. Matching
 * is case-insensitive over whitespace-normalized text and bounded excerpts;
 * a document without a text layer reports `hasText: false` so the shell can
 * show the no-searchable-text state instead of claiming there are no matches.
 */
import type { DocumentOutlineItem, PageDocument, PageTextLayer } from '@libellus/reader-engine/types'

export const COMIC_SEARCH_MIN_QUERY = 2
export const COMIC_SEARCH_MAX_HITS = 100
export const COMIC_SEARCH_EXCERPT_BEFORE = 60
export const COMIC_SEARCH_EXCERPT_AFTER = 80

export interface ComicSearchHit {
  /** Zero-based page ordinal. */
  readonly page: number
  /** Outline chapter label for the page when the document has one. */
  readonly chapter?: string
  readonly pre: string
  readonly match: string
  readonly post: string
}

export interface ComicSearchProgress {
  readonly hits: readonly ComicSearchHit[]
  readonly hasText: boolean
  readonly page: number
  readonly done: boolean
}

export interface ComicSearchOptions {
  readonly signal?: AbortSignal
  readonly outline?: readonly DocumentOutlineItem[]
  readonly currentPage?: number
  readonly maxHits?: number
  readonly onProgress?: (progress: ComicSearchProgress) => void
}

export interface ComicSearchResult {
  readonly hits: readonly ComicSearchHit[]
  readonly hasText: boolean
  /** False only when the query was too short to search. */
  readonly searched: boolean
  readonly aborted: boolean
}

/** Trim and collapse whitespace so a multi-word query matches line/space runs in a page. */
export function normalizeComicSearchQuery(query: string): string {
  return query.replace(/\s+/g, ' ').trim()
}

/** The deepest/last outline entry at or before the page; null before the first chapter. */
export function outlineChapterForPage(
  outline: readonly DocumentOutlineItem[] | undefined,
  page: number,
): string | null {
  if (!outline || !outline.length) return null
  let chapter: string | null = null
  for (const item of outline) {
    if (item.page <= page) chapter = item.label
  }
  return chapter
}

/** Split hits into those at/after the current page first and earlier ones for the "From the beginning" rule. */
export function orderComicHits(
  hits: readonly ComicSearchHit[],
  currentPage: number,
): { ahead: ComicSearchHit[]; behind: ComicSearchHit[] } {
  const current = Number.isFinite(currentPage) ? Math.max(0, Math.floor(currentPage)) : 0
  const ahead: ComicSearchHit[] = []
  const behind: ComicSearchHit[] = []
  for (const hit of hits) (hit.page >= current ? ahead : behind).push(hit)
  const byPage = (a: ComicSearchHit, b: ComicSearchHit) => a.page - b.page
  ahead.sort(byPage)
  behind.sort(byPage)
  return { ahead, behind }
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function excerptAt(text: string, start: number, length: number): { pre: string; match: string; post: string } {
  const beforeStart = Math.max(0, start - COMIC_SEARCH_EXCERPT_BEFORE)
  const afterEnd = Math.min(text.length, start + length + COMIC_SEARCH_EXCERPT_AFTER)
  const preRaw = text.slice(beforeStart, start).trim()
  const postRaw = text.slice(start + length, afterEnd).trim()
  return {
    pre: `${beforeStart > 0 ? '…' : ''}${preRaw}`,
    match: text.slice(start, start + length),
    post: `${postRaw}${afterEnd < text.length ? '…' : ''}`,
  }
}

function isAbortError(error: unknown): boolean {
  const name = String((error as { name?: unknown } | null)?.name ?? '')
  const code = (error as { code?: unknown } | null)?.code
  return name === 'AbortError' || code === 'canceled'
}

export async function searchComicDocument(
  document: PageDocument,
  query: string,
  options: ComicSearchOptions = {},
): Promise<ComicSearchResult> {
  const normalizedQuery = normalizeComicSearchQuery(query)
  if (normalizedQuery.length < COMIC_SEARCH_MIN_QUERY) {
    return { hits: [], hasText: false, searched: false, aborted: Boolean(options.signal?.aborted) }
  }
  if (!document) return { hits: [], hasText: false, searched: true, aborted: false }
  const prepareText = document.prepareText?.bind(document)
  if (!prepareText) return { hits: [], hasText: false, searched: true, aborted: false }

  const maxHits = Math.max(0, Math.floor(options.maxHits ?? COMIC_SEARCH_MAX_HITS))
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', onAbort, { once: true })
  }
  const signal = controller.signal
  const hits: ComicSearchHit[] = []
  let hasText = false
  let aborted = false

  try {
    const pageCount = Math.max(0, Math.floor(document.pageCount()))
    const needle = normalizedQuery.toLowerCase()
    for (let page = 0; page < pageCount; page += 1) {
      if (signal.aborted) {
        aborted = true
        break
      }
      let layer: PageTextLayer | null = null
      try {
        let width = 1
        let height = 1
        if (typeof document.describePage === 'function') {
          const geometry = await document.describePage(page, signal)
          if (signal.aborted) {
            aborted = true
            break
          }
          width = geometry.sourceWidth
          height = geometry.sourceHeight
        } else {
          const descriptor = document.manifest?.pages?.[page]
          width = descriptor?.width ?? 1
          height = descriptor?.height ?? 1
        }
        if (!(width > 0) || !(height > 0)) continue
        layer = await prepareText(page, { x: 0, y: 0, width, height }, signal)
        if (signal.aborted) {
          aborted = true
          break
        }
        if (layer) {
          hasText = true
          if (maxHits > 0) {
            const text = normalizeText(layer.text)
            const haystack = text.toLowerCase()
            const chapter = outlineChapterForPage(options.outline, page) ?? undefined
            let from = 0
            while (hits.length < maxHits) {
              const index = haystack.indexOf(needle, from)
              if (index === -1) break
              hits.push({
                page,
                ...(chapter ? { chapter } : {}),
                ...excerptAt(text, index, needle.length),
              })
              from = index + Math.max(1, needle.length)
            }
          }
        }
        options.onProgress?.({
          hits: [...hits],
          hasText,
          page,
          done: page >= pageCount - 1 || hits.length >= maxHits,
        })
        if (hits.length >= maxHits && maxHits > 0) break
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          aborted = true
          break
        }
        // One unreadable page does not abort the search of the others.
      } finally {
        if (layer) {
          try {
            await layer.release()
          } catch {
            /* release is best effort */
          }
        }
      }
    }
    if (signal.aborted) aborted = true
  } finally {
    options.signal?.removeEventListener('abort', onAbort)
  }

  return { hits, hasText, searched: true, aborted }
}
