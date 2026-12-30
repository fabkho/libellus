import { describe, expect, it } from 'vitest'
import { BOTH_READ_REEL_LIMIT, REEL_ASSET_KEYS, REEL_BOOK_HEIGHT, REEL_BOOK_KEYS, bothReadReelDocument, reelItems, sameReelBooks } from '../app/data/bothReadReel'
import { coverFor } from '../app/utils/coverSize'
import { validateLibraryFile } from '../app/data/export/regalLibraryFile'
import type { BothRead } from '../app/data/socialShapes'
import { bookColour } from '../app/utils/bookColour'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

/**
 * "You both read" as Regal's reel (data/bothReadReel.ts): the document carries only the whitelisted keys of a
 * friend's data (the privacy test), manual and unverified Books, colours, cover sizes, the cap. Synthetic data.
 */

const OUTSIDE = 'Outside the catalogue'
let counter = 0

function item(over: Partial<BothRead['book']> = {}, hers: Partial<BothRead['hers']> = {}): BothRead {
  counter++
  return {
    book: {
      id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
      title: `Shared ${counter}`,
      authors: ['A. Writer', 'B. Writer'],
      year: 2019,
      coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/Publication/v4/aa/bb/${counter}.jpg/600x900bb.jpg`,
      coverThumbhash: null,
      coverColors: { dominant: '#1f3f5b', secondary: '#d9c9a3' },
      manual: false,
      unverified: false,
      ...over,
    },
    hers: { rating: 18, endedOn: '2026-03-02', ...hers },
    mine: { rating: 12, endedOn: '2026-01-05' },
  }
}

const docOf = (items: BothRead[], limit?: number) => bothReadReelDocument(items, { outside: OUTSIDE, generatedAt: '2026-10-28T09:00:00Z', limit })

describe('bothReadReelDocument', () => {
  it('is a valid Regal library file', () => {
    const result = validateLibraryFile(docOf([item(), item({ coverUrl: null, coverColors: null }), item({ manual: true })]))
    expect(result.ok).toBe(true)
  })

  it('carries only the whitelisted keys of a friend’s data (the privacy test)', () => {
    const rich = item({}, { rating: 20, endedOn: '2026-09-09' })
    // What a later change might be tempted to add: nothing of it may reach the component.
    Object.assign(rich.book, { review: 'Spoiler: she dies', description: 'A blurb', pageCount: 412, isbn13: '9780000000002' })
    const doc = docOf([rich, item()])
    for (const book of doc.books) {
      expect(Object.keys(book).sort()).toEqual([...REEL_BOOK_KEYS].filter((key) => key in book).sort())
      for (const key of Object.keys(book.assets ?? {})) expect(REEL_ASSET_KEYS as readonly string[]).toContain(key)
      expect(book.status).toBe('read')
    }
    expect(Object.keys(doc).sort()).toEqual(['books', 'generatedAt', 'generator', 'version'])
    // No rating, no day, none of the caller's own read, no free text, anywhere in the serialised document.
    const text = JSON.stringify(doc)
    for (const leak of ['Spoiler', 'A blurb', '412', '9780000000002', '2026-09-09', '2026-03-02', '2026-01-05', 'rating', 'hers', 'mine', 'dateRead', 'review', 'pages']) {
      expect(text).not.toContain(leak)
    }
  })

  it('keeps her edition’s id, title and authors in the order of the answer (her newest first)', () => {
    const items = [item(), item(), item()]
    const doc = docOf(items)
    expect(doc.books.map((b) => b.id)).toEqual(items.map((i) => i.book.id))
    expect(doc.books[0]).toMatchObject({ title: need(items[0]).book.title, authors: ['A. Writer', 'B. Writer'] })
  })

  it('asks for every cover at the Book\'s height times the pixel ratio (coverAt): one address for the front and the rest', () => {
    const only = item()
    for (const dpr of [1, 2, 3]) {
      const [book] = bothReadReelDocument([only], { outside: OUTSIDE, covers: { dpr } }).books
      expect(need(need(book).assets).front).toBe(coverFor(only.book.coverUrl, { height: REEL_BOOK_HEIGHT, dpr }))
      expect(need(need(book).assets).pile, 'no second copy: the poster, the preload and the textures name the one address').toBeUndefined()
      expect(need(need(book).assets).color).toBe(bookColour(only.book).colour)
    }
    // 300 px tall is 200 px wide: the 240 box at 1×, 400 → 480 at 2×, 600 at 3×.
    expect(need(need(bothReadReelDocument([only], { outside: OUTSIDE }).books[0]).assets).front).toContain('240x360')
    expect(need(need(bothReadReelDocument([only], { outside: OUTSIDE, covers: { dpr: 2 } }).books[0]).assets).front).toContain('480x720')
    expect(need(need(bothReadReelDocument([only], { outside: OUTSIDE, covers: { dpr: 3 } }).books[0]).assets).front).toContain('600x900')
  })

  it('on a Pages build the covers come through our own cache, on the page\'s origin, CORS-clean for the canvas', () => {
    const only = item()
    const front = need(need(need(bothReadReelDocument([only], { outside: OUTSIDE, covers: { dpr: 2, proxy: true, origin: 'https://libellus.example' } }).books[0]).assets).front)
    const url = new URL(front)
    expect(url.origin + url.pathname).toBe('https://libellus.example/cover')
    // The cover at the sized address the edge keys its cache by (utils/coverSize.ts), not the stored spelling.
    expect(url.searchParams.get('u')).toContain('480x720')
    expect(url.searchParams.get('w')).toBe('480')
    expect(front).toBe(coverFor(only.book.coverUrl, { height: REEL_BOOK_HEIGHT, dpr: 2, proxy: true, origin: 'https://libellus.example' }))
  })

  // Our own stored copies (docs/plans/owned-covers.md §5): the reel names `/c/<key>/<width>` on the page's origin, one
  // address per cover at the size it draws; the switch off names the source exactly as before.
  it('draws our stored copy when the Book has one and the switch is on, the source otherwise', () => {
    const key = 'c0ffeec0ffeec0ffeec0ffeec0ffeec0'
    const keyed = item({ coverKey: key, coverWidths: [120, 240, 360, 600] })
    const front = (covers: Parameters<typeof bothReadReelDocument>[1]['covers']) =>
      need(need(bothReadReelDocument([keyed], { outside: OUTSIDE, covers }).books[0]).assets).front
    // 300 px tall is 200 px wide: 400 device px at 2×, so the 600 stored width (the widest); 240 at 1×.
    expect(front({ dpr: 2, own: true, origin: 'https://libellus.example' })).toBe(`https://libellus.example/c/${key}/600`)
    expect(front({ dpr: 1, own: true, origin: 'https://libellus.example' })).toBe(`https://libellus.example/c/${key}/240`)
    // Off is today's address, key or no key (nothing keeps a copy it cannot check).
    expect(front({ dpr: 2, own: false })).toBe(coverFor(keyed.book.coverUrl, { height: REEL_BOOK_HEIGHT, dpr: 2 }))
    expect(front({ dpr: 2 })).toBe(coverFor(keyed.book.coverUrl, { height: REEL_BOOK_HEIGHT, dpr: 2 }))
    expect(need(need(bothReadReelDocument([keyed], { outside: OUTSIDE, covers: { dpr: 2, own: true } }).books[0]).assets).front).toBe(`/c/${key}/600`)
  })

  it('a Book without a cover has no image and its Placeholder’s colour', () => {
    const bare = item({ coverUrl: null, coverColors: null })
    const [book] = docOf([bare]).books
    expect(need(book).assets).toEqual({ color: bookColour(bare.book).colour })
  })

  it('a Manual book is drawn as any other', () => {
    const [book] = docOf([item({ manual: true })]).books
    expect(need(book).title).toMatch(/^Shared/)
    expect(need(need(book).assets).front).toBeTruthy()
  })

  it('an unverified Book is the one string: no title, authors or cover of it reach the document', () => {
    const secret = item({ title: 'Secret Title', authors: ['Secret Author'], unverified: true })
    const doc = docOf([secret])
    const text = JSON.stringify(doc)
    expect(doc.books[0]).toMatchObject({ title: OUTSIDE, authors: [] })
    expect(need(doc.books[0]).assets).toEqual({ color: bookColour({ title: OUTSIDE, coverUrl: null, coverColors: null, coverThumbhash: null }).colour })
    expect(text).not.toContain('Secret')
    expect(text).not.toContain('mzstatic')
  })

  it('caps the reel at the newest 24 and keeps a Book once', () => {
    const many = Array.from({ length: 300 }, () => item())
    expect(docOf(many).books).toHaveLength(BOTH_READ_REEL_LIMIT)
    expect(need(docOf(many).books[0]).id).toBe(need(many[0]).book.id)
    const again = item()
    expect(reelItems([again, item(), again])).toHaveLength(2)
    expect(docOf(many, 5).books).toHaveLength(5)
  })

  it('is empty for no Books', () => {
    expect(docOf([]).books).toEqual([])
  })
})

describe('sameReelBooks', () => {
  it('holds when the same answer arrives again, whatever the time or the array', () => {
    const items = [item(), item()]
    const first = bothReadReelDocument(items, { outside: OUTSIDE, generatedAt: '2026-10-28T09:00:00Z' })
    const again = bothReadReelDocument(structuredClone(items), { outside: OUTSIDE, generatedAt: '2026-10-28T09:05:00Z' })
    expect(sameReelBooks(first, again)).toBe(true)
  })
  it('breaks when a Book, its cover or the order changes', () => {
    const items = [item(), item()]
    const base = docOf(items)
    expect(sameReelBooks(base, docOf([need(items[1]), need(items[0])]))).toBe(false)
    expect(sameReelBooks(base, docOf([need(items[0])]))).toBe(false)
    expect(sameReelBooks(base, docOf([need(items[0]), item({ coverUrl: null })]))).toBe(false)
  })
  it('changes with the language of the one string an unverified Book shows', () => {
    const items = [item({ unverified: true })]
    expect(sameReelBooks(docOf(items), bothReadReelDocument(items, { outside: 'Außerhalb des Katalogs' }))).toBe(false)
  })
})
