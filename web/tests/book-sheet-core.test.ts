// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'
import { restoreBookFocus, type BookOpen } from '../app/utils/bookSheet'
import { searchOwnsEscape } from '../app/utils/searchEscape'

/**
 * N2 core (book detail sheet): the Book entry points moved to the N1 host — Home UpNext, reading Card (both links, not preview), collection EntryList, search ResultRow (not linking/pick), SearchOverlay (kept mounted, query and results place, Escape top-owner), BarcodeScanner (close + camera before Book, pick/no-hit kept), ManualSheet (form consumed once, then Book).
 * Owner gate/fallback (non-owner, off, wide, direct page, unsupported route) and offline Library activation are proved against the real controller; source contracts pin each entry point's ownership and the Search/core loop.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const BOOK_A = '11111111-1111-4111-8111-111111111111'
const BOOK_B = '22222222-2222-4222-8222-222222222222'
const OWNER = '44444444-4444-4444-8444-444444444444'

function resolveTarget(to: unknown) {
  const url = new URL(typeof to === 'string' ? to : ((to as { path?: string })?.path ?? '/'), 'http://app.test')
  const query: Record<string, unknown> = {}
  for (const [key, value] of url.searchParams) query[key] = value
  return { path: url.pathname, query, fullPath: `${url.pathname}${url.search}` }
}

function setup(overrides: Partial<BookDetailControllerOptions> & { initialPath?: string } = {}) {
  const memberId = overrides.memberId ?? ref<string | null>(OWNER)
  const navigations: string[] = []
  let current = overrides.initialPath ?? '/library'
  let currentFull = current
  const restored: BookOpen[] = []
  let sequence = 0
  const load = vi.fn(async () => ({}) as unknown as Component)
  const controller = createBookDetailController({
    resolve: resolveTarget as BookDetailControllerOptions['resolve'],
    currentPath: () => current,
    currentFullPath: () => currentFull,
    navigate: (to) => {
      const resolved = resolveTarget(to)
      navigations.push(resolved.fullPath)
      current = resolved.path
      currentFull = resolved.fullPath
    },
    memberId,
    ownerId: () => OWNER,
    rollout: () => 'owner',
    wide: () => false,
    load,
    id: () => `req-${++sequence}`,
    restoreFocus: (request) => restored.push(request),
    ...overrides,
  })
  return {
    controller,
    memberId,
    navigations,
    restored,
    load,
    setCurrent(path: string) {
      current = path
      currentFull = path
    },
  }
}

describe('Search Escape top-layer ownership', () => {
  it('Search closes on Escape only as top owner; scanner or any modal layer above owns it', () => {
    expect(searchOwnsEscape({ key: 'Escape' }, { scannerOpen: false, modalDepth: 0 })).toBe(true)
    expect(searchOwnsEscape({ key: 'Enter' }, { scannerOpen: false, modalDepth: 0 })).toBe(false)
    // Scanner over Search.
    expect(searchOwnsEscape({ key: 'Escape' }, { scannerOpen: true, modalDepth: 0 })).toBe(false)
    // Book sheet over Search, and a child UiSheet/reader over Book.
    expect(searchOwnsEscape({ key: 'Escape' }, { scannerOpen: false, modalDepth: 1 })).toBe(false)
    expect(searchOwnsEscape({ key: 'Escape' }, { scannerOpen: false, modalDepth: 2 })).toBe(false)
  })
})

describe('Book entry activation through the N1 controller', () => {
  it('owner activation opens the request without navigating (Search stays mounted, results place kept) and restores the tapped row', async () => {
    const { controller, navigations, restored } = setup()
    const link = document.createElement('a')
    link.href = `/book/${BOOK_A}`
    link.dataset.testid = 'search.result'
    document.body.append(link)
    link.focus()
    expect(controller.canOpen(`/book/${BOOK_A}`)).toBe(true)
    expect(controller.take(`/book/${BOOK_A}`, { trigger: link })).toBe(true)
    await vi.waitFor(() => expect(controller.open.value).toBe(true))
    expect(controller.request.value).toMatchObject({
      key: BOOK_A,
      href: `/book/${BOOK_A}`,
      origin: 'standard',
      trigger: link,
    })
    expect(navigations).toEqual([])
    expect(document.activeElement).toBe(link)
    controller.requestClose('back')
    expect(controller.open.value).toBe(false)
    controller.afterLeave()
    expect(controller.request.value).toBeNull()
    expect(restored).toHaveLength(1)
    expect(need(restored[0]).trigger).toBe(link)
    link.remove()
  })

  it('controller openBook from Manual/scanner opens an owner request, passing the stable Search/camera trigger', async () => {
    const { controller, navigations } = setup()
    const trigger = document.createElement('button')
    document.body.append(trigger)
    expect(await controller.openBook(`/book/${BOOK_B}`, { origin: 'standard', trigger })).toBe('opened')
    expect(controller.request.value).toMatchObject({ key: BOOK_B, href: `/book/${BOOK_B}`, trigger })
    expect(navigations).toEqual([])
    controller.requestClose('done')
    controller.afterLeave()
    trigger.remove()
  })

  it('non-owner, rollout off, wide viewport, direct standalone page and unsupported query keep legacy page navigation', async () => {
    const scenarios: { name: string; to: string; overrides?: Partial<BookDetailControllerOptions>; initialPath?: string }[] = [
      { name: 'non-owner', to: `/book/${BOOK_A}`, overrides: { memberId: ref('someone-else') } },
      { name: 'rollout off', to: `/book/${BOOK_A}`, overrides: { rollout: () => 'off' } },
      { name: 'wide viewport', to: `/book/${BOOK_A}`, overrides: { wide: () => true } },
      { name: 'direct Book page', to: `/book/${BOOK_B}`, initialPath: `/book/${BOOK_A}` },
      { name: 'unsupported query', to: `/book/${BOOK_A}?foo=1` },
    ]
    for (const scenario of scenarios) {
      const { controller, navigations, load } = setup({ ...scenario.overrides, initialPath: scenario.initialPath })
      expect(controller.canOpen(scenario.to), scenario.name).toBe(false)
      expect(controller.take(scenario.to), scenario.name).toBe(false)
      expect(controller.preload(scenario.to), scenario.name).toBe(false)
      expect(load, scenario.name).not.toHaveBeenCalled()
      expect(await controller.openBook(scenario.to), scenario.name).toBe('navigated')
      expect(navigations, scenario.name).toEqual([scenario.to])
      expect(controller.open.value, scenario.name).toBe(false)
      expect(controller.request.value, scenario.name).toBeNull()
    }
  })

  it('a failed lazy chunk falls back to the Book page once and never leaves a request open', async () => {
    const load = vi.fn(async () => {
      throw new Error('chunk failed')
    })
    const { controller, navigations } = setup({ load })
    expect(await controller.openBook(`/book/${BOOK_A}`)).toBe('navigated')
    expect(navigations).toEqual([`/book/${BOOK_A}`])
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('owner Library Book opens offline: the host/entry path never gates on online state', async () => {
    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    try {
      const { controller, navigations } = setup()
      expect(await controller.openBook(`/book/${BOOK_A}`)).toBe('opened')
      expect(controller.request.value?.key).toBe(BOOK_A)
      expect(navigations).toEqual([])
      controller.requestClose('back')
      controller.afterLeave()
    } finally {
      if (original) Object.defineProperty(navigator, 'onLine', original)
      else delete (navigator as unknown as { onLine?: boolean }).onLine
    }
  })

  it('BookLink fallback restores focus to the tapped result and only falls back to the page heading when gone', () => {
    document.body.innerHTML = ''
    const main = document.createElement('main')
    const heading = document.createElement('h1')
    main.append(heading)
    document.body.append(main)
    const row = document.createElement('button')
    main.append(row)
    restoreBookFocus(row)
    expect(document.activeElement).toBe(row)
    row.remove()
    restoreBookFocus(row)
    expect(document.activeElement).toBe(heading)
    expect(heading.getAttribute('tabindex')).toBe('-1')
    document.body.innerHTML = ''
  })
})

describe('N2 core entry points source contracts', () => {
  const upNext = read('components/home/UpNext.vue')
  const card = read('components/reading/Card.vue')
  const entryList = read('components/collections/EntryList.vue')
  const resultRow = read('components/search/ResultRow.vue')
  const searchOverlay = read('components/shell/SearchOverlay.vue')
  const scanner = read('components/shell/BarcodeScanner.vue')
  const manual = read('components/book/ManualSheet.vue')
  const bookLink = read('components/book/Link.vue')
  const entryRow = read('components/library/EntryRow.vue')
  const host = read('composables/useBookDetail.ts')
  const sheetUtils = read('utils/bookSheet.ts')
  const tabs = read('layouts/tabs.vue')
  const detailActions = read('components/book/DetailActions.vue')

  it('Home UpNext routes covers via BookLink with standard origin, prefetch and no page flight', () => {
    expect(upNext).toContain('<BookLink')
    expect(upNext).toContain(':to="`/book/${entry.book.id}`"')
    expect(upNext).toContain('origin="standard"')
    expect(upNext).toContain('data-testid="home.upNextEntry"')
    expect(upNext).toContain('@press="books.prefetch(entry.book.id)"')
    expect(upNext).not.toContain('<UiPressLink')
    expect(upNext).not.toContain('flightOf(')
  })

  it('reading Card routes both cover and title links via BookLink, keeping preview inert and the prefetch press', () => {
    expect(card).toContain("import { BookLink } from '#components'")
    expect(card).not.toContain('UiPressLink')
    expect(card).not.toContain('flightOf(')
    expect(card.match(/:is="preview \? 'div' : BookLink"/g)).toHaveLength(2)
    expect(card).toContain('to: bookPath.value')
    expect(card).toContain('onPress: () => books.prefetch(props.entry.book.id)')
    expect(card).toContain('v-bind="bookLink"')
    expect(card).toContain(':data-testid="`${scope}.entry`"')
    expect(card).toContain(':data-testid="`${scope}.readingCardCover`"')
  })

  it('collection EntryList routes the row link via BookLink and keeps the grip/keyboard drag path', () => {
    expect(entryList).toContain('<BookLink')
    expect(entryList).toContain('origin="standard"')
    expect(entryList).toContain('data-testid="collection.entryLink"')
    expect(entryList).toContain('@press="books.prefetch(entry.book.id)"')
    expect(entryList).not.toContain('<UiPressLink')
    expect(entryList).not.toContain('flightOf(')
    expect(entryList).toContain('data-grip')
    expect(entryList).toContain('data-testid="collection.grip"')
    expect(entryList).toContain('onKeydown($event, index)')
  })

  it('search ResultRow routes the row via BookLink, while linking/pick stays a button that emits pick', () => {
    expect(resultRow).toContain("resolveComponent('BookLink')")
    expect(resultRow).not.toContain("resolveComponent('UiPressLink')")
    expect(resultRow).not.toContain('flightOf(')
    expect(resultRow).toContain(':is="linking ? \'button\' : BookLink"')
    expect(resultRow).toContain("linking ? { type: 'button', 'aria-label': pickLabel } : { to: `/book/${hit.key}`, origin: 'standard' }")
    expect(resultRow).toContain('@press="book.prefetch(hit.key)"')
    expect(resultRow).toContain('@click="linking && $emit(\'pick\')"')
    expect(resultRow).toContain('data-testid="search.result"')
    expect(resultRow).toContain('data-testid="search.add"')
    expect(resultRow).toContain('data-testid="search.resultStatus"')
    // Author links on the Library row stay the BookLink's data-press-to part (not converted).
    expect(entryRow).toContain('<BookLink')
    expect(entryRow).toContain(':data-press-to="authorKey ?')
    expect(entryRow).toContain('origin="standard"')
    expect(squash(bookLink)).toContain(squash('<UiPressLink v-bind="$attrs"'))
  })

  it('SearchOverlay stays mounted with query/results place and gives Escape to the top owner', () => {
    expect(searchOverlay).toContain('const modalDepth = useModalDepth()')
    expect(searchOverlay).toContain('import { searchOwnsEscape }')
    expect(searchOverlay).toContain('if (!searchOwnsEscape(event, { scannerOpen: scanning.value, modalDepth: modalDepth.value })) return')
    expect(searchOverlay).toContain('useBackDismiss(() => search.isOpen && !props.deferBack, close, { keepOnRouteChange: true })')
    expect(searchOverlay).toContain('if (search.isOpen && navigationStartedAt >= openedAt) search.close()')
    expect(searchOverlay).toContain('watch(modalDepth, (depth) => {')
    const blurWatch = searchOverlay.slice(searchOverlay.indexOf('watch(modalDepth'), searchOverlay.indexOf('useBackDismiss(() => search.isOpen'))
    expect(blurWatch).toContain('if (depth > 0) input.value?.blur()')
    expect(blurWatch).not.toContain('search.close()')
    expect(blurWatch).not.toContain("search.query = ''")
    // The palette/result place remains the same mounted DOM, not a remount on Book.
    expect(searchOverlay).toContain('data-testid="search.overlay"')
    expect(searchOverlay).toContain('const rendered = ref(false)')
    expect(tabs).toContain('const searchMounted = useMountedOnce(() => search.isOpen)')
    expect(squash(tabs)).toContain(squash('<LazyShellSearchSurface v-if="searchMounted || bookSheetRequest"'))
    expect(tabs).toContain(':defer-back="deferSearchBack"')
    expect(searchOverlay).toContain('ref="scanButton"')
    expect(searchOverlay).toContain(':trigger="scanButton"')
  })

  it('BarcodeScanner closes and stops the camera before opening Book over Search, keeping pick and no-hit modes', () => {
    expect(scanner).toContain("import { useBookDetail } from '~/composables/useBookDetail'")
    expect(scanner).toContain('const detail = useBookDetail()')
    expect(scanner).toContain('trigger?: HTMLElement | null')
    const found = scanner.slice(scanner.indexOf('async function found'), scanner.indexOf('const scanner = useBarcodeScanner'))
    const pick = found.slice(found.indexOf('if (props.pick)'), found.indexOf('looking.value = isbn13'))
    expect(pick.indexOf('close()')).toBeGreaterThan(-1)
    expect(pick.indexOf('scanner.stop()')).toBeGreaterThan(pick.indexOf('close()'))
    expect(pick.indexOf('props.pick(isbn13)')).toBeGreaterThan(pick.indexOf('scanner.stop()'))
    expect(pick).not.toContain('navigateTo')
    expect(pick).not.toContain('openBook')
    const success = found.slice(found.indexOf('// Close the scanner'))
    expect(success.indexOf('close()')).toBeGreaterThan(-1)
    expect(success.indexOf('scanner.stop()')).toBeGreaterThan(success.indexOf('close()'))
    expect(success.indexOf('await nextTick()')).toBeGreaterThan(success.indexOf('scanner.stop()'))
    expect(success.indexOf('detail.openBook(to')).toBeGreaterThan(success.indexOf('await nextTick()'))
    expect(success).toContain("else await navigateTo(to)")
    expect(success).toContain('else search.query = isbn13')
    // Escape is the scanner's alone while it is open, including over Search (capture, stopImmediate).
    expect(scanner).toContain('event.stopImmediatePropagation()')
    expect(scanner).not.toContain('if (props.pick) event.stopImmediatePropagation()')
    expect(scanner).toContain("window.addEventListener('keydown', onKeydown, true)")
    expect(scanner).toContain("window.removeEventListener('keydown', onKeydown, true)")
    expect(scanner).toContain('scanner.stop()')
  })

  it('ManualSheet consumes the add form once, then opens Book through the host with legacy router fallback', () => {
    expect(manual).toContain("import { useBookDetail } from '~/composables/useBookDetail'")
    expect(manual).toContain('const detail = useBookDetail()')
    const submit = manual.slice(manual.indexOf('async function submit()'), manual.indexOf('</script>'))
    expect(submit.match(/manual\.submit\(\)/g)).toHaveLength(1)
    expect(submit).toContain('await openManualBook(() => manual.submit(), {')
    expect(submit).toContain('open: detail ? (to) => detail.openBook(to) : undefined')
    expect(submit).toContain('navigate: (to) => router.push(to)')
    expect(submit).not.toContain('router.push(`/book/')
    expect(manual).toContain('testid="manual"')
    expect(manual).toContain('data-testid="manual.submit"')
  })

  it('owner gate and fallback host never read online state; offline Library keeps opening the Book', () => {
    for (const [name, source] of [['host', host], ['bookSheet', sheetUtils], ['BookLink', bookLink]] as const) {
      expect(source, name).not.toMatch(/isOnline|useOnline|navigator\.onLine/)
    }
    expect(upNext).toContain('<BookLink')
    expect(card).toContain(":is=\"preview ? 'div' : BookLink\"")
    expect(entryList).toContain('<BookLink')
    expect(resultRow).toContain(':is="linking ? \'button\' : BookLink"')
    expect(entryRow).toContain('<BookLink')
  })

  it('V1 overlap: DetailBody wraps the preview value in a ref so the cover slot binding is valid, and tags the flip control', () => {
    const body = read('components/book/DetailBody.vue')
    expect(body).toContain('const preview = computed(() => content.preview)')
    expect(body).toContain('preview: preview.value')
    expect(body).toContain('data-testid="book.coverFlip"')
  })

  it('core loop keeps the global Add/Start/Progress/Finish owners and the Book actions intact', () => {
    expect(detailActions).toContain('data-testid="book.add"')
    expect(detailActions).toContain('data-testid="book.start"')
    expect(detailActions).toContain('data-testid="book.updateProgress"')
    expect(detailActions).toContain('library.openAdd(props.book)')
    expect(detailActions).toContain('reading.openStart(props.entry)')
    expect(detailActions).toContain('reading.openProgress(props.entry)')
    expect(read('components/book/AddSheet.vue')).toContain('testid="add"')
    expect(read('components/book/AddSheet.vue')).toContain('data-testid="add.submit"')
    expect(read('components/book/StartSheet.vue')).toContain('testid="start"')
    expect(read('components/book/StartSheet.vue')).toContain('data-testid="start.submit"')
    expect(read('components/book/ProgressSheet.vue')).toContain('testid="progress"')
    expect(read('components/book/ProgressSheet.vue')).toContain('data-testid="progress.finish"')
    const finish = read('components/book/FinishSheet.vue')
    expect(finish).toContain('testid="finish"')
    expect(finish).toContain('<UiSlideCommit')
    expect(finish).toContain('testid="finish.submit"')
    expect(finish).toContain(':on-confirm="confirmFinish"')
    const slide = squash(finish)
    for (const binding of [
      '<UiSlideCommit block :height="52" :radius="26" :hold-ms="doneHoldMs"',
      ':label="t(\'finish.slide\')"',
      ':done-label="t(\'finish.done\')"',
      ':error-label="t(\'finish.failed\')"',
      ':working-label="t(\'finish.busy\')"',
      ':on-confirm="confirmFinish" testid="finish.submit"',
    ]) {
      expect(slide).toContain(squash(binding))
    }
    expect(finish).not.toContain('UiSparkBurst')
    expect(finish).not.toContain('UiButton')
    for (const owner of ['LazyBookAddSheet', 'LazyBookManualSheet', 'LazyBookStartSheet', 'LazyBookFinishSheet', 'LazyBookProgressSheet']) {
      expect(tabs, owner).toContain(`<${owner}`)
    }
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
