// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nextTick, ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import {
  bookOpenHref,
  restoreBookFocus,
  parseBookTarget,
  type BookOpen,
} from '../app/utils/bookSheet'
import { bookRouteOrigin, canHostBookOver } from '../app/utils/bookRouteHost'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

/**
 * The Book detail sheet host: target parsing, the signed-in shell controller's lazy load / request
 * lifecycle / recoverable failure and focus return, plus the source contracts of DetailSheet, Link,
 * EntryRow, tabs layout and runtime config. Browser Back/URL and the real sheet are e2e/book-sheet.spec.ts.
 */

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const BOOK_A = '11111111-1111-4111-8111-111111111111'
const BOOK_B = '22222222-2222-4222-8222-222222222222'
const FRIEND = '33333333-3333-4333-8333-333333333333'
const OWNER = '44444444-4444-4444-8444-444444444444'

function resolveTarget(to: unknown) {
  const url = new URL(typeof to === 'string' ? to : ((to as { path?: string })?.path ?? '/'), 'http://app.test')
  const query: Record<string, unknown> = {}
  for (const [key, value] of url.searchParams) query[key] = value
  return { path: url.pathname, query, fullPath: `${url.pathname}${url.search}` }
}

function setup(overrides: Partial<BookDetailControllerOptions> = {}) {
  const memberId = overrides.memberId ?? ref<string | null>(OWNER)
  let current = '/library'
  let currentFull = '/library'
  const restored: BookOpen[] = []
  let sequence = 0
  const load = vi.fn(async () => ({}) as unknown as Component)
  const controller = createBookDetailController({
    resolve: resolveTarget as BookDetailControllerOptions['resolve'],
    currentPath: () => current,
    currentFullPath: () => currentFull,
    memberId,
    load,
    id: () => `req-${++sequence}`,
    restoreFocus: (request) => restored.push(request),
    ...overrides,
  })
  return {
    controller,
    memberId,
    restored,
    load,
    setCurrent(path: string) {
      current = path
      currentFull = path
    },
  }
}

describe('Book target and intent parsing', () => {
  it('parses the resolved /book/<key> path and the supported ?with= preselection, never a substring', () => {
    expect(parseBookTarget(`/book/${BOOK_A}`)).toEqual({
      kind: 'sheet',
      key: BOOK_A,
      withMember: undefined,
      href: `/book/${BOOK_A}`,
    })
    expect(parseBookTarget('/book/apple-1504159680', {})).toMatchObject({ kind: 'sheet', key: 'apple-1504159680' })
    expect(parseBookTarget('/book/ol-OL123M')).toMatchObject({ kind: 'sheet', key: 'ol-OL123M' })
    expect(parseBookTarget('/book/isbn-9780000000002')).toMatchObject({ kind: 'sheet', key: 'isbn-9780000000002' })
    expect(parseBookTarget(`/book/${BOOK_A}`, { with: FRIEND.toUpperCase() })).toEqual({
      kind: 'sheet',
      key: BOOK_A,
      withMember: FRIEND,
      href: `/book/${BOOK_A}?with=${FRIEND}`,
    })
    expect(bookOpenHref(BOOK_A, FRIEND.toUpperCase())).toBe(`/book/${BOOK_A}?with=${FRIEND}`)
    expect(bookOpenHref(BOOK_A, 'not-an-id')).toBe(`/book/${BOOK_A}`)
  })

  it('marks an invalid key or unsupported query invalid, ignores an invalid with, and is other for non-Book paths', () => {
    expect(parseBookTarget('/book/not-a-key')).toEqual({ kind: 'invalid', reason: 'key' })
    expect(parseBookTarget('/book/isbn-9780000000003')).toEqual({ kind: 'invalid', reason: 'key' })
    expect(parseBookTarget(`/book/${BOOK_A}`, { foo: '1' })).toEqual({ kind: 'invalid', reason: 'query' })
    expect(parseBookTarget(`/book/${BOOK_A}`, { with: 'not-an-id' })).toEqual({
      kind: 'sheet',
      key: BOOK_A,
      withMember: undefined,
      href: `/book/${BOOK_A}`,
    })
    expect(parseBookTarget(`/book/${BOOK_A}`, { with: [FRIEND] })).toEqual({
      kind: 'sheet',
      key: BOOK_A,
      withMember: undefined,
      href: `/book/${BOOK_A}`,
    })
    expect(parseBookTarget('/author/abc')).toEqual({ kind: 'other' })
    expect(parseBookTarget(`/book/${BOOK_A}/more`)).toEqual({ kind: 'other' })
    expect(parseBookTarget('/r/token/book/1')).toEqual({ kind: 'other' })
    expect(parseBookTarget('/author/abc/book/not-a-page')).toEqual({ kind: 'other' })
  })
})

