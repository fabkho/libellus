import { describe, expect, it } from 'vitest'
import { intrinsicPageGeometry } from '@libellus/reader-engine/geometry'
import type { DocumentManifest, DocumentOutlineItem, PageDocument, SourceRect } from '@libellus/reader-engine/types'
import {
  COMIC_SEARCH_EXCERPT_AFTER,
  COMIC_SEARCH_EXCERPT_BEFORE,
  normalizeComicSearchQuery,
  orderComicHits,
  outlineChapterForPage,
  searchComicDocument,
  type ComicSearchHit,
} from '@/components/comics/search'

type FakePage = {
  text?: string | null
  error?: boolean
}

function manifest(pageCount: number): DocumentManifest {
  return {
    version: 1,
    format: 'pdf',
    orderVersion: 1,
    pageCount,
    hints: {},
    metadata: { title: 'Synthetic' },
  }
}

function makeDocument(pages: FakePage[], options: { describeDelay?: Promise<void> } = {}) {
  const stats = {
    described: [] as number[],
    prepared: [] as number[],
    released: 0,
    visible: [] as SourceRect[],
  }
  const document: PageDocument = {
    manifest: manifest(pages.length),
    pageCount: () => pages.length,
    async describePage(ordinal, signal) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      if (options.describeDelay) await options.describeDelay
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      stats.described.push(ordinal)
      return intrinsicPageGeometry(ordinal, [0, 0, 1200, 1600], 0, 1)
    },
    async preparePage() {
      throw new Error('preparePage is not used by search')
    },
    async prepareText(ordinal, visibleSource, signal) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      const page = pages[ordinal]
      if (page?.error) throw new Error('page text failed')
      stats.prepared.push(ordinal)
      stats.visible.push(visibleSource)
      if (!page || page.text === undefined || page.text === null) return null
      const text = page.text
      return {
        page: ordinal,
        sourceBounds: visibleSource,
        items: [],
        text,
        release() {
          stats.released += 1
        },
      }
    },
    async close() { /* no-op */ },
  }
  return { document, stats }
}

