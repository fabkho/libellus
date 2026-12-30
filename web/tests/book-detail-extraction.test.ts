import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * The Book detail extraction (B1): the page keeps only its host chrome and the
 * address, the shared body owns the content with explicit props/emits/refs, and
 * neither adds a second store or copies the template. The body must render the
 * same content, in the same order, with today's lazy imports and edition flow.
 */
const web = fileURLToPath(new URL('../', import.meta.url))
const read = (path: string) => readFileSync(`${web}${path}`, 'utf8')
const code = (source: string) => source.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
const page = read('app/pages/book/[key].vue')
const body = read('app/components/book/DetailBody.vue')
const host = read('app/components/book/DetailReader.vue')
const about = read('app/components/book/DetailAbout.vue')
const content = read('app/composables/useBookDetailContent.ts')
const row = read('app/components/together/BookRow.vue')

describe('book page host', () => {
  it('keeps the page meta, route parsing, document title, top bar and back fallback', () => {
    expect(page).toContain("definePageMeta({ layout: 'tabs', screen: 'book', pushed: true, key: bookPageKey })")
    expect(page).toMatch(/import \{ bookPageKey, followEdition \} from '~\/utils\/bookPageKey'/)
    expect(page).toMatch(/import \{ WITH_PARAM \} from '~\/utils\/buddyPreselect'/)
    expect(page).toContain('const routeKey = computed(() => String(route.params.key))')
    expect(page).toContain('const withMember = computed(() => route.query[WITH_PARAM])')
    expect(page).toMatch(/useHead\(\{ title: \(\) => \(title\.value \? `\$\{title\.value\} · \$\{t\('app\.name'\)\}` : t\('app\.name'\)\) \}\)/)
    expect(squash(page)).toContain(squash('<UiTopBar :back-label="t(\'book.back\')" back-testid="book.back" @back="back">'))
    expect(page).toContain('data-testid="book.options"')
    expect(page).toContain('@click="body?.openOptions()"')
    expect(page).toContain('if (window.history.state?.back) router.back()')
    expect(page).toContain("else void router.replace('/library')")
  })

  it('renders the shared body with explicit key, preselection and framing, and owns address replacement', () => {
    expect(page).toContain('<BookDetailBody')
    expect(page).toContain('ref="body"')
    expect(page).toContain(':page-key="routeKey"')
    expect(page).toContain(':with-member="withMember"')
    expect(page).toContain('frame="page"')
    expect(page).toContain('@replace-key="replaceKey"')
    expect(page).toContain('@title-change="title = $event"')
    expect(page).toContain('@removed="back"')
    expect(page).toContain("void router.replace(bookOpenHref(next, typeof withMember.value === 'string' ? withMember.value : null))")
    expect(page).toContain('@supports (animation-timeline: scroll(root block)) and (animation-range: 0px 1px)')
    expect(page).toContain(":class=\"{ 'book-card': card }\"")
  })

  it('has no copy of the detail content and no body route reader', () => {
    for (const id of ['book.hero', 'book.actions', 'book.about', 'book.actionPair', 'book.progressChart', 'book.collections', 'book.history', 'book.readers', 'book.missing']) {
      expect(page, id).not.toContain(`data-testid="${id}"`)
    }
    expect(page).not.toContain('<UiFlipCover')
    expect(page).not.toContain('<BookProgressLog')
    expect(page).not.toContain('<BookOptionsSheet')
    expect(page).not.toContain('<LazyReader')
    expect(body).not.toContain('<LazyReader')
  })
})