describe('direct Book route origin', () => {
  it('keeps safe shell origins from history and rejects other layers, public pages and access routes', () => {
    expect(bookRouteOrigin('/library?tab=finished#top')).toBe('/library?tab=finished#top')
    expect(bookRouteOrigin('/')).toBe('/')
    expect(bookRouteOrigin('/profile')).toBe('/profile')
    expect(bookRouteOrigin('/book/abc')).toBeNull()
    expect(bookRouteOrigin('/r/token/book/1')).toBeNull()
    expect(bookRouteOrigin('/share')).toBeNull()
    expect(bookRouteOrigin('/sign-in')).toBeNull()
    expect(bookRouteOrigin('https://example.test/library')).toBeNull()
    expect(bookRouteOrigin('//example.test/library')).toBeNull()
    expect(bookRouteOrigin(null)).toBeNull()
    expect(canHostBookOver({ meta: { layout: 'tabs' }, matched: [{}] })).toBe(true)
    expect(canHostBookOver({ meta: { layout: 'tabs' }, matched: [] })).toBe(false)
    expect(canHostBookOver({ meta: { layout: false }, matched: [{}] })).toBe(false)
  })
})

describe('Book detail sheet controller', () => {
  it('opens one lazy request, ignores the same target, replaces a different Book and keeps an edition change in place', async () => {
    const { controller, load } = setup()
    const trigger = document.createElement('a')
    document.body.append(trigger)
    const result = await controller.openBook(`/book/${BOOK_A}?with=${FRIEND}`, { origin: 'standard', trigger })
    expect(result).toBe('opened')
    expect(controller.open.value).toBe(true)
    expect(controller.phase.value).toBe('open')
    expect(controller.request.value).toMatchObject({
      id: 'req-1',
      key: BOOK_A,
      withMember: FRIEND,
      href: `/book/${BOOK_A}?with=${FRIEND}`,
      origin: 'standard',
      trigger,
    })
    expect(load).toHaveBeenCalledTimes(1)

    // Same target while open: no-op, same request id.
    expect(await controller.openBook(`/book/${BOOK_A}?with=${FRIEND}`)).toBe('ignored')
    expect(controller.request.value?.id).toBe('req-1')

    // A different Book gets a fresh request (and body), reusing the loaded chunk.
    expect(await controller.openBook(`/book/${BOOK_B}`)).toBe('opened')
    expect(controller.request.value?.id).not.toBe('req-1')
    expect(controller.request.value?.key).toBe(BOOK_B)
    expect(controller.request.value?.href).toBe(`/book/${BOOK_B}`)
    expect(load).toHaveBeenCalledTimes(1)

    // Edition change: same request id, new key and layer address (with the supported query kept).
    expect(await controller.openBook(`/book/${BOOK_A}?with=${FRIEND}`)).toBe('opened')
    const id = controller.request.value?.id
    controller.replaceKey(BOOK_B)
    expect(controller.request.value).toMatchObject({
      id,
      key: BOOK_B,
      href: `/book/${BOOK_B}?with=${FRIEND}`,
    })
    expect(controller.open.value).toBe(true)
    // An invalid key is ignored.
    controller.replaceKey('not-a-key')
    expect(controller.request.value?.key).toBe(BOOK_B)
    trigger.remove()
  })

  it('closes logically at once, keeps the request through leave, restores focus after afterLeave and dedupes close requests', async () => {
    const { controller, restored } = setup()
    const trigger = document.createElement('a')
    await controller.openBook(`/book/${BOOK_A}`, { trigger })
    controller.requestClose('ui')
    controller.requestClose('ui')
    expect(controller.open.value).toBe(false)
    expect(controller.phase.value).toBe('closing')
    expect(controller.request.value?.id).toBe('req-1')
    // A closed layer ignores edition changes.
    controller.replaceKey(BOOK_B)
    expect(controller.request.value?.key).toBe(BOOK_A)
    expect(restored).toHaveLength(0)
    controller.afterLeave()
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({ key: BOOK_A, trigger })
    // A stale afterLeave after close is harmless.
    controller.afterLeave()
    expect(controller.phase.value).toBe('idle')
  })

  it('records origin context, preserves a blocking close reason and clears captured covers on edition replace', async () => {
    const { controller } = setup({ originContext: () => '/library|page' })
    const trigger = document.createElement('a')
    const coverElement = document.createElement('div')
    const box = { left: 20, top: 100, width: 60, height: 90, x: 20, y: 100, right: 80, bottom: 190, toJSON: () => ({}) } as DOMRect
    coverElement.getBoundingClientRect = () => box
    const cover = {
      element: coverElement,
      rect: { left: 20, top: 100, width: 60, height: 90 },
      radius: '8px',
      copy: coverElement,
      key: BOOK_A,
      flightId: 'flight-1',
    }
    await controller.openBook(`/book/${BOOK_A}`, { trigger, cover })
    expect(controller.request.value?.originContext).toBe('/library|page')
    controller.markCloseReason('navigation')
    controller.clearCloseReason('navigation')
    controller.requestClose('ui')
    expect(controller.request.value?.closeReason).toBe('ui')
    controller.afterLeave()

    await controller.openBook(`/book/${BOOK_A}`, { trigger, cover })
    controller.markCloseReason('navigation')
    controller.requestClose('ui')
    expect(controller.request.value?.closeReason).toBe('navigation')
    controller.afterLeave()

    await controller.openBook(`/book/${BOOK_A}`, { trigger, cover })
    controller.replaceKey(BOOK_B)
    expect(controller.request.value).toMatchObject({ key: BOOK_B, cover: undefined, returnCover: undefined })
    controller.requestClose('ui')
    controller.afterLeave()
  })

  it('marks a cold activation opened while a navigation is pending for a leaf close', async () => {
    let pending = false
    const { controller } = setup({ navigationPending: () => pending })
    pending = true
    await controller.openBook(`/book/${BOOK_A}`)
    expect(controller.request.value?.closeReason).toBe('navigation')
    controller.requestClose('ui')
    expect(controller.request.value?.closeReason).toBe('navigation')
    controller.afterLeave()
  })

  it('keeps a cold activation open when only Search results change while the chunk loads (morph still blocked at close)', async () => {
    let finish!: (component: Component) => void
    const deferred = new Promise<Component>((resolve) => {
      finish = resolve
    })
    const activation = '/library|search'
    let origin = '/library|search:Old'
    const { controller } = setup({
      load: vi.fn(() => deferred),
      originContext: () => origin,
      activationContext: () => activation,
    })
    const opening = controller.openBook(`/book/${BOOK_A}`)
    origin = '/library|search:New'
    finish({} as Component)
    expect(await opening).toBe('opened')
    expect(controller.request.value?.originContext).toBe('/library|search:Old')

    // A route or Search-open change still cancels the activation.
    let activation2 = '/library|search'
    const deferred2 = new Promise<Component>((resolve) => {
      setTimeout(() => resolve({} as Component), 0)
    })
    const second = setup({ load: vi.fn(() => deferred2), activationContext: () => activation2 })
    const opening2 = second.controller.openBook(`/book/${BOOK_A}`)
    activation2 = '/library|page'
    expect(await opening2).toBe('ignored')
    expect(second.controller.request.value).toBeNull()
    controller.requestClose('ui')
    controller.afterLeave()
  })

  it('closes during the lazy chunk load: the late completion is ignored, nothing opens and nothing navigates', async () => {
    let finish!: (component: Component) => void
    const deferred = new Promise<Component>((resolve) => {
      finish = resolve
    })
    const load = vi.fn(() => deferred)
    const { controller } = setup({ load })
    const opening = controller.openBook(`/book/${BOOK_A}`)
    expect(controller.phase.value).toBe('loading')
    expect(controller.open.value).toBe(false)
    controller.requestClose()
    expect(controller.phase.value).toBe('idle')
    finish({} as Component)
    expect(await opening).toBe('ignored')
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reports a recoverable chunk failure and retries in the shell, never navigating to an old page', async () => {
    let attempts = 0
    const load = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('chunk failed')
      return {} as unknown as Component
    })
    const { controller } = setup({ load })
    expect(await controller.openBook(`/book/${BOOK_A}`)).toBe('failed')
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')
    expect(controller.failure.value).toEqual({ kind: 'chunk', key: BOOK_A, href: `/book/${BOOK_A}` })
    expect(load).toHaveBeenCalledTimes(1)

    expect(await controller.retry()).toBe('opened')
    expect(controller.open.value).toBe(true)
    expect(controller.failure.value).toBeNull()
    expect(load).toHaveBeenCalledTimes(2)
    controller.requestClose('ui')
    controller.afterLeave()

    const failing = setup({ load: vi.fn(async () => { throw new Error('chunk failed') }) })
    expect(await failing.controller.openBook(`/book/${BOOK_A}`)).toBe('failed')
    expect(failing.controller.failure.value?.kind).toBe('chunk')
    failing.controller.dismissFailure()
    expect(failing.controller.failure.value).toBeNull()
    expect(await failing.controller.retry()).toBe('ignored')
  })

  it('opens for every signed-in member at every width and ignores signed-out or invalid targets', async () => {
    for (const memberId of [OWNER, 'not-the-owner']) {
      const member = setup({ memberId: ref(memberId) })
      expect(member.controller.canOpen(`/book/${BOOK_A}`)).toBe(true)
      expect(member.controller.take(`/book/${BOOK_A}`)).toBe(true)
      await vi.waitFor(() => expect(member.controller.open.value).toBe(true))
      member.controller.requestClose('ui')
      member.controller.afterLeave()
    }

    const signedOut = setup({ memberId: ref(null) })
    expect(signedOut.controller.canOpen(`/book/${BOOK_A}`)).toBe(false)
    expect(signedOut.controller.take(`/book/${BOOK_A}`)).toBe(false)
    expect(signedOut.controller.preload(`/book/${BOOK_A}`)).toBe(false)
    expect(await signedOut.controller.openBook(`/book/${BOOK_A}`)).toBe('ignored')
    expect(signedOut.load).not.toHaveBeenCalled()

    const unsupported = setup()
    expect(unsupported.controller.canOpen(`/book/${BOOK_A}?foo=1`)).toBe(false)
    expect(await unsupported.controller.openBook(`/book/${BOOK_A}?foo=1`)).toBe('ignored')
    expect(unsupported.controller.canOpen('/book/not-a-key')).toBe(false)
    expect(unsupported.load).not.toHaveBeenCalled()

    // A different current path is no barrier: a direct Book address always opens in the shell's sheet.
    const elsewhere = setup()
    elsewhere.setCurrent(`/book/${BOOK_A}`)
    expect(elsewhere.controller.canOpen(`/book/${BOOK_B}`)).toBe(true)
    expect(await elsewhere.controller.openBook(`/book/${BOOK_B}`)).toBe('opened')
    expect(elsewhere.controller.request.value?.key).toBe(BOOK_B)

    // Not a Book address: ignored, the caller uses the router directly.
    const other = setup()
    expect(await other.controller.openBook('/author/abc')).toBe('ignored')
    expect(other.load).not.toHaveBeenCalled()

    // The invalid route host shows the missing-Book notice in the shell.
    const missing = setup()
    missing.controller.reportMissing('/book/not-a-key')
    expect(missing.controller.failure.value).toEqual({ kind: 'missing', href: '/book/not-a-key' })
    missing.controller.dismissFailure()
    expect(missing.controller.failure.value).toBeNull()
  })

  it('handles Link take/preload and warms the lazy sheet only for eligible destinations', async () => {
    const { controller, load } = setup()
    const trigger = document.createElement('a')
    expect(controller.preload(`/book/${BOOK_A}`)).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(controller.component.value).not.toBeNull()
    expect(controller.take(`/book/${BOOK_A}`, { origin: 'standard', trigger })).toBe(true)
    await vi.waitFor(() => expect(controller.open.value).toBe(true))
    expect(controller.request.value).toMatchObject({ origin: 'standard', trigger })

    const other = setup({ memberId: ref('another-member') })
    expect(other.controller.preload(`/book/${BOOK_B}`)).toBe(true)
    expect(other.controller.take(`/book/${BOOK_B}`, { origin: 'standard' })).toBe(true)
    await vi.waitFor(() => expect(other.controller.open.value).toBe(true))

    const off = setup({ memberId: ref(null) })
    expect(off.controller.preload(`/book/${BOOK_A}`)).toBe(false)
    expect(off.controller.take(`/book/${BOOK_A}`, { origin: 'standard' })).toBe(false)
    expect(off.load).not.toHaveBeenCalled()
  })

  it('disposes the sheet and invalidates pending completions on account change and shell loss', async () => {
    const memberId = ref<string | null>(OWNER)
    const { controller } = setup({ memberId })
    await controller.openBook(`/book/${BOOK_A}`)
    expect(controller.open.value).toBe(true)
    memberId.value = 'someone-else'
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')

    let finish!: (component: Component) => void
    const deferred = new Promise<Component>((resolve) => {
      finish = resolve
    })
    const load = vi.fn(() => deferred)
    const second = setup({ load })
    const opening = second.controller.openBook(`/book/${BOOK_A}`)
    second.controller.dispose()
    finish({} as Component)
    expect(await opening).toBe('ignored')
    expect(second.controller.open.value).toBe(false)
    expect(await second.controller.openBook(`/book/${BOOK_A}`)).toBe('ignored')
  })
})

