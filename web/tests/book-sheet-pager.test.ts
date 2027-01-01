// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const need = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }
import { effectScope, nextTick, ref } from 'vue'
import {
  PAGER_COMMIT_MIN,
  PAGER_SLOP,
  mergePagerKeys,
  pagerAxis,
  pagerIndex,
  pagerNeighbour,
  pagerPrefetchKeys,
  pagerSettle,
  rubberBandOffset,
  sanitizePagerKeys,
} from '../app/utils/bookSheetPager'
import { findBookPagerCover, findBookPagerTrigger } from '../app/utils/bookSheetPager'
import { captureBookSheetTrigger, takeBookSheetTrigger } from '../app/utils/bookSheetTrigger'
import { createBookPagerSource, liveBookPagerKeys } from '../app/composables/useBookPagerSource'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'
import { useBookSheetPager } from '../app/composables/useBookSheetPager'
import type { Component } from 'vue'
import type { BookOpen, BookOpenContext } from '../app/utils/bookSheet'
import { clearBookNotesReturn, peekBookNotesReturn, rememberBookNotesReturn } from '../app/utils/bookNotesReturn'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const FRIEND = '44444444-4444-4444-8444-444444444444'

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) } as DOMRect
}

function stubRect(element: Element, box: DOMRect): void {
  element.getBoundingClientRect = () => box
}

