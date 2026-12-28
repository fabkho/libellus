import { runInNewContext } from 'node:vm'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BOOK_TITLE_FONTS,
  BOOK_TITLES_ATTRIBUTE,
  BOOK_TITLES_KEY,
  applyBookTitleFont,
  bookTitlesBootScript,
  parseBookTitleFont,
  readBookTitleFont,
  writeBookTitleFont,
  type BookTitleFont,
} from '@/utils/bookTitles'
import { useBookTitlesStore } from '@/stores/bookTitles'

/**
 * The Book titles setting (utils/bookTitles.ts): the design's serif until she
 * picks sans, kept on this device, put on the page as `data-book-titles="sans"`
 * and applied before first paint by the boot script appended to the theme boot.
 */
function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

function fakeDocument() {
  const attributes = new Map<string, string>()
  return {
    attributes,
    documentElement: {
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
      removeAttribute: (name: string) => void attributes.delete(name),
    },
  }
}

function blockedStorage() {
  return {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    },
    removeItem: () => {
      throw new Error('blocked')
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Book titles rule', () => {
  it('offers Serif and Sans, with serif the default for anything unknown', () => {
    expect(BOOK_TITLE_FONTS).toEqual(['serif', 'sans'])
    expect(parseBookTitleFont('sans')).toBe('sans')
    expect(parseBookTitleFont('serif')).toBe('serif')
    expect(parseBookTitleFont(null)).toBe('serif')
    expect(parseBookTitleFont(undefined)).toBe('serif')
    expect(parseBookTitleFont('')).toBe('serif')
    expect(parseBookTitleFont('sans-serif')).toBe('serif')
  })

  it('persists only the validated sans under a key sign-out keeps, and clears it for serif', () => {
    const storage = memoryStorage()
    expect(readBookTitleFont(storage)).toBe('serif')
    expect(BOOK_TITLES_KEY).toBe('libellus-book-titles')
    expect(BOOK_TITLES_KEY.startsWith('libellus.')).toBe(false)

    writeBookTitleFont(storage, 'sans')
    expect(storage.items.get(BOOK_TITLES_KEY)).toBe('sans')
    expect(readBookTitleFont(storage)).toBe('sans')

    writeBookTitleFont(storage, 'serif')
    expect(storage.items.has(BOOK_TITLES_KEY)).toBe(false)
    expect(readBookTitleFont(storage)).toBe('serif')

    // An unchecked runtime value never lands in storage.
    writeBookTitleFont(storage, 'comic' as BookTitleFont)
    expect(storage.items.has(BOOK_TITLES_KEY)).toBe(false)
  })

  it('survives storage that throws', () => {
    const broken = blockedStorage()
    expect(readBookTitleFont(broken)).toBe('serif')
    expect(() => writeBookTitleFont(broken, 'sans')).not.toThrow()
    expect(() => writeBookTitleFont(broken, 'serif')).not.toThrow()
  })

  it('marks the page only for sans, and takes the attribute off for serif', () => {
    const doc = fakeDocument()
    expect(BOOK_TITLES_ATTRIBUTE).toBe('data-book-titles')
    applyBookTitleFont(doc, 'sans')
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')
    applyBookTitleFont(doc, 'serif')
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
    applyBookTitleFont(doc, 'sans')
    applyBookTitleFont(doc, 'comic' as BookTitleFont)
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })
})

