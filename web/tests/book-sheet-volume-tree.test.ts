// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compile, createApp, defineComponent, nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * Rendered-tree contract for the Book sheet's canonical volume root: the live
 * `DetailVolume` and the `DetailBody` that mounts it render one `book.volume`
 * root (never a second `book.sheet.volume` fallthrough id), so the flight's
 * live-art lookup, the reverse pose read and the Android harness all find it.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

function templateOf(source: string): string {
  const start = source.indexOf('<template>')
  const end = source.lastIndexOf('</template>')
  return source.slice(start + '<template>'.length, end)
}

function volumeComponent() {
  const src = read('components/book/DetailVolume.vue')
  const options = {
    setup() {
      return {
        rootEl: null,
        volumeStyle: {},
        flip: { face: 'front', phase: 'idle' },
        reduced: false,
        onKeydown: () => undefined,
        onPointerDown: () => undefined,
        showCover: false,
        coverSrc: null,
        coverSrcset: null,
        title: 'A Book',
        authorLine: 'A. Writer',
        description: '',
        isbn13: null,
        t: (key: string) => key,
        label: 'Show back',
        summaryId: 'volume-summary',
        summary: 'Front cover',
        onClick: () => undefined,
        onTransitionEnd: () => undefined,
      }
    },
    render: compile(templateOf(src)),
  }
  return defineComponent(options)
}

function bodyComponent() {
  const src = read('components/book/DetailBody.vue')
  const volume = volumeComponent()
  const options = {
    components: { BookDetailVolume: volume },
    setup() {
      const state: Record<string, unknown> = {
        t: (key: string) => key,
        loading: false,
        heroBook: { title: 'A Book', authors: ['A. Writer'], coverColors: null },
        frame: 'sheet',
        book: null,
        description: '',
        clothColor: 'var(--color-cloth1)',
        volume: { face: 'front', reduced: false },
        volumeData: { coverSrc: null, coverSrcset: null },
        coverSlotProps: {},
        coverWidth: '164px',
        coverFlipped: false,
        coverImage: () => ({ src: null, srcset: null, sizes: '', fallbacks: [] }),
        coverHosts: {},
        heroIdentity: undefined,
        coverFallback: false,
        titleOpen: false,
        titleCut: false,
        toggleTitle: () => undefined,
        ebooks: { copyQuestion: false },
        emit: () => undefined,
        withMember: null,
        readingDays: undefined,
        ebook: undefined,
        readFailed: false,
        updateOffered: false,
        recovering: false,
        readerOpen: false,
        comicOpening: false,
        comicReadFailed: false,
        openComicState: undefined,
        approximateOffer: undefined,
        approximateOpen: false,
        onComicSettled: () => undefined,
        closeComic: () => undefined,
        approximateJump: () => undefined,
        approximateStart: () => undefined,
        openCollections: () => undefined,
        openOptions: () => undefined,
        optionsOpen: false,
      }
      return state
    },
    render: compile(templateOf(src)),
  }
  return defineComponent(options)
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Book sheet rendered volume root', () => {
  it('mounts DetailBody with one canonical book.volume node and no book.sheet.volume override', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(bodyComponent())
    app.mount(host)
    await nextTick()

    const root = host.querySelector<HTMLElement>('[data-testid="book.volume"]')
    expect(root).not.toBeNull()
    expect(root?.classList.contains('detail-volume')).toBe(true)
    expect(root?.querySelector('[data-testid="book.volume.flip"]') ?? null).not.toBeNull()
    expect(host.querySelector('[data-testid="book.sheet.volume"]')).toBeNull()
    // The same selectors DetailSheet and useShelfBookFlight use find this node.
    expect(host.querySelector('[data-testid="book.cover"] [data-testid="book.volume"]')).toBe(root)
    expect(host.querySelector('[data-testid="book.cover"] [data-testid="book.sheet.volume"]')).toBeNull()
    expect(root?.getAttribute('data-face')).toBe('front')
    app.unmount()
  })

  it('keeps the canonical selector in both components and the flight/Android consumers', () => {
    const body = read('components/book/DetailBody.vue')
    const volume = read('components/book/DetailVolume.vue')
    const sheet = read('components/book/DetailSheet.vue')
    const flight = read('composables/useShelfBookFlight.ts')
    const android = readFileSync(join(web, 'e2e/android/shelf.ts'), 'utf8')
    expect(volume).toContain('data-testid="book.volume"')
    expect(body).not.toContain('book.sheet.volume')
    // A seeded preview (the verified row) names the Book route key while the catalogue read is pending.
    expect(body).toContain('parseBookKey(key.value)')
    expect(body).toContain('if (!preview.value) return null')
    for (const source of [sheet, flight, android]) {
      expect(source).toContain('book.volume')
      expect(source).not.toContain('book.sheet.volume')
    }
    expect(sheet).toContain(`[data-testid="book.cover"] [data-testid="book.volume"]`)
    expect(flight).toContain(`[data-testid="book.cover"] [data-testid="book.volume"]`)
  })
})