describe('Book sheet pager pure rules', () => {
  it('sanitises and merges list keys in order, appending only new keys', () => {
    expect(sanitizePagerKeys(['b', ' a ', '', null, 'b', 3, 'c'])).toEqual(['b', 'a', 'c'])
    expect(mergePagerKeys(['a', 'b'], ['b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd'])
    expect(mergePagerKeys(['a', 'b'], [])).toEqual(['a', 'b'])
    expect(mergePagerKeys(null, ['x'])).toEqual(['x'])
  })

  it('finds neighbours without wrap-around', () => {
    expect(pagerIndex(['a', 'b', 'c'], 'b')).toBe(1)
    expect(pagerIndex(['a', 'b'], 'z')).toBe(-1)
    expect(pagerNeighbour(['a', 'b', 'c'], 1, 'next')).toBe('c')
    expect(pagerNeighbour(['a', 'b', 'c'], 1, 'prev')).toBe('a')
    expect(pagerNeighbour(['a', 'b'], 0, 'prev')).toBeNull()
    expect(pagerNeighbour(['a', 'b'], 1, 'next')).toBeNull()
  })

  it('warms the target and the peek edge behind it when a swipe starts', () => {
    expect(pagerPrefetchKeys(['a', 'b', 'c', 'd'], 0, 'next')).toEqual(['b', 'c'])
    expect(pagerPrefetchKeys(['a', 'b', 'c', 'd'], 2, 'next')).toEqual(['d'])
    expect(pagerPrefetchKeys(['a', 'b', 'c', 'd'], 3, 'next')).toEqual([])
    expect(pagerPrefetchKeys(['a', 'b', 'c', 'd'], 0, 'prev')).toEqual([])
    expect(pagerPrefetchKeys(['a', 'b', 'c', 'd'], 2, 'prev')).toEqual(['b', 'a'])
    expect(pagerPrefetchKeys(['a'], 0, 'next')).toEqual([])
    expect(pagerPrefetchKeys([], 0, 'next')).toEqual([])
  })

  it('locks the axis with horizontal dominance and damps travel at the ends', () => {
    expect(pagerAxis(3, 0)).toBeNull()
    expect(pagerAxis(PAGER_SLOP, 0)).toBe('horizontal')
    expect(pagerAxis(60, 40)).toBe('horizontal')
    expect(pagerAxis(60, 41)).toBe('vertical')
    expect(pagerAxis(10, 10)).toBe('vertical')
    const damped = rubberBandOffset(200, 350)
    expect(damped).toBeGreaterThan(0)
    expect(damped).toBeLessThan(200)
    expect(rubberBandOffset(-200, 350)).toBeLessThan(0)
    expect(rubberBandOffset(0, 350)).toBe(0)
  })

  it('commits on distance or a directional flick and snaps back otherwise', () => {
    expect(pagerSettle(-PAGER_COMMIT_MIN, 0, 180)).toBe('next')
    expect(pagerSettle(PAGER_COMMIT_MIN, 0, 180)).toBe('prev')
    expect(pagerSettle(-100, 0, 350)).toBe('next')
    expect(pagerSettle(-30, -0.5, 350)).toBe('next')
    expect(pagerSettle(30, 0.5, 350)).toBe('prev')
    expect(pagerSettle(-30, 0.5, 350)).toBeNull()
    expect(pagerSettle(30, -0.5, 350)).toBeNull()
    expect(pagerSettle(-10, 0, 350)).toBeNull()
    expect(pagerSettle(0, -2, 350)).toBeNull()
  })
})

describe('Book sheet pager list context and DOM lookups', () => {
  it('keeps a live source registered for appended keys until its scope is disposed', () => {
    const keys = ref(['a', 'b'])
    const scope = effectScope()
    const source = scope.run(() => createBookPagerSource(() => keys.value))
    expect(source).not.toBeNull()
    const sourceId = need(source).id
    expect(liveBookPagerKeys(sourceId)).toEqual(['a', 'b'])
    keys.value = ['a', 'b', 'c']
    expect(liveBookPagerKeys(sourceId)).toEqual(['a', 'b', 'c'])
    scope.stop()
    expect(liveBookPagerKeys(sourceId)).toEqual([])
  })

  it('captures the tap cover and pager snapshot in a WeakMap keyed by the trigger', () => {
    document.body.innerHTML = ''
    const link = document.createElement('a')
    link.setAttribute('href', `/book/${A}`)
    stubRect(link, rect(10, 100, 250, 80))
    const cover = document.createElement('div')
    cover.setAttribute('data-cover', '')
    stubRect(cover, rect(20, 110, 60, 90))
    link.append(cover)
    document.body.append(link)
    const pager = { id: 'list-1', keys: () => [A, B] }
    captureBookSheetTrigger(link, pager)
    const captured = takeBookSheetTrigger(link)
    expect(captured?.pager).toEqual({ listId: 'list-1', keys: [A, B] })
    expect(captured?.cover?.rect).toMatchObject({ left: 20, top: 110, width: 60, height: 90 })
    expect(captured?.cover?.copy.getAttribute('data-cover')).toBe('')
  })

  it('finds the visible origin row and cover, excluding the sheet layer and preferring a covered link', () => {
    document.body.innerHTML = ''
    const sheet = document.createElement('section')
    sheet.className = 'sheet'
    sheet.setAttribute('data-testid', 'book.sheet')
    const sheetLink = document.createElement('a')
    sheetLink.setAttribute('href', `/book/${A}`)
    stubRect(sheetLink, rect(0, 0, 390, 700))
    sheet.append(sheetLink)
    const bare = document.createElement('a')
    bare.setAttribute('href', `/book/${A}`)
    stubRect(bare, rect(10, 10, 390, 40))
    const covered = document.createElement('a')
    covered.setAttribute('href', `/book/${A}`)
    stubRect(covered, rect(10, 100, 300, 90))
    const cover = document.createElement('div')
    cover.setAttribute('data-cover', '')
    stubRect(cover, rect(20, 110, 60, 90))
    covered.append(cover)
    const off = document.createElement('a')
    off.setAttribute('href', `/book/${B}`)
    stubRect(off, rect(10, 900, 200, 80))
    document.body.append(sheet, bare, covered, off)
    expect(findBookPagerTrigger(A)).toBe(covered)
    expect(findBookPagerCover(A)?.cover).toBe(cover)
    expect(findBookPagerTrigger(B)).toBeNull()
  })
})

describe('Book sheet controller paginate', () => {
  function setup(overrides: Partial<BookDetailControllerOptions> = {}) {
    const memberId = ref<string | null>(FRIEND)
    const restored: BookOpen[] = []
    const triggers: Record<string, HTMLElement> = {}
    const controller = createBookDetailController({
      resolve: (to) => {
        const url = new URL(typeof to === 'string' ? to : ((to as { path?: string }).path ?? '/'), 'http://app.test')
        const query: Record<string, unknown> = {}
        for (const [key, value] of url.searchParams) query[key] = value
        return { path: url.pathname, query, fullPath: `${url.pathname}${url.search}` }
      },
      currentPath: () => '/library',
      currentFullPath: () => '/library',
      navigate: vi.fn(),
      memberId,
      ownerId: () => FRIEND,
      rollout: () => 'owner',
      wide: () => false,
      load: async () => ({}) as Component,
      id: (() => {
        let n = 0
        return () => `req-${++n}`
      })(),
      restoreFocus: (request) => restored.push(request),
      findTrigger: (key) => triggers[key] ?? null,
      ...overrides,
    })
    return { controller, restored, memberId, triggers }
  }

  it('switches the open Book with a fresh body, keeps the layer/pager, updates the address and focus target, clears Notes-return', async () => {
    const { controller, triggers } = setup()
    const triggerA = document.createElement('a')
    const triggerB = document.createElement('a')
    triggers[B] = triggerB
    document.body.innerHTML = ''
    document.body.append(triggerA, triggerB)
    const pager = { listId: 'list-1', keys: [A, B, C] }
    const context: BookOpenContext = { origin: 'standard', trigger: triggerA, pager, cover: undefined }
    expect(await controller.openBook(`/book/${A}?with=${FRIEND}`, context)).toBe('opened')
    const first = need(controller.request.value)
    expect(first.pager).toMatchObject({ listId: 'list-1', keys: [A, B, C] })
    rememberBookNotesReturn({
      memberId: FRIEND,
      notesPath: `/notes/${A}`,
      notesBasePath: `/notes/${A}`,
      originFullPath: '/library',
      href: first.href,
      key: A,
      origin: 'standard',
      scroll: 100,
    })
    expect(peekBookNotesReturn()).not.toBeNull()
    controller.paginate(B, [A, B, C])
    await nextTick()
    const second = need(controller.request.value)
    expect(second.id).not.toBe(first.id)
    expect(second.key).toBe(B)
    expect(second.href).toBe(`/book/${B}?with=${FRIEND}`)
    expect(second.trigger).toBe(triggerB)
    expect(second.pager).toMatchObject({ listId: 'list-1', keys: [A, B, C], originTrigger: triggerA })
    expect(second.cover).toBeUndefined()
    expect(controller.open.value).toBe(true)
    expect(peekBookNotesReturn()).toBeNull()
    // Unknown key/Book not open is ignored.
    controller.paginate('not-a-key')
    expect(controller.request.value?.key).toBe(B)
    controller.requestClose('ui')
    controller.afterLeave()
  })

  it('falls back to the original trigger when the active Book row is not found', async () => {
    const { controller } = setup()
    const triggerA = document.createElement('a')
    document.body.innerHTML = ''
    document.body.append(triggerA)
    await controller.openBook(`/book/${A}`, { trigger: triggerA, pager: { listId: 'list-1', keys: [A, B] } })
    controller.paginate(B, [A, B])
    expect(controller.request.value?.trigger).toBe(triggerA)
  })

  it('hands focus from the original opener to the active swiped row on afterLeave', async () => {
    const { controller, triggers } = setup({ restoreFocus: undefined })
    document.body.innerHTML = ''
    const triggerA = document.createElement('a')
    triggerA.href = `/book/${A}`
    triggerA.tabIndex = -1
    const triggerB = document.createElement('a')
    triggerB.href = `/book/${B}`
    triggerB.tabIndex = -1
    triggers[B] = triggerB
    document.body.append(triggerA, triggerB)
    await controller.openBook(`/book/${A}`, { trigger: triggerA, pager: { listId: 'list-1', keys: [A, B] } })
    controller.paginate(B, [A, B])
    await nextTick()
    triggerA.focus()
    expect(document.activeElement).toBe(triggerA)
    controller.requestClose('ui')
    controller.afterLeave()
    expect(document.activeElement).toBe(triggerB)
    controller.dispose()
  })

  it('keeps both the pager list context and About expansion in the Notes handoff', () => {
    const pager = { listId: 'list-1', keys: [A, B, C] }
    rememberBookNotesReturn({
      memberId: FRIEND,
      notesPath: `/notes/${A}`,
      notesBasePath: `/notes/${A}`,
      originFullPath: '/library',
      href: `/book/${A}`,
      key: A,
      origin: 'standard',
      scroll: 320,
      pager,
      aboutExpanded: true,
    })
    expect(peekBookNotesReturn()).toMatchObject({ scroll: 320, pager, aboutExpanded: true })
    clearBookNotesReturn()
  })

describe('Book sheet pager settle queue and incoming reveal', () => {
  const web = process.cwd()
  const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

  it('queues directions swiped during a settle and drains them after the neighbour updates', () => {
    const pager = read('composables/useBookSheetPager.ts')
    expect(pager).toContain('const queued: PagerDirection[] = []')
    expect(pager).toContain('deferred: settling.value')
    expect(pager).toContain('function onWindowPointerDown')
    expect(pager).toContain('if (active.deferred)')
    expect(pager).toContain('function play(direction: PagerDirection)')
    expect(pager).toContain('function drainQueue()')
    expect(pager).toContain('if (queued.length) void nextTick(drainQueue)')
    expect(pager).toContain('queued.length = 0')
  })

  it('fades and slides revealed incoming peek content in from its edge', () => {
    const sheet = read('components/book/DetailSheet.vue')
    const peek = read('components/book/SheetPeek.vue')
    expect(peek).toContain('class="book-sheet-peek-reveal"')
    expect(sheet).toContain(".book-sheet-peek[data-side='next'] .book-sheet-peek-reveal")
    expect(sheet).toContain(".book-sheet-peek[data-side='prev'] .book-sheet-peek-reveal")
    expect(sheet).toMatch(/@keyframes book-sheet-peek-reveal \{\s*from \{\s*opacity: 0;\s*translate: var\(--book-sheet-peek-from, 0 0\)/)
  })

  it('keeps the glow on the flip face and the other controls below its paint group across handoff', () => {
    const body = read('components/book/DetailBody.vue').replace(/\/\*[^]*?\*\//g, '')
    const sheet = read('components/book/DetailSheet.vue')
    expect(body).toMatch(/\.sheet-hero \.hero-cover\s*\{[^}]*z-index:\s*1;/)
    expect(body).toMatch(/\.sheet-hero \.hero-cover \.halo\s*\{[^}]*transform:\s*none;/)
    expect(sheet).toMatch(/class="book-sheet-pager"[^>]*aria-hidden="true"\s+inert/)
    expect(sheet).toMatch(/const pagerRootStyle = computed\([^]*?layerSurfaceZ\([^\n]*\) - 1/)
  })

  it('warms both next and previous sides ahead so every peek edge is populated before commit', () => {
    const sheet = read('components/book/DetailSheet.vue')
    expect(sheet).toContain('function warmPagerAround')
    expect(sheet).toContain("pagerPrefetchKeys(keys, index, 'prev')")
    expect(sheet).toContain("pagerPrefetchKeys(keys, index, 'next')")
    expect(sheet).toContain('watch([sheetOpen, pagerKeys, pagerIndexNow]')
    expect(sheet).toContain('warmPagerAround(keys, index)')
    expect(sheet).toContain('coverPrefetch(book, \'xl\', coverHosts, dpr)')
    expect(sheet).not.toContain('book-sheet-peek-enter')
    expect(sheet).not.toContain('pagerCommitted')
  })

  it('keeps the second-next and second-previous peek edges mounted in the pager track', () => {
    const sheet = read('components/book/DetailSheet.vue')
    expect(sheet).toContain("const prevBeyondKey = computed(() => pagerNeighbour(pagerKeys.value, pagerIndexNow.value - 1, 'prev'))")
    expect(sheet).toContain("const nextBeyondKey = computed(() => pagerNeighbour(pagerKeys.value, pagerIndexNow.value + 1, 'next'))")
    expect(sheet).toContain('cards: () => [prevBeyondPeekEl.value, prevPeekEl.value, nextPeekEl.value, nextBeyondPeekEl.value]')
    expect(sheet).toContain('data-side="prev-beyond"')
    expect(sheet).toContain('data-side="next-beyond"')
    expect(sheet).toContain('data-testid="book.sheet.pagerPrevBeyond"')
    expect(sheet).toContain('data-testid="book.sheet.pagerNextBeyond"')
    expect(sheet).toContain(".book-sheet-peek[data-side='prev-beyond']")
    expect(sheet).toContain(".book-sheet-peek[data-side='next-beyond']")
  })

  it('keeps inert peeks free of reading-day lookups and genre skeletons, while showing the known genre pills', () => {
    const sheetPeek = read('components/book/SheetPeek.vue')
    const genres = read('components/book/Genres.vue')
    expect(sheetPeek).toContain('useReadingDays(() => (props.revealed && entry.value?.status === \'reading\' ? entry.value : null))')
    expect(genres).toContain('v-if="entry && !peeking && list === undefined && online"')
    expect(genres).toContain('v-if="entry && list !== undefined"')
    expect(genres).toContain('useArrival(() => !peeking && !!props.entry && list.value === undefined && online.value)')
    expect(genres).toContain('<BookGenreSheet\n    v-if="entry && !peeking"')
  })

  it('keeps the bottom fade at the host, visible only with the settled open surface, and holds the paged peek cover until its own candidate is ready', () => {
    const sheet = read('components/book/DetailSheet.vue')
    const body = read('components/book/DetailBody.vue')
    const handoff = read('components/book/bookSheetCoverHandoff.ts')
    expect(sheet).toContain('class="book-sheet-bottom-fade screen-bottom"')
    expect(sheet).toContain('data-testid="book.sheet.bottomFade"')
    expect(sheet).toContain('v-if="bottomFadeVisible"')
    expect(sheet).toContain('const bottomFadeStyle = computed')
    expect(sheet).toContain('const bottomFadeVisible = computed(() => Boolean(sheetOpen.value && panelEl.value && !layersAbove.value && !panelMoving.value))')
    expect(sheet).toContain("attributeFilter: ['data-moving']")
    expect(sheet).not.toMatch(/\.book-sheet-bottom-fade \{[\s\S]*?bottom: 0;/)
    expect(sheet).toMatch(/\.book-sheet-bottom-fade \{[\s\S]*?position: fixed;[\s\S]*?background: linear-gradient\(to top, var\(--color-surface\) var\(--float-bottom\), transparent 100%\);/)
    expect(sheet).toContain('.book-sheet-bottom-fade--pager')
    expect(sheet).not.toContain('mask-image: linear-gradient(to top')
    expect(sheet).not.toContain('pagedTimer')
    expect(sheet).toContain('coverHandoff')
    expect(sheet).toContain('function captureCoverHandoff(key: string)')
    expect(sheet).toContain('function prepareCoverHandoff(key: string)')
    expect(sheet).toContain('prepareCommit: (key) => prepareCoverHandoff(key)')
    expect(sheet).toContain('copy.decode()')
    expect(sheet).toContain('function syncHandoffState')
    expect(sheet).toContain('preparedHandoff')
    expect(sheet).toContain('data-cover-handoff-art')
    expect(sheet).toContain(':cover-handoff="coverHandoff"')
    expect(sheet).toContain('@cover-ready="onCoverReady"')
    expect(body).toContain('useCoverHandoff({')
    expect(body).toContain('const handoffActive = computed(() => Boolean(props.coverInstant && props.coverHandoff) && !coverHandoffSettled.value)')
    expect(body).toContain('data-cover-handoff')
    expect(body).toContain('@load.capture="onCoverLoad"')
    expect(handoff).toContain('coverCandidateReady(options.source(), image)')
    expect(handoff).toContain('image.decode()')
    expect(handoff).toContain('token !== generation')
    expect(handoff).toContain('options.fallback()')
    expect(body).toContain('.sheet-hero[data-cover-instant]:not([data-cover-handoff-plain]) .sheet-cover-box .book-sheet-cover-art :is(.halo, .pool)')
    expect(body).toMatch(/\.sheet-hero\[data-cover-instant\]:not\(\[data-cover-handoff-plain\]\) \.sheet-cover-box \.book-sheet-cover-art :is\(\.halo, \.pool\) \{[^}]*visibility: hidden;/)
    expect(body).not.toMatch(/\.sheet-hero\[data-cover-instant\] \.sheet-cover-box \.book-sheet-cover-art \.halo \{[^}]*opacity: var\(--opacity-halo\)/)
    expect(body).toContain('.sheet-hero[data-cover-instant][data-cover-handoff-plain] .sheet-cover-box .book-sheet-cover-art .halo')
    expect(body).toContain('.sheet-hero[data-cover-instant][data-cover-handoff-plain] .sheet-cover-box .book-sheet-cover-art .pool')
    expect(sheet).toContain('function captureInitialCoverHandoff()')
    expect(sheet).toContain(':cover-ratio="current.cover?.ratio ?? null"')
    expect(body).toContain('useSheetCoverFit(() => sourceKey.value, heroCoverEl, () => props.coverRatio ?? null)')
    expect(body).toContain(':data-cover-handoff-plain=')
    expect(body).toContain('.sheet-hero[data-cover-instant] .sheet-cover-box .book-sheet-cover-art .sheet')
    expect(body).toContain('box-shadow: none !important;')
  })
})

describe('Book sheet pager queue behaviour', () => {
  const originalAnimate = Element.prototype.animate
  const originalRaf = globalThis.requestAnimationFrame
  const scopes: { stop(): void }[] = []

  function pointer(type: string, init: Record<string, unknown> = {}): PointerEvent {
    const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent
    const values = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 0, clientY: 0, ...init }
    for (const [key, value] of Object.entries(values)) {
      Object.defineProperty(event, key, { value, configurable: true })
    }
    return event
  }

  function setup(keys: string[] = ['a', 'b', 'c'], prepareCommit?: (key: string, direction: 'next' | 'prev') => Promise<void> | void) {
    document.body.innerHTML = ''
    const panel = document.createElement('div')
    const prev = document.createElement('div')
    prev.dataset.side = 'prev'
    const next = document.createElement('div')
    next.dataset.side = 'next'
    document.body.append(prev, panel, next)
    const animate = vi.fn(() => ({ finished: new Promise<void>(() => undefined), cancel: vi.fn() }))
    for (const el of [panel, prev, next]) Object.defineProperty(el, 'animate', { configurable: true, value: animate })
    const setCapture = vi.fn()
    const releaseCapture = vi.fn()
    const hasCapture = vi.fn(() => true)
    Object.defineProperty(panel, 'setPointerCapture', { configurable: true, value: setCapture })
    Object.defineProperty(panel, 'releasePointerCapture', { configurable: true, value: releaseCapture })
    Object.defineProperty(panel, 'hasPointerCapture', { configurable: true, value: hasCapture })
    let index = 0
    const commits: string[] = []
    const scope = effectScope()
    scopes.push(scope)
    const pager = need(scope.run(() => useBookSheetPager({
      enabled: () => true,
      nextKey: () => keys[index + 1] ?? null,
      prevKey: () => keys[index - 1] ?? null,
      step: () => 300,
      panel: () => panel,
      cards: () => [prev, next],
      ...(prepareCommit ? { prepareCommit } : {}),
      onCommit: (key) => {
        const at = keys.indexOf(key)
        if (at >= 0) index = at
        commits.push(key)
      },
    })))
    return { pager, panel, commits, setCapture, releaseCapture }
  }

  async function finishSettle(): Promise<void> {
    vi.advanceTimersByTime(120)
    await nextTick()
    await nextTick()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    })
    Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: vi.fn(() => 0) })
  })

  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop()
    vi.clearAllTimers()
    vi.useRealTimers()
    document.body.innerHTML = ''
    Element.prototype.animate = originalAnimate
    Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: originalRaf })
  })

  it('queues step directions behind a settle in order and clears them at the end', async () => {
    const { pager, commits } = setup()
    pager.step('next')
    expect(pager.settling.value).toBe(true)
    pager.step('next')
    pager.step('next')
    await finishSettle()
    expect(commits).toEqual(['b'])
    expect(pager.settling.value).toBe(true)
    await finishSettle()
    expect(commits).toEqual(['b', 'c'])
    expect(pager.settling.value).toBe(false)
  })

  it('resumes a queued swipe when a deferred gesture ends vertically after the settle finished', async () => {
    const { pager, panel, commits } = setup()
    pager.step('next')
    pager.step('next')
    panel.dispatchEvent(pointer('pointerdown', { clientX: 200, clientY: 400 }))
    vi.advanceTimersByTime(120)
    await nextTick()
    await nextTick()
    expect(commits).toEqual(['b'])
    expect(pager.settling.value).toBe(false)
    window.dispatchEvent(pointer('pointermove', { clientX: 200, clientY: 500 }))
    window.dispatchEvent(pointer('pointerup', { clientX: 200, clientY: 500 }))
    await nextTick()
    await nextTick()
    expect(pager.settling.value).toBe(true)
    await finishSettle()
    expect(commits).toEqual(['b', 'c'])
    expect(pager.settling.value).toBe(false)
  })

  it('resumes a queued swipe when a deferred gesture is cancelled after the settle finished', async () => {
    const { pager, panel, commits } = setup()
    pager.step('next')
    pager.step('next')
    panel.dispatchEvent(pointer('pointerdown', { clientX: 200, clientY: 400 }))
    vi.advanceTimersByTime(120)
    await nextTick()
    await nextTick()
    expect(commits).toEqual(['b'])
    expect(pager.settling.value).toBe(false)
    window.dispatchEvent(pointer('pointermove', { clientX: 100, clientY: 400 }))
    window.dispatchEvent(pointer('pointercancel', { clientX: 100, clientY: 400 }))
    await nextTick()
    await nextTick()
    expect(pager.settling.value).toBe(true)
    await finishSettle()
    expect(commits).toEqual(['b', 'c'])
    expect(pager.settling.value).toBe(false)
  })

  it('prepares the handoff before settling and waits for a pending decode before commit', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const prepared: [string, string][] = []
    const { pager, commits } = setup(['a', 'b', 'c'], (key, direction) => {
      prepared.push([key, direction])
      return gate
    })
    pager.step('next')
    expect(prepared).toEqual([['b', 'next']])
    expect(pager.settling.value).toBe(true)
    await finishSettle()
    expect(commits).toEqual([])
    expect(pager.settling.value).toBe(true)
    release()
    await gate
    await nextTick()
    await nextTick()
    expect(commits).toEqual(['b'])
    expect(pager.settling.value).toBe(false)
  })

  it('waits for the handoff preparation before a Reduce Motion commit', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const prepared: [string, string][] = []
    const { pager, commits } = setup(['a', 'b', 'c'], (key, direction) => {
      prepared.push([key, direction])
      return gate
    })
    pager.step('next')
    expect(prepared).toEqual([['b', 'next']])
    expect(commits).toEqual([])
    release()
    await gate
    await nextTick()
    await nextTick()
    expect(commits).toEqual(['b'])
    expect(pager.settling.value).toBe(false)
  })

  it('does not overwrite an active drag or leak its pointer capture when step is called', async () => {
    const { pager, panel, commits, setCapture, releaseCapture } = setup()
    panel.dispatchEvent(pointer('pointerdown', { clientX: 300, clientY: 400 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 180, clientY: 400 }))
    expect(setCapture).toHaveBeenCalledWith(1)
    pager.step('next')
    expect(pager.settling.value).toBe(false)
    expect(commits).toEqual([])
    window.dispatchEvent(pointer('pointerup', { clientX: 180, clientY: 400 }))
    expect(pager.settling.value).toBe(true)
    expect(releaseCapture).toHaveBeenCalledWith(1)
    await finishSettle()
    expect(commits).toEqual(['b'])
    // The drag's window listeners are gone after it ends.
    window.dispatchEvent(pointer('pointermove', { clientX: 20, clientY: 400 }))
    window.dispatchEvent(pointer('pointerup', { clientX: 20, clientY: 400 }))
    expect(commits).toEqual(['b'])
  })
})
})