describe('shared book detail body', () => {
  it('takes explicit props instead of the route, and declares its host contract', () => {
    expect(body).toMatch(/pageKey: string/)
    expect(body).toMatch(/withMember\?: unknown/)
    expect(body).toMatch(/frame: 'sheet' \| 'page'/)
    expect(body).toMatch(/scrollRoot\?: HTMLElement \| null/)
    expect(body).toContain('replaceKey: [key: string]')
    expect(body).toContain('removed: []')
    expect(body).toContain('titleChange: [title: string | null]')
    expect(body).toContain('anchors: [anchors: BookDetailAnchors]')
    expect(body).not.toMatch(/\buseRoute\(|\buseRouter\(|route\.query/)
    expect(body).toContain(':with-member="withMember"')
    expect(squash(body)).toContain(squash('<TogetherBookRow v-if="book" :book="book" :entry="entry" :with-member="withMember" />'))
  })

  it('exposes the narrow commands and reactive availability for a sheet header', () => {
    expect(body).toMatch(/defineExpose\(\{[\s\S]*?\bhasBook: content\.hasBook[\s\S]*?\bloading: content\.loading[\s\S]*?\bcomicOpening: content\.comicOpening[\s\S]*?\bcollectionsAvailable: content\.collectionsAvailable[\s\S]*?\bopenOptions: content\.openOptions[\s\S]*?\bopenCollections: content\.openCollections/)
  })

  it('emits anchors and the title, with nulls on teardown', () => {
    expect(body).toMatch(/const anchors = computed<BookDetailAnchors>\(\(\) => \(\{[\s\S]*?hero: heroEl\.value[\s\S]*?cover: heroEl\.value\?\.querySelector<HTMLElement>\('\[data-testid="book\.cover"\]'\) \?\? null[\s\S]*?title: titleEl\.value/)
    expect(body).toContain("watch(anchors, (value) => emit('anchors', value), { immediate: true, flush: 'post' })")
    expect(body).toContain("watch(heroTitle, (title) => emit('titleChange', title), { immediate: true })")
    expect(body).toContain("emit('anchors', { hero: null, cover: null, title: null })")
    expect(body).toContain("emit('titleChange', null)")
  })

  it('keeps the single template in the page surface order and keeps the lazy reader chunks', () => {
    const order = [
      'data-testid="book.loadingStatus"',
      'data-testid="book.hero"',
      'data-testid="book.loading"',
      '<BookDetailActions',
      '<BookDetailAbout',
      '<BookActionPair',
      '<BookProgressLog',
      '<CollectionsBookRow',
      '<BookHistory',
      '<BookEditSessionSheet',
      '<BookOptionsSheet',
      '<BookEditionSheet',
      '<BookDetailReader',
      '<BookReaders',
      '<BookMoreFromAuthor',
      'data-testid="book.missing"',
    ]
    const at = (needle: string) => squash(body).indexOf(squash(needle))
    for (const needle of order) expect(at(needle), needle).toBeGreaterThan(-1)
    for (let i = 1; i < order.length; i++) expect(at(need(order[i])), order[i]).toBeGreaterThan(at(need(order[i - 1])))
    expect(body).toContain('<UiAmbient')
    expect(body).toContain('data-testid="book.backSummary"')
    expect(body).toContain('<UiFlipCover')
    expect(body).toContain('ref="heroEl"')
    expect(body).toContain('ref="heroWas"')
    expect(body).toContain('ref="pageWas"')
    expect(body).toContain('ref="titleEl"')
    expect(host).toContain("defineAsyncComponent(() => import('~/components/reader/Reader.vue')")
    expect(host).toContain("defineAsyncComponent(() => import('~/components/comics/comic-shared')")
    expect(body).not.toContain("defineAsyncComponent(() => import('~/components/comics/comic-shared')")
    expect(body).toContain("defineAsyncComponent(() => import('~/components/ebooks/CopySheet.vue')")
    expect(body).not.toMatch(/^import\s+.*comics\/comic-shared/m)
    expect(host).not.toMatch(/^import\s+.*comics\/comic-shared/m)
    expect(body).not.toMatch(/^import\s+.*ebooks\/CopySheet/m)
    expect(body).toContain('@removed="emit(\'removed\')"')
    expect(body).toContain('<BookEditionSheet @changed="editionChanged" />')
    // The extracted host is wired unconditionally (its approximate sheet needs a closed→open transition).
    expect(body).not.toMatch(/<BookDetailReader[^>]*\bv-if/)
    for (const binding of [
      ':entry="entry"',
      ':ebook="ebook"',
      ':reader-open="readerOpen"',
      ':hero="heroEl"',
      ':comic-opening="comicOpening"',
      ':comic-read-failed="comicReadFailed"',
      ':open-comic-state="openComicState"',
      ':approximate-offer="approximateOffer"',
      'v-model:approximate-open="approximateOpen"',
      '@closed="reader.close()"',
      '@settled="onComicSettled"',
      '@close-comic="closeComic"',
      '@approximate-jump="approximateJump"',
      '@approximate-start="approximateStart"',
    ]) {
      expect(body, binding).toContain(binding)
    }
  })
})

describe('shared book detail content setup', () => {
  it('takes key/preselection inputs rather than reading the route, and creates no second store', () => {
    expect(content).toContain('pageKey: () => string')
    expect(content).toContain('withMember: () => unknown')
    expect(content).toContain('frame: \'sheet\' | \'page\'')
    expect(content).toContain('replaceKey: (key: string) => void')
    expect(code(content)).not.toMatch(/\buseRoute\(|\buseRouter\(|route\.query|route\.params/)
    expect(content).not.toContain('defineStore(')
    expect(content).toContain('const routeKey = computed(() => String(inputs.pageKey()))')
    expect(content).toContain('const withMember = computed(() => inputs.withMember())')
  })

  it('keeps the edition flow: pre-flush moved capture, followed key, replace request to the host', () => {
    expect(content).toMatch(/watch\(\s*\(\) => edition\.moved,[\s\S]*?editionChange\.capture\(\)[\s\S]*?followed\.value = move\.to\.book\.id[\s\S]*?\{ flush: 'pre' \},/)
    expect(content).toContain('const followed = ref<string | null>(null)')
    expect(content).toContain('const key = computed(() => followed.value ?? routeKey.value)')
    expect(content).toContain('watch(routeKey, () => (followed.value = null))')
    expect(content).toContain('watch(routeKey, () => edition.stopViewing())')
    expect(content).toContain('onBeforeUnmount(() => edition.stopViewing())')
    expect(content).toContain('function editionChanged(changed: LibraryEntry) {\n    inputs.replaceKey(changed.book.id)\n  }')
    expect(content).not.toMatch(/router\.replace|followEdition\(/)
    expect(content).toContain('editionChange.capture()')
    expect(content).toContain('void nextTick(editionChange.play)')
    expect(content).toContain('const layersAbove = inputs.layersAbove ?? modalAbove')
    expect(content).toMatch(/useEditionChange\(\{[\s\S]*?root: coordinateRoot[\s\S]*?ambient: inputs\.ambientEl[\s\S]*?about: inputs\.aboutEl[\s\S]*?hero: inputs\.heroEl[\s\S]*?heroWas: inputs\.heroWas[\s\S]*?pageWas: inputs\.pageWas[\s\S]*?above: layersAbove[\s\S]*?\}\)/)
  })

  it('resets expansion and flip on a true key/Book change, and preserves the metadata key', () => {
    expect(about).toMatch(/const expanded = ref\(false\)\s*watch\(\(\) => props\.bookKey, \(\) => \(expanded\.value = false\)\)/)
    expect(content).not.toContain('const expanded = ref')
    expect(content).toMatch(/const coverFlipped = ref\(false\)\s*watch\(key, \(\) => \(coverFlipped\.value = false\)\)\s*watch\(book, \(now\) => \{\s*if \(!now\) coverFlipped\.value = false\s*\}\)/)
    expect(body).toContain(':key="viewed ? identityOf(viewed) : key"')
  })

  it('opens options and collections through the existing owners, with the existing offline rule', () => {
    expect(content).toMatch(/function openOptions\(\) \{\s*if \(book\.value\) optionsOpen\.value = true\s*\}/)
    expect(content).toMatch(/const collectionsAvailable = computed\(\(\) => Boolean\(book\.value && \(online\.value \|\| entry\.value\)\)\)/)
    expect(content).toMatch(/function openCollections\(\) \{\s*const shown = book\.value\s*if \(!shown \|\| !collectionsAvailable\.value\) return\s*collections\.openPicker\(shown, entry\.value, key\.value\)\s*\}/)
  })

  it('preserves the chunk recovery and reader lifecycle wiring', () => {
    expect(content).toContain('useChunkRecovery()')
    expect(content).toContain('void recover(')
    expect(content).toContain('await loadReader()')
    expect(content).toContain('onBeforeUnmount(() => {')
    expect(content).toContain('comicSession.release()')
  })
})

describe('together row preselection', () => {
  it('reads an explicit withMember prop instead of the background route query', () => {
    expect(row).toContain('withMember?: unknown')
    expect(row).toContain('friend.value = props.withMember')
    expect(row).not.toMatch(/useRoute\(|route\.query|WITH_PARAM/)
    expect(row).toContain(':friend="friend"')
    expect(squash(row)).toContain(squash('<LazyTogetherSetupSheet v-if="asked"'))
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