describe('the boot script, before the first paint', () => {
  const boot = (stored: Record<string, string>) => {
    const doc = fakeDocument()
    runInNewContext(bookTitlesBootScript(), { localStorage: memoryStorage(stored), document: doc })
    return doc
  }

  it('puts a stored sans on the page before any module loads', () => {
    const doc = boot({ [BOOK_TITLES_KEY]: 'sans' })
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')
  })

  it('leaves the page serif without a choice, or with junk', () => {
    for (const stored of [{}, { [BOOK_TITLES_KEY]: 'serif' }, { [BOOK_TITLES_KEY]: 'comic' }]) {
      const doc = boot(stored)
      expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
    }
  })

  it('never throws, even without storage or with storage that throws', () => {
    expect(() => runInNewContext(bookTitlesBootScript(), { document: fakeDocument() })).not.toThrow()
    const blocked = {
      get localStorage() {
        throw new Error('blocked')
      },
      document: fakeDocument(),
    }
    expect(() => runInNewContext(bookTitlesBootScript(), blocked)).not.toThrow()
    expect(blocked.document.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })
})

describe('the Book titles store', () => {
  function mount(stored: Record<string, string> = {}, storage = memoryStorage(stored), doc = fakeDocument()) {
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('document', doc)
    setActivePinia(createPinia())
    return { store: useBookTitlesStore(), storage, doc }
  }

  it('defaults to serif with no stored choice and no attribute', () => {
    const { store, storage, doc } = mount()
    expect(store.font).toBe('serif')
    expect(storage.items.has(BOOK_TITLES_KEY)).toBe(false)
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('reads a stored sans at boot and puts it on the page', () => {
    const { store, doc } = mount({ [BOOK_TITLES_KEY]: 'sans' })
    expect(store.font).toBe('sans')
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')
  })

  it('set stores sans, applies the attribute, and returns to serif by removing both', () => {
    const { store, storage, doc } = mount()
    store.set('sans')
    expect(store.font).toBe('sans')
    expect(storage.items.get(BOOK_TITLES_KEY)).toBe('sans')
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')

    store.set('serif')
    expect(store.font).toBe('serif')
    expect(storage.items.has(BOOK_TITLES_KEY)).toBe(false)
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('set validates an unchecked value back to the serif default', () => {
    const { store, storage, doc } = mount({ [BOOK_TITLES_KEY]: 'sans' })
    store.set('comic' as BookTitleFont)
    expect(store.font).toBe('serif')
    expect(storage.items.has(BOOK_TITLES_KEY)).toBe(false)
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('reset removes both the stored key and the attribute', () => {
    const { store, storage, doc } = mount()
    store.set('sans')
    store.reset()
    expect(store.font).toBe('serif')
    expect(storage.items.has(BOOK_TITLES_KEY)).toBe(false)
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('start re-reads the device after a change elsewhere', () => {
    const { store, storage, doc } = mount()
    storage.items.set(BOOK_TITLES_KEY, 'sans')
    store.start()
    expect(store.font).toBe('sans')
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')
    storage.items.delete(BOOK_TITLES_KEY)
    store.start()
    expect(store.font).toBe('serif')
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('keeps working when storage refuses every operation', () => {
    const storage = blockedStorage()
    const { store, doc } = mount({}, storage)
    expect(store.font).toBe('serif')
    expect(() => store.set('sans')).not.toThrow()
    expect(store.font).toBe('sans')
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')
    expect(() => store.reset()).not.toThrow()
    expect(store.font).toBe('serif')
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('keeps working when reading localStorage itself throws', () => {
    const doc = fakeDocument()
    vi.stubGlobal('window', {
      get localStorage() {
        throw new Error('blocked')
      },
    })
    vi.stubGlobal('document', doc)
    setActivePinia(createPinia())
    const store = useBookTitlesStore()
    expect(store.font).toBe('serif')
    expect(() => store.set('sans')).not.toThrow()
    expect(store.font).toBe('sans')
    expect(doc.attributes.get(BOOK_TITLES_ATTRIBUTE)).toBe('sans')
    expect(() => store.reset()).not.toThrow()
    expect(doc.attributes.has(BOOK_TITLES_ATTRIBUTE)).toBe(false)
  })

  it('holds the choice in memory when no browser globals exist', () => {
    setActivePinia(createPinia())
    const store = useBookTitlesStore()
    expect(store.font).toBe('serif')
    expect(() => store.set('sans')).not.toThrow()
    expect(store.font).toBe('sans')
    expect(() => store.reset()).not.toThrow()
    expect(store.font).toBe('serif')
  })
})