describe('Book sheet pager identifiers, duplicate keys and return cover', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('captures key, flight id and max-size identifiers with the tap cover, and keeps them out of dead copies', () => {
    document.body.innerHTML = ''
    const link = document.createElement('a')
    link.setAttribute('href', `/book/${A}`)
    link.setAttribute('data-book-cover-key', A)
    stubRect(link, rect(10, 100, 250, 80))
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-book-flight-id', 'flight-a')
    const cover = document.createElement('div')
    cover.setAttribute('data-cover', '')
    stubRect(cover, rect(20, 110, 60, 90))
    wrapper.append(cover)
    link.append(wrapper)
    document.body.append(link)
    captureBookSheetTrigger(link)
    const captured = takeBookSheetTrigger(link)
    expect(captured?.cover?.key).toBe(A)
    expect(captured?.cover?.flightId).toBe('flight-a')
    expect(captured?.cover?.copy.hasAttribute('data-book-cover-key')).toBe(false)
    expect(captured?.cover?.copy.hasAttribute('data-book-flight-id')).toBe(false)
  })

  it('picks the nearest valid same-key cover by reference rather than the first DOM match', () => {
    document.body.innerHTML = ''
    const farLink = document.createElement('a')
    farLink.setAttribute('href', `/book/${A}`)
    farLink.setAttribute('data-book-cover-key', A)
    stubRect(farLink, rect(400, 10, 100, 100))
    const farCover = document.createElement('div')
    farCover.setAttribute('data-cover', '')
    stubRect(farCover, rect(410, 20, 60, 90))
    const farWrapper = document.createElement('div')
    farWrapper.setAttribute('data-book-flight-id', 'far')
    farWrapper.append(farCover)
    farLink.append(farWrapper)

    const nearLink = document.createElement('a')
    nearLink.setAttribute('href', `/book/${A}`)
    nearLink.setAttribute('data-book-cover-key', A)
    stubRect(nearLink, rect(10, 500, 100, 100))
    const nearCover = document.createElement('div')
    nearCover.setAttribute('data-cover', '')
    stubRect(nearCover, rect(20, 510, 60, 90))
    const nearWrapper = document.createElement('div')
    nearWrapper.setAttribute('data-book-flight-id', 'near')
    nearWrapper.append(nearCover)
    nearLink.append(nearWrapper)

    document.body.append(farLink, nearLink)
    // Reference near the second DOM copy: the nearest valid copy wins, not the first DOM match.
    const reference = document.createElement('div')
    stubRect(reference, rect(10, 500, 100, 100))
    document.body.append(reference)
    const hit = findBookPagerCover(A, undefined, reference)
    expect(hit?.cover).toBe(nearCover)
    expect(hit?.trigger).toBe(nearLink)
    expect(findBookPagerTrigger(A, undefined, reference)).toBe(nearLink)

    // Hiding the nearest copy falls back to the other valid copy.
    nearLink.style.display = 'none'
    expect(findBookPagerCover(A, undefined, reference)?.cover).toBe(farCover)
  })

  it('records the active paged Book return cover (not the original Book) and leaves when B has no valid cover', async () => {
    document.body.innerHTML = ''
    const linkA = document.createElement('a')
    linkA.setAttribute('href', `/book/${A}`)
    linkA.setAttribute('data-book-cover-key', A)
    stubRect(linkA, rect(10, 50, 120, 100))
    const coverA = document.createElement('div')
    coverA.setAttribute('data-cover', '')
    stubRect(coverA, rect(20, 60, 60, 90))
    const wrapA = document.createElement('div')
    wrapA.setAttribute('data-book-flight-id', 'flight-a')
    wrapA.append(coverA)
    linkA.append(wrapA)

    const linkB = document.createElement('a')
    linkB.setAttribute('href', `/book/${B}`)
    linkB.setAttribute('data-book-cover-key', B)
    stubRect(linkB, rect(10, 500, 120, 100))
    const coverB = document.createElement('div')
    coverB.setAttribute('data-cover', '')
    stubRect(coverB, rect(20, 510, 60, 90))
    const wrapB = document.createElement('div')
    wrapB.setAttribute('data-book-flight-id', 'flight-b')
    wrapB.append(coverB)
    linkB.append(wrapB)
    document.body.append(linkA, linkB)

    const controller = createBookDetailController({
      resolve: (to) => {
        const url = new URL(typeof to === 'string' ? to : ((to as { path?: string }).path ?? '/'), 'http://app.test')
        const query: Record<string, unknown> = {}
        for (const [key, value] of url.searchParams) query[key] = value
        return { path: url.pathname, query, fullPath: `${url.pathname}${url.search}` }
      },
      currentPath: () => '/library',
      currentFullPath: () => '/library',
      navigate: vi.fn(),
      memberId: ref<string | null>(FRIEND),
      ownerId: () => FRIEND,
      rollout: () => 'owner',
      wide: () => false,
      load: async () => ({}) as Component,
      id: (() => {
        let n = 0
        return () => `req-${++n}`
      })(),
    })
    const pager = { listId: 'list-1', keys: [A, B, C] }
    await controller.openBook(`/book/${A}`, { trigger: linkA, pager })
    controller.paginate(B, [A, B, C])
    const second = need(controller.request.value)
    expect(second.key).toBe(B)
    expect(second.cover).toBeUndefined()
    expect(second.returnCover?.key).toBe(B)
    expect(second.returnCover?.element).toBe(coverB)
    expect(second.returnCover?.flightId).toBe('flight-b')
    expect(second.returnCover?.element).not.toBe(coverA)
    expect(second.originContext).toBe('/library')
    controller.requestClose('ui')
    controller.afterLeave()

    // B has no live cover (removed): return cover stays absent and close resolves to leaf.
    coverB.remove()
    const secondController = createBookDetailController({
      resolve: (to) => {
        const url = new URL(typeof to === 'string' ? to : ((to as { path?: string }).path ?? '/'), 'http://app.test')
        return { path: url.pathname, query: {}, fullPath: url.pathname }
      },
      currentPath: () => '/library',
      currentFullPath: () => '/library',
      navigate: vi.fn(),
      memberId: ref<string | null>(FRIEND),
      ownerId: () => FRIEND,
      rollout: () => 'owner',
      wide: () => false,
      load: async () => ({}) as Component,
      id: () => 'req-x',
    })
    await secondController.openBook(`/book/${A}`, { trigger: linkA, pager })
    secondController.paginate(B, [A, B, C])
    expect(secondController.request.value?.returnCover).toBeUndefined()
    secondController.requestClose('ui')
    secondController.afterLeave()
  })
})
