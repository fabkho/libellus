import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * The Book detail sections (B2): the body's actions, About and progress pieces are
 * extracted with typed props/events and one data path, keeping the standalone
 * page's surface order, copy, IDs and behaviour. The edition change takes explicit
 * refs and a coordinate root, and waits only for layers above the host.
 */
const web = fileURLToPath(new URL('../', import.meta.url))
const read = (path: string) => readFileSync(`${web}${path}`, 'utf8')
const code = (source: string) => source.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
const page = read('app/pages/book/[key].vue')
const body = read('app/components/book/DetailBody.vue')
const actions = read('app/components/book/DetailActions.vue')
const about = read('app/components/book/DetailAbout.vue')
const content = read('app/composables/useBookDetailContent.ts')
const progress = read('app/components/book/Progress.vue')
const summary = read('app/components/book/ProgressSummary.vue')
const detail = read('app/components/book/ProgressDetail.vue')
const log = read('app/components/book/ProgressLog.vue')
const section = read('app/components/book/Section.vue')
const readingDays = read('app/composables/useReadingDays.ts')
const editionChange = read('app/composables/useEditionChange.ts')

describe('extracted Book detail sections', () => {
  it('DetailActions owns the action area with typed props/events, the same ids and owners', () => {
    expect(actions).toContain('book: Book | BookSnapshot | null')
    expect(actions).toContain('entry: LibraryEntry | null')
    expect(actions).toContain('loading: boolean')
    expect(actions).toContain('arriving: boolean')
    expect(actions).toContain('ebook?: LocalFile | null')
    expect(actions).toContain('readFailed: boolean')
    expect(actions).toContain('updateOffered: boolean')
    expect(actions).toContain('recovering: boolean')
    expect(actions).toContain('view: ReadingDays')
    expect(actions).toContain('read: [entry: LibraryEntry]')
    expect(actions).toContain('updateAndRetry: []')
    expect(actions).not.toMatch(/\buseRoute\(|\buseRouter\(|route\.query/)
    expect(actions).not.toContain('defineStore(')
    // The reading actions and the state line.
    for (const id of ['book.actions', 'book.state', 'book.rating', 'book.status', 'book.since', 'book.add', 'book.read', 'book.start', 'book.updateProgress', 'book.readFailed', 'book.readFailedUpdate', 'book.actionsLoading']) {
      expect(actions, id).toContain(`data-testid="${id}"`)
    }
    expect(actions).toContain(':data-testid="notFinished ? \'book.startAgain\' : \'book.readAgain\'"')
    expect(squash(actions)).toContain(squash('<BookProgress v-if="entry?.status === \'reading\'" :entry="entry" :view="view" />'))
    expect(squash(actions)).toContain(squash('<BookEbook v-if="entry" :entry="entry"'))
    expect(actions).toContain(':offline="addOffline"')
    expect(actions).toMatch(/library\.openAdd\(props\.book\)|library\.openAdd\(book\)/)
    expect(actions).toContain('reading.openStart(props.entry)')
    expect(actions).toContain('reading.openProgress(props.entry)')
    expect(actions).toContain("emit('read', props.entry)")
    expect(actions).toContain("@click=\"emit('updateAndRetry')\"")
    expect(actions).toContain('isNotFinished(props.entry)')
    expect(actions).toContain('const latest = computed(() => props.entry?.latestSession ?? null)')
    // No copy of the actions in the body or the page.
    for (const id of ['book.actions', 'book.add', 'book.state', 'book.actionsLoading', 'book.readFailedUpdate']) {
      expect(body, id).not.toContain(`data-testid="${id}"`)
      expect(page, id).not.toContain(`data-testid="${id}"`)
    }
  })

  it('DetailAbout owns About, its loading skeleton and the standalone Meta, resetting expansion on a true key change', () => {
    expect(about).toContain('book: Book | BookSnapshot | null')
    expect(about).toContain('entry: LibraryEntry | null')
    expect(about).toContain('description: string')
    expect(about).toContain('aboutLoading: boolean')
    expect(about).toContain('aboutArriving: boolean')
    expect(about).toContain('bookKey: string')
    expect(about).not.toMatch(/\buseRoute\(|\buseRouter\(|route\.query/)
    expect(squash(about)).toContain(squash('<section v-if="description" ref="aboutEl"'))
    expect(about).toContain('data-testid="book.about"')
    expect(about).toContain('data-testid="book.description"')
    expect(about).toContain('data-testid="book.more"')
    expect(about).toContain('data-testid="book.aboutLoading"')
    expect(squash(about)).toContain(squash('<BookMeta v-if="book" class="mt-md" :book="book" :entry="entry" />'))
    expect(squash(about)).toContain(squash('<BookMeta v-else-if="book" class="sheet-card sheet-about-card sheet-meta-card px-ml" :book="book" :entry="entry" />'))
    expect(about).toContain(':class="long && !expanded && \'clamped\'"')
    expect(about).toMatch(/const long = computed\(\(\) => props\.description\.length > 320 \|\| props\.description\.split\('\\n'\)\.length > 5\)/)
    expect(about).toMatch(/const expanded = ref\(false\)\s*watch\(\(\) => props\.bookKey, \(\) => \(expanded\.value = false\)\)/)
    expect(about).toContain('defineExpose({ about: aboutEl })')
    // The body renders it without a copy or the old state.
    expect(body).toContain('<BookDetailAbout')
    expect(body).toContain('ref="detailAbout"')
    for (const id of ['book.about', 'book.description', 'book.more', 'book.aboutLoading']) {
      expect(body, id).not.toContain(`data-testid="${id}"`)
    }
    expect(content).not.toContain('const expanded = ref')
    expect(content).not.toContain('const long = computed')
  })

  it('keeps the surface order and one body with the page host contract', () => {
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
    for (let i = 1; i < order.length; i++) expect(at(must(order[i])), order[i]).toBeGreaterThan(at(must(order[i - 1])))
    expect(page).toContain("definePageMeta({ layout: false, screen: 'book' })")
    expect(page).not.toContain('BookDetailBody')
    expect(page).not.toContain('frame="page"')
    expect(page).not.toContain('@replace-key="replaceKey"')
    expect(body).not.toContain('ref="ambient"')
    expect(body).toContain('ref="pageWas"')
    expect(body).toContain('ref="heroEl"')
    expect(body).toContain('ref="heroWas"')
    expect(body).toContain('ref="titleEl"')
  })

  it('renders the compact progress meter in the card and the figures/chart/detail in the reading log', () => {
    expect(progress).toContain('data-testid="book.progress"')
    const summaryAt = squash(progress).indexOf('<BookProgressSummary')
    expect(summaryAt).toBeGreaterThan(-1)
    expect(progress).not.toContain('<BookProgressDetail')
    expect(squash(progress)).toContain(squash(':entry="entry" :view="view"'))
    expect(progress).not.toContain('useReadingDays(')
    const logTemplate = squash(log)
    expect(logTemplate).toContain(squash('<BookProgressSummary'))
    expect(logTemplate).toContain(squash('<BookProgressDetail'))
    expect(logTemplate.indexOf('<BookProgressSummary')).toBeLessThan(logTemplate.indexOf('<BookProgressDetail'))
    expect(squash(actions)).toContain(squash('<BookProgress v-if="entry?.status === \'reading\'" :entry="entry" :view="view" />'))
  })

  it('keeps the progress summary meter, figures, editable total and accessibility exactly', () => {
    expect(summary).toContain('entry: LibraryEntry')
    expect(summary).toContain('view: ReadingDays')
    expect(summary).not.toContain('useReadingDays(')
    expect(summary).toContain(':fraction="progressFraction(progress, pageCount)"')
    expect(summary).toContain(':label="t(\'book.progress.label\')"')
    expect(summary).toContain(':value-text="words.value"')
    expect(summary).toContain('data-testid="book.progressBar"')
    expect(summary).toContain('data-testid="book.progressText"')
    expect(summary).toContain('data-testid="book.progressStats"')
    expect(summary).toContain('data-testid="book.progressFigures"')
    expect(summary).toContain('data-testid="book.progressValue"')
    expect(summary).toContain('data-testid="book.progressPercent"')
    expect(summary).toContain('data-testid="book.progressTotal"')
    expect(summary).toContain('data-testid="book.progressPace"')
    expect(summary).toContain('data-testid="book.progressToGo"')
    expect(summary).toContain(':aria-label="pages ? t(\'book.progress.totalEdit\', { count: n(pageCount ?? 0) }) : undefined"')
    expect(summary).toContain('@click="reading.openProgress(entry, { total: true })"')
    expect(summary).toContain('<UiProgress')
    expect(summary).toContain('progressStarted(progress.value)')
    expect(summary).toContain("t('book.progress.notStartedPercent')")
    expect(summary).toContain("t('book.progress.notStarted'")
    expect(summary).toContain("t('book.progress.notStartedNoCount')")
    expect(summary).toContain('data-testid="book.progressStats"')
    expect(summary).toContain(':show="shown !== \'none\'"')
    expect(summary).not.toContain('book.progressChart')
    expect(summary).not.toContain('amounts(21)')
  })

  it('keeps the progress chart and last-time detail, still 21 days and no second source', () => {
    expect(detail).toContain('entry: LibraryEntry')
    expect(detail).toContain('view: ReadingDays')
    expect(detail).not.toContain('useReadingDays(')
    expect(detail).not.toContain('dailyAmounts(')
    expect(detail).toContain('const { atEnd, shown, loading, loaded, amounts, lastTime, dayWords, amountWords } = props.view')
    expect(detail).toContain('const chart = computed(() => amounts(21))')
    expect(detail).toContain("t('book.progress.chartLabel', { count: 21, amount: amountWords(chart.value.reduce((sum, d) => sum + d.amount, 0)) })")
    expect(detail).toContain(':show="shown === \'days\' || awaitingDays"')
    expect(detail).toContain('class="chart-space skeleton wave"')
    expect(squash(detail)).toContain(squash('<ProgressSpark v-else :class="{ arrive: arriving }" :amounts="chart" size="lg" :label="chartLabel" data-testid="book.progressChart" />'))
    expect(detail).toContain('data-testid="book.lastTime"')
    expect(detail).toContain("t('book.progress.atEndLine')")
    expect(detail).toContain(':show="atEnd || !!lastTime || awaitingLastTime"')
    expect(detail).toContain('awaitingLastTime')
    expect(detail).toContain('props.entry.latestSession?.startedOn !== isoDay()')
    expect(detail).not.toContain('book.progressStats')
  })

  it('reads one useReadingDays view per active read and passes it to summary, chart and log', () => {
    expect(readingDays).toContain('export function useReadingDays(entry: () => LibraryEntry | null)')
    expect(readingDays).toContain('export type ReadingDays = ReturnType<typeof useReadingDays>')
    expect((content.match(/useReadingDays\(/g) ?? []).length).toBe(1)
    expect(content).toContain('const readingDays = useReadingDays(() => (entry.value?.status === \'reading\' ? entry.value : null))')
    expect(content).toContain('readingDays,')
    expect(body).toContain(':view="readingDays"')
    expect(body.split(':view="readingDays"').length - 1).toBe(2)
    expect(actions).toContain(':view="view"')
    expect(progress).not.toContain('useReadingDays(')
    expect(summary).not.toContain('useReadingDays(')
    expect(detail).not.toContain('useReadingDays(')
    expect(log).not.toContain('useReadingDays(')
    expect(log).toContain('view: ReadingDays')
    expect(log).toContain('const { days, log, unit, shown, dayWords } = props.view')
    for (const piece of [summary, detail]) {
      expect(piece).not.toContain('dailyAmounts')
      expect(piece).not.toContain('readingLogOf')
      expect(piece).not.toContain('paceOf')
      expect(piece).not.toContain('daysLeftOf')
      expect(piece).not.toContain('lastTimeOf')
    }
  })

  it('keeps the reading log behaviour and its focus handling with the shared view', () => {
    expect(log).toContain('entry: LibraryEntry')
    expect(log).toContain('view: ReadingDays')
    expect(log).toContain('data-testid="book.readingLog"')
    expect(log).toContain('data-testid="book.logAdd"')
    expect(log).toContain('data-testid="book.logDay"')
    expect(log).toContain('data-testid="book.logAmount"')
    expect(log).toContain('data-testid="book.logEnd"')
    expect(log).toContain('data-testid="book.logAll"')
    expect(log).toContain('reading.openProgress(props.entry, day < isoDay() ? { day } : {})')
    expect(log).toContain('rowEls.value?.[first]?.$el.focus({ preventScroll: true })')
    expect(log).toContain('add.value ?? rowEls.value?.[0]?.$el')
    // A row removed under a closing sheet waits until its modal layers released before focusing Add day.
    expect(log).toContain('const modalDepth = useModalDepth()')
    expect(log).toContain('modalDepth.value > fromDepth')
    expect(log).not.toContain('useModalShown')
    expect(log).toContain('logView')
    expect(log).toContain('v-for="row in logView.rows"')
  })

  it('keeps the lazy section observer on the page viewport and the sheet body root', () => {
    expect(section).toContain("const MARGIN = '600px 0px'")
    expect(section).toContain("root: root.value.closest<HTMLElement>('[data-sheet-body]'), rootMargin: MARGIN")
    expect(section).toContain('new IntersectionObserver')
    expect(code(section)).not.toMatch(/\{\s*rootMargin: MARGIN\s*\}/)
  })
})

describe('edition change with explicit refs and coordinate root', () => {
  it('takes explicit root, ambient, about, hero and above-layer refs', () => {
    expect(editionChange).toContain('root: Readonly<Ref<HTMLElement | null>>')
    expect(editionChange).toContain('ambient: Readonly<Ref<HTMLElement | null>>')
    expect(editionChange).toContain('about: Readonly<Ref<HTMLElement | null>>')
    expect(editionChange).toContain('hero: Readonly<Ref<HTMLElement | null>>')
    expect(editionChange).toContain('heroWas: Readonly<Ref<HTMLElement | null>>')
    expect(editionChange).toContain('pageWas: Readonly<Ref<HTMLElement | null>>')
    expect(editionChange).toContain('above: Readonly<Ref<boolean>>')
    expect(editionChange).not.toContain('page: Readonly<Ref')
    expect(editionChange).not.toContain('const AMBIENT')
    expect(editionChange).not.toContain('const ABOUT')
    expect(editionChange).not.toContain(':scope > .ambient')
    expect(editionChange).not.toContain(':scope > [data-testid="book.about"]')
    expect(code(editionChange)).not.toContain('useModalShown')
    expect(code(editionChange)).not.toMatch(/\bpage\b/)
  })

  it('measures inside the coordinate root and waits only for layers above the host, with bounded decode', () => {
    expect(editionChange).toContain('function positionIn(root: HTMLElement, element: HTMLElement)')
    expect(editionChange).toContain('root.getBoundingClientRect()')
    expect(editionChange).toContain('root.scrollLeft')
    expect(editionChange).toContain('root.scrollTop')
    expect(editionChange).toContain('const root = parts.root.value')
    expect(editionChange).toContain('const ambient = parts.ambient.value')
    expect(editionChange).toContain('const aboutNow = parts.about.value')
    expect(editionChange).toContain('const about = parts.about.value')
    expect(editionChange).toContain('const until = performance.now() + 2 * durationToken(\'sheet\')')
    expect(editionChange).toContain('const ready = !cover || coverIn(cover)')
    expect(editionChange).toContain('if (!parts.above.value && (ready || performance.now() > until)) go()')
    expect(editionChange).toContain('positionIn(root, hero).top + hero.offsetHeight')
    expect(editionChange).toContain('onBeforeRouteLeave(() => finish())')
    expect(editionChange).toContain('onBeforeUnmount(() => finish())')
  })

  it('strips live ids and id references from the dead copies', () => {
    expect(editionChange).toContain("const IDREF_ATTRIBUTES = ['aria-activedescendant'")
    expect(editionChange).toContain("node.removeAttribute('id')")
    expect(editionChange).toContain('for (const attribute of IDREF_ATTRIBUTES) node.removeAttribute(attribute)')
    expect(editionChange).toContain("node.removeAttribute('data-testid')")
    expect(editionChange).toContain("node.removeAttribute('data-cover')")
    expect(editionChange).toContain("node.removeAttribute('data-book-cover-key')")
    expect(editionChange).toContain("node.removeAttribute('data-book-flight-id')")
    expect(editionChange).toContain("if (node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1')")
    expect(editionChange).toContain("node.loading = 'eager'")
    expect(editionChange).toContain("node.decoding = 'sync'")
  })

  it('passes the body template refs and above-layer predicate explicitly from the content setup', () => {
    expect(content).toContain('ambientEl: Readonly<Ref<HTMLElement | null>>')
    expect(content).toContain('aboutEl: Readonly<Ref<HTMLElement | null>>')
    expect(content).toContain('layersAbove?: Readonly<Ref<boolean>>')
    expect(content).toContain('const modalAbove = useModalShown()')
    expect(content).toContain('const layersAbove = inputs.layersAbove ?? modalAbove')
    expect(content).toMatch(/useEditionChange\(\{[\s\S]*?root: coordinateRoot,[\s\S]*?ambient: inputs\.ambientEl,[\s\S]*?about: inputs\.aboutEl,[\s\S]*?hero: inputs\.heroEl,[\s\S]*?heroWas: inputs\.heroWas,[\s\S]*?pageWas: inputs\.pageWas,[\s\S]*?above: layersAbove,[\s\S]*?\}\)/)
    expect(body).toContain('const ambientEl = computed<HTMLElement | null>(() => null)')
    expect(body).toContain('const detailAbout = useTemplateRef<{ about: HTMLElement | null }>(\'detailAbout\')')
    expect(body).toContain('ambientEl,')
    expect(body).toContain('aboutEl,')
    expect(about).toContain('defineExpose({ about: aboutEl })')
  })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
