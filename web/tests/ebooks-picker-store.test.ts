import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryEntry } from '@/data/library'

/**
 * H2: the Book picker's header read (`addForBook`) must never reject unhandled on an unreadable
 * File (`NotReadableError`/`NotFoundError`, raw CDP path, revoked permission, cloud placeholder).
 * It resolves false with a safe stable `error` value, no dispatch to EPUB/PDF/CBZ/images, and no
 * stuck busy/pending state. The store's other Pinia/Nuxt auto-import dependencies are stood in.
 */

const session = reactive<{ member: { id: string; email?: string; name?: string } | null }>({ member: null })
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('~/stores/library', () => ({
  useLibraryStore: () => ({
    $onAction: () => undefined,
    loaded: false,
    reading: [],
    wantToRead: [],
    finished: [],
    entryForBook: () => null,
    entryById: () => null,
    load: async () => undefined,
    cleanup: async () => undefined,
    reconcile: async () => undefined,
  }),
}))
vi.mock('~/stores/sync', () => ({ useSyncStore: () => ({ pending: 0 }) }))
vi.mock('~/stores/search', () => ({ useSearchStore: () => ({ open: () => undefined, close: () => undefined, query: '', linking: false }) }))
vi.mock('~/stores/edition', () => ({ useEditionStore: () => ({ error: null, changeTo: async () => ({}) }) }))
vi.mock('~/utils/readerChunks', () => ({ prefetchReader: vi.fn() }))

const ENTRY = {
  id: 'entry-1',
  status: 'want_to_read',
  addedAt: '2026-10-01T00:00:00Z',
  pageCountOverride: null,
  latestSession: null,
  book: { id: 'book-1', title: 'A Book', authors: ['An Author'] },
} as unknown as LibraryEntry

/** A File-like whose slice().arrayBuffer() rejects with the named browser error and a raw detail message. */
function unreadableFile(name: string, type: string, errorName: string): File {
  const raw = Object.assign(new Error(`raw browser detail: ${errorName} /private/path`), { name: errorName })
  return {
    name,
    type,
    size: 4096,
    lastModified: 1_700_000_000_000,
    slice: () => ({ arrayBuffer: () => Promise.reject(raw) }),
  } as unknown as File
}

async function store() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('shallowRef', shallowRef)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('isOnline', () => true)
  setActivePinia(createPinia())
  const { useEbooksStore } = await import('@/stores/ebooks')
  return useEbooksStore()
}

let unhandled: unknown[] = []
const onUnhandled = (reason: unknown) => void unhandled.push(reason)

beforeEach(() => {
  unhandled = []
  process.on('unhandledRejection', onUnhandled)
})
afterEach(() => {
  process.off('unhandledRejection', onUnhandled)
  vi.unstubAllGlobals()
})

describe('Book picker header read boundary (H2)', () => {
  it('resolves false with a safe unavailable error for NotReadable/NotFound Files before any format dispatch', async () => {
    const files = [
      unreadableFile('book.epub', 'application/epub+zip', 'NotReadableError'),
      unreadableFile('comic.pdf', 'application/pdf', 'NotReadableError'),
      unreadableFile('comic.cbz', 'application/vnd.comicbook+zip', 'NotFoundError'),
      unreadableFile('pages.zip', 'application/zip', 'NotReadableError'),
      unreadableFile('scan.jpg', 'image/jpeg', 'NotReadableError'),
    ]
    for (const file of files) {
      const ebooks = await store()
      await expect(ebooks.addForBook(file, ENTRY)).resolves.toBe(false)
      expect(ebooks.error, file.name).toBe('unavailable')
      expect(ebooks.busy).toBeNull()
      // The safe error stays attached to the Book entry (Ebook.vue shows it only when pickedFor matches).
      expect(ebooks.pickedFor).toBe(ENTRY.id)
      expect(ebooks.question).toBeNull()
      expect(ebooks.pendingImageSet).toBeNull()
      expect(String(ebooks.error)).not.toContain('raw browser detail')
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unhandled).toEqual([])
  })

  it('confirmPick goes through the same boundary and never rejects or leaves the question/busy stuck', async () => {
    const ebooks = await store()
    const file = unreadableFile('book.epub', 'application/epub+zip', 'NotReadableError')
    ebooks.question = { file, entry: ENTRY, title: 'A Book', authors: ['An Author'] }
    await expect(ebooks.confirmPick()).resolves.toBe(false)
    expect(ebooks.question).toBeNull()
    expect(ebooks.error).toBe('unavailable')
    expect(ebooks.busy).toBeNull()
    expect(ebooks.pickedFor).toBe(ENTRY.id)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unhandled).toEqual([])
  })
})