describe('focus return after leave', () => {
  it('focuses the connected trigger with preventScroll, falls back to the stable heading and leaves another control alone', () => {
    document.body.innerHTML = '<main><h1 data-testid="library.title">Library</h1></main>'
    const heading = must(document.querySelector<HTMLElement>('h1'))
    const trigger = document.createElement('a')
    document.querySelector('main')?.append(trigger)
    const focus = vi.fn()
    trigger.focus = focus
    restoreBookFocus(trigger)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })

    // Trigger gone (virtualized/removed list): the stable page heading takes focus.
    trigger.remove()
    restoreBookFocus(trigger)
    expect(document.activeElement).toBe(heading)

    // Another active layer/control took focus: do not steal it.
    const button = document.createElement('button')
    document.querySelector('main')?.append(button)
    button.focus()
    expect(document.activeElement).toBe(button)
    const spy = vi.fn()
    trigger.remove()
    restoreBookFocus(trigger)
    expect(document.activeElement).toBe(button)
    expect(spy).not.toHaveBeenCalled()
    document.body.innerHTML = ''
  })

  it('skips a hidden or disabled trigger and falls back to the stable heading', () => {
    document.body.innerHTML = '<main><h1 data-testid="library.title">Library</h1></main>'
    const main = must(document.querySelector('main'))
    const heading = must(document.querySelector<HTMLElement>('h1'))
    const hidden = document.createElement('a')
    hidden.style.display = 'none'
    hidden.tabIndex = -1
    const hiddenFocus = vi.fn()
    hidden.focus = hiddenFocus
    main.append(hidden)
    restoreBookFocus(hidden)
    expect(hiddenFocus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(heading)
    expect(heading.tabIndex).toBe(-1)

    document.body.innerHTML = '<main><h1 data-testid="library.title">Library</h1></main>'
    const main2 = must(document.querySelector('main'))
    const heading2 = must(document.querySelector<HTMLElement>('h1'))
    const disabled = document.createElement('a')
    disabled.setAttribute('aria-disabled', 'true')
    main2.append(disabled)
    const disabledFocus = vi.fn()
    disabled.focus = disabledFocus
    restoreBookFocus(disabled)
    expect(disabledFocus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(heading2)
    document.body.innerHTML = ''
  })

  it('falls back to the heading when a paged-to trigger is hidden and the opener still holds focus', async () => {
    document.body.innerHTML = '<main><h1 data-testid="library.title">Library</h1></main>'
    const heading = must(document.querySelector<HTMLElement>('h1'))
    const triggerA = document.createElement('a')
    triggerA.href = `/book/${BOOK_A}`
    triggerA.tabIndex = -1
    const triggerB = document.createElement('a')
    triggerB.href = `/book/${BOOK_B}`
    triggerB.tabIndex = -1
    triggerB.style.display = 'none'
    document.body.append(triggerA, triggerB)
    const { controller } = setup({ restoreFocus: undefined, findTrigger: (key) => (key === BOOK_B ? triggerB : triggerA) })
    await controller.openBook(`/book/${BOOK_A}`, { trigger: triggerA, pager: { listId: 'list-1', keys: [BOOK_A, BOOK_B] } })
    controller.paginate(BOOK_B, [BOOK_A, BOOK_B])
    triggerA.focus()
    expect(document.activeElement).toBe(triggerA)
    controller.requestClose('ui')
    controller.afterLeave()
    expect(document.activeElement).toBe(heading)
    controller.dispose()
  })
})