describe('comic search over page text layers', () => {
  it('normalizes queries and matches case-insensitively across whitespace runs with bounded excerpts', async () => {
    const longBefore = 'a'.repeat(100)
    const longAfter = 'b'.repeat(100)
    const { document, stats } = makeDocument([{ text: `${longBefore}\nNeedle   in\tTHEREFORE  haystack\n${longAfter}` }, { text: null }])
    const result = await searchComicDocument(document, '  needle in therefore   haystack  ')
    expect(normalizeComicSearchQuery('  needle   in\ttherefore\nhaystack  ')).toBe('needle in therefore haystack')
    expect(result.searched).toBe(true)
    expect(result.aborted).toBe(false)
    expect(result.hasText).toBe(true)
    expect(result.hits).toHaveLength(1)
    const hit = need(result.hits[0])
    expect(hit.page).toBe(0)
    expect(hit.match).toBe('Needle in THEREFORE haystack')
    expect(hit.pre.length).toBeLessThanOrEqual(COMIC_SEARCH_EXCERPT_BEFORE + 1)
    expect(hit.post.length).toBeLessThanOrEqual(COMIC_SEARCH_EXCERPT_AFTER + 1)
    expect(hit.pre.startsWith('…')).toBe(true)
    expect(hit.post.endsWith('…')).toBe(true)
    expect(stats.visible[0]).toEqual({ x: 0, y: 0, width: 1200, height: 1600 })
    expect(stats.released).toBe(1)
  })

  it('adds outline chapters as eyebrows, caps hits, and reports no matches in a text PDF', async () => {
    const outline: DocumentOutlineItem[] = [
      { label: 'Front matter', page: 0, depth: 0 },
      { label: 'Chapter 2', page: 2, depth: 0 },
    ]
    const { document } = makeDocument(
      [
        { text: 'The lamp is lit. Another lamp. Third lamp. Fourth lamp.' },
        { text: 'Nothing here' },
        { text: 'A lamp in chapter two.' },
      ],
      {},
    )
    const capped = await searchComicDocument(document, 'lamp', { outline, maxHits: 2 })
    expect(capped.hits).toHaveLength(2)
    expect(capped.hits.every((hit) => hit.page === 0 && hit.chapter === 'Front matter')).toBe(true)
    const all = await searchComicDocument(document, 'lamp', { outline })
    expect(all.hits.map((hit) => [hit.page, hit.chapter])).toEqual([
      [0, 'Front matter'],
      [0, 'Front matter'],
      [0, 'Front matter'],
      [0, 'Front matter'],
      [2, 'Chapter 2'],
    ])
    expect(outlineChapterForPage(outline, 1)).toBe('Front matter')
    expect(outlineChapterForPage(outline, 2)).toBe('Chapter 2')
    expect(outlineChapterForPage(outline, 0)).toBe('Front matter')
    expect(outlineChapterForPage([{ label: 'Later', page: 3, depth: 0 }], 0)).toBeNull()
    const none = await searchComicDocument(document, 'zebra')
    expect(none).toMatchObject({ hits: [], hasText: true, searched: true, aborted: false })
  })

  it('reports no searchable text for image-only pages and a document without prepareText', async () => {
    const { document } = makeDocument([{ text: null }, { text: undefined }])
    const noText = await searchComicDocument(document, 'lamp')
    expect(noText).toMatchObject({ hits: [], hasText: false, searched: true, aborted: false })

    const plain: PageDocument = {
      manifest: manifest(2),
      pageCount: () => 2,
      async describePage(ordinal) {
        return intrinsicPageGeometry(ordinal, [0, 0, 1200, 1600], 0, 1)
      },
      async preparePage() {
        throw new Error('unused')
      },
      async close() { /* no-op */ },
    }
    const withoutPrepareText = await searchComicDocument(plain, 'lamp')
    expect(withoutPrepareText).toMatchObject({ hits: [], hasText: false, searched: true, aborted: false })
    const tooShort = await searchComicDocument(document, 'l')
    expect(tooShort.searched).toBe(false)
  })

  it('releases every text layer on error and abort, stops scanning after abort, and reports aborted', async () => {
    const { document, stats } = makeDocument([{ text: 'Lamp one' }, { error: true }, { text: 'Lamp three' }])
    const withError = await searchComicDocument(document, 'lamp')
    expect(withError.hits).toHaveLength(2)
    expect(withError.hits.map((hit) => hit.page)).toEqual([0, 2])
    expect(stats.prepared).toEqual([0, 2])
    expect(stats.released).toBe(2)

    const { document: abortDoc, stats: abortStats } = makeDocument([{ text: 'Lamp one' }, { text: 'Lamp two' }, { text: 'Lamp three' }])
    const controller = new AbortController()
    const result = await searchComicDocument(abortDoc, 'lamp', {
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.page === 0) controller.abort()
      },
    })
    expect(result.aborted).toBe(true)
    expect(result.hits.map((hit) => hit.page)).toEqual([0])
    expect(abortStats.prepared).toEqual([0])
    expect(abortStats.described).toEqual([0])
    expect(abortStats.released).toBe(1)

    const preAborted = new AbortController()
    preAborted.abort()
    const { document: untouched, stats: untouchedStats } = makeDocument([{ text: 'Lamp' }])
    const already = await searchComicDocument(untouched, 'lamp', { signal: preAborted.signal })
    expect(already.aborted).toBe(true)
    expect(already.hits).toEqual([])
    expect(untouchedStats.prepared).toEqual([])
  })

  it('orders hits at/after the current page first, then earlier hits under From the beginning', () => {
    const hits: ComicSearchHit[] = [
      { page: 0, pre: '', match: 'lamp', post: '' },
      { page: 3, pre: '', match: 'lamp', post: '' },
      { page: 1, pre: '', match: 'lamp', post: '' },
      { page: 2, pre: '', match: 'lamp', post: '' },
      { page: 2, pre: 'again ', match: 'lamp', post: '' },
    ]
    const ordered = orderComicHits(hits, 2)
    expect(ordered.ahead.map((hit) => hit.page)).toEqual([2, 2, 3])
    expect(need(ordered.ahead[0]).pre).toBe('')
    expect(need(ordered.ahead[1]).pre).toBe('again ')
    expect(ordered.behind.map((hit) => hit.page)).toEqual([0, 1])
    expect(orderComicHits(hits, 0).behind).toEqual([])
    expect(orderComicHits(hits, 9).ahead).toEqual([])
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