describe('Book sheet host source contract', () => {
  const sheet = read('components/book/DetailSheet.vue')
  const host = read('composables/useBookDetail.ts')
  const tabs = read('layouts/tabs.vue')
  const link = read('components/book/Link.vue')
  const entry = read('components/library/EntryRow.vue')
  const body = read('components/book/DetailBody.vue')
  const config = readFileSync(join(web, 'nuxt.config.ts'), 'utf8')

  it('DetailSheet is the plain full UiSheet host with the book body keyed by request id', () => {
    expect(sheet).toContain('request: BookOpen')
    expect(sheet).toContain('open: boolean')
    expect(sheet).toContain("'update:open': [open: boolean]")
    expect(sheet).toContain('afterLeave: []')
    expect(sheet).toContain('replaceKey: [key: string]')
    expect(sheet).toContain('useOpenOnMount(')
    expect(sheet).toContain('testid="book.sheet"')
    expect(sheet).toContain('header-mode="fixed"')
    expect(sheet).toContain('size="full"')
    expect(sheet).toContain(':layer-href="current.href"')
    expect(sheet).toContain('data-testid="book.sheet.addToCollection"')
    expect(sheet).toContain('body?.openCollections()')
    expect(sheet).toContain('data-testid="book.options"')
    expect(sheet).toContain('body?.openOptions()')
    expect(sheet).toContain(':key="current.id"')
    expect(sheet).toContain(':page-key="current.key"')
    expect(sheet).toContain(':with-member="current.withMember ?? null"')
    expect(sheet).not.toContain('frame="sheet"')
    expect(sheet).toContain(':scroll-root="bodyEl"')
    expect(sheet).toContain(':layers-above="layersAbove"')
    expect(sheet).toContain('@replace-key="onReplaceKey"')
    expect(sheet).toContain('@removed="close"')
    expect(sheet).toContain('@after-leave="onAfterLeave"')
    expect(sheet).toContain('const bookDetail = useBookDetail()')
    expect(sheet).toContain('bookSheetOriginContext(currentPageContext(), searchStore.isOpen, searchStore)')
    expect(sheet).toContain('originContext: sheetOriginContext')
    expect(sheet).toContain("bookDetail?.markCloseReason('navigation')")
    expect(sheet).toContain("clone.removeAttribute('data-book-cover-key')")
    expect(sheet).toContain("clone.removeAttribute('data-book-flight-id')")
    // No competing history writer or heavy feature ownership in the host.
    for (const banned of ['regal', 'three', 'tresjs', 'chat', 'buddyRead', 'useBackDismiss', 'pushState', 'replaceState', 'router.push', 'router.replace']) {
      expect(sheet.toLowerCase(), banned).not.toContain(banned.toLowerCase())
    }
  })

  it('the shell controller is provided/injected once, lazily imports the sheet and opens for every signed-in member', () => {
    expect(host).toContain('provide(BOOK_DETAIL_KEY, controller)')
    expect(host).toContain('inject(BOOK_DETAIL_KEY, null)')
    expect(host).toContain("import('~/components/book/DetailSheet.vue')")
    expect(host).not.toMatch(/^import .*DetailSheet\.vue/m)
    expect(host).toContain('if (disposed || !memberId.value || !target || target.kind !== \'sheet\') return false')
    expect(host).not.toContain('bookSheetAllowed')
    expect(host).not.toContain('wideViewportForBookSheet')
    expect(host).not.toContain('isStandaloneBookPath')
    expect(host).not.toContain('useBookPresentation')
    expect(host).toContain('failure: readonly(failure)')
    expect(host).toContain('reportFailure(')
    expect(host).toContain('reportMissing(')
    expect(host).toContain('return \'failed\'')
    expect(host).toContain('stepBackToOrigin')
    expect(host).toContain('bookRoutePending')
    expect(host).toContain('phase: readonly(phaseRef)')
    expect(host).toContain("if (to.fullPath !== from.fullPath) {\n      pendingNavigation = { to, fromPath: from.fullPath }\n      controller.markCloseReason('navigation')")
    expect(host).toContain("else controller.markCloseReason('context')")
    expect(host).toContain('...(originValue !== undefined ? { originContext: originValue } : {})')
    expect(host).toContain("controller.clearCloseReason('navigation')")
    expect(host).toContain('navigationPending: () => pendingNavigation !== null')
    expect(host).toContain('let pendingNavigation: { to: unknown; fromPath: string } | null = null')
    expect(host).not.toContain('defineStore(')
    expect(host).not.toMatch(/from ['"](?:three|tresjs|@fabkho\/chat)/)
  })

  it('layouts/tabs.vue provides the host and renders the lazy sheet outside the page slot, never eagerly', () => {
    expect(tabs).toContain("import { provideBookDetail } from '~/composables/useBookDetail'")
    expect(tabs).toContain('const bookDetail = provideBookDetail()')
    expect(tabs).toContain("bookDetail.requestClose('tab')")
    expect(tabs).toMatch(/<component\s+:is="bookSheetComponent"[\s\S]*?:request="bookSheetRequest"[\s\S]*?:open="bookSheetOpen"[\s\S]*?@update:open="onBookSheetOpen"[\s\S]*?@after-leave="onBookSheetAfterLeave"[\s\S]*?@replace-key="onBookSheetReplaceKey"/)
    expect(tabs).not.toMatch(/^import .*components\/book\/DetailSheet/m)
    expect(tabs).not.toMatch(/from ['"]~(?:regal)?\/?.*regal/i)
    expect(tabs).not.toMatch(/from ['"](?:three|tresjs)/)
  })

  it('Link wraps UiPressLink with take/preload, forwards attrs and events, and never arms the page flight for a handled sheet', () => {
    expect(squash(link)).toContain(squash('<UiPressLink v-bind="$attrs" :data-book-cover-key="coverKey" :to="to" :take="take" :preload="preload" @press="onPress" @navigate="onNavigate">'))
    expect(link).toContain('controller.take(to, { origin: props.origin, trigger: link })')
    expect(link).toContain('controller.preload(to)')
    expect(link).toContain("defineOptions({ inheritAttrs: false })")
    expect(link).toContain('if (!props.flight || handled()) return')
    expect(link).toContain("emit('press', link)")
    expect(link).toContain("emit('navigate', link)")
    expect(link).not.toContain('@click.prevent')
    expect(link).not.toContain('navigateTo(')
  })

  it('EntryRow uses the Book link on the first Library path and keeps the author part and data prefetch', () => {
    expect(entry).toContain('<BookLink')
    expect(entry).toContain('origin="standard"')
    expect(entry).toContain('data-testid="library.entry"')
    expect(entry).toContain('@press="books.prefetch(entry.book.id)"')
    expect(entry).toContain(':data-press-to="authorKey ?')
    expect(entry).not.toContain('<UiPressLink')
    expect(entry).not.toContain('flightOf(')
  })

  it('DetailBody pipes layersAbove to the content and uses a subordinate heading in the sheet only', () => {
    expect(body).toContain('layersAbove?: Readonly<Ref<boolean>>')
    expect(body).toContain('layersAbove: props.layersAbove')
    expect(body).toContain("const headingTag = 'h2'")
    expect(body).not.toContain("frame === 'page'")
    expect(body).not.toContain('frame: \'sheet\' | \'page\'')
    expect(squash(body)).toContain(squash('<component :is="headingTag"'))
  })

  it('the runtime config has no Book sheet rollout flag and keeps the owner identity for other owner features', () => {
    expect(config).toContain('shelfOwnerId:')
    expect(config).not.toContain('NUXT_PUBLIC_BOOK_SHEET')
    expect(config).not.toContain('bookSheet:')
  })
})
