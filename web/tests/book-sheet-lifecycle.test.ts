// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isReadonly, nextTick, ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'
import { restoreBookFocus, type BookOpen } from '../app/utils/bookSheet'
import { createScannerLookup } from '../app/utils/scannerLookup'
import { openManualBook } from '../app/utils/manualSubmit'
import type { ShelfRowBookHandle } from '../app/utils/shelfRowBridge'

/**
 * Sol review lifecycle fixes: a cold lazy Book open belongs to the route/layer it
 * started on (Search closing via Back/Escape, tab/route switch), the scanner's ISBN
 * lookup aborts and its post-nextTick handoff is stale-guarded on every close/unmount
 * path, the exposed request keeps the R2 shelf handle/tuple identity (shallow
 * readonly), focus returns without scrolling a nonzero list, and Manual submit
 * consumes the form before opening the created Book.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const BOOK_A = '11111111-1111-4111-8111-111111111111'
const OWNER = '44444444-4444-4444-8444-444444444444'
const ISBN = '9780000000002'

function resolveTarget(to: unknown) {
  const url = new URL(typeof to === 'string' ? to : ((to as { path?: string })?.path ?? '/'), 'http://app.test')
  const query: Record<string, unknown> = {}
  for (const [key, value] of url.searchParams) query[key] = value
  return { path: url.pathname, query, fullPath: `${url.pathname}${url.search}` }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(overrides: Partial<BookDetailControllerOptions> = {}) {
  const memberId = overrides.memberId ?? ref<string | null>(OWNER)
  const navigations: string[] = []
  let current = '/library'
  let currentFull = '/library'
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
    load,
    navigations,
    restored,
    setCurrent(path: string) {
      current = path
      currentFull = path
    },
  }
}

describe('N1 cold lazy-open lifecycle', () => {
  it('drops a delayed lazy-open completion after the route/tab changed while loading', async () => {
    const page = deferred<Component>()
    const { controller, navigations, setCurrent } = setup({ load: vi.fn(() => page.promise) })
    const opening = controller.openBook(`/book/${BOOK_A}`)
    expect(controller.phase.value).toBe('loading')
    expect(controller.open.value).toBe(false)
    setCurrent('/home')
    page.resolve({} as Component)
    expect(await opening).toBe('ignored')
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')
    expect(navigations).toEqual([])
  })

  it('does not fall back to the page when a delayed import fails after the route/tab changed', async () => {
    const page = deferred<Component>()
    const { controller, navigations, setCurrent } = setup({ load: vi.fn(() => page.promise) })
    const opening = controller.openBook(`/book/${BOOK_A}`)
    setCurrent('/home')
    page.reject(new Error('chunk failed'))
    expect(await opening).toBe('ignored')
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')
    expect(navigations).toEqual([])
  })

  it('cancels a delayed lazy-open when Search closes (Back/Escape) while loading, success and failed import', async () => {
    let layer = 'search'
    const successPage = deferred<Component>()
    const success = setup({ load: vi.fn(() => successPage.promise), originContext: () => layer })
    const opening = success.controller.openBook(`/book/${BOOK_A}`, { origin: 'standard' })
    expect(success.controller.phase.value).toBe('loading')
    layer = 'page' // Search closed via Back/Escape while the cold chunk is still loading.
    successPage.resolve({} as Component)
    expect(await opening).toBe('ignored')
    expect(success.controller.open.value).toBe(false)
    expect(success.controller.request.value).toBeNull()
    expect(success.controller.phase.value).toBe('idle')
    expect(success.navigations).toEqual([])

    layer = 'search'
    const failedPage = deferred<Component>()
    const failed = setup({ load: vi.fn(() => failedPage.promise), originContext: () => layer })
    const failing = failed.controller.openBook(`/book/${BOOK_A}`, { origin: 'standard' })
    layer = 'page'
    failedPage.reject(new Error('chunk failed'))
    expect(await failing).toBe('ignored')
    expect(failed.controller.open.value).toBe(false)
    expect(failed.controller.request.value).toBeNull()
    expect(failed.controller.phase.value).toBe('idle')
    expect(failed.navigations).toEqual([])
  })

  it('cancels a pending activation on requestClose before its next tick too', async () => {
    const page = deferred<Component>()
    const { controller, navigations } = setup({ load: vi.fn(() => page.promise) })
    const opening = controller.openBook(`/book/${BOOK_A}`)
    controller.requestClose('escape')
    page.resolve({} as Component)
    expect(await opening).toBe('ignored')
    expect(controller.open.value).toBe(false)
    expect(controller.request.value).toBeNull()
    expect(controller.phase.value).toBe('idle')
    expect(navigations).toEqual([])
  })
})

describe('N1 shallow readonly request contract', () => {
  it('exposes the original R2 shelf handle and coordinate tuple identity', async () => {
    const corners: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
    const position: [number, number, number] = [1, 2, 3]
    const cameraPosition: [number, number, number] = [0, 0, 5]
    const measure = () => null
    const handle = {
      kind: 'shelf-row',
      bookId: BOOK_A,
      origin: 'reads',
      provenance: 'verified',
      trigger: 'pointer',
      activation: 'canvas',
      initial: {
        bookId: BOOK_A,
        face: 'front',
        rect: { left: 0, top: 0, width: 10, height: 20 },
        clip: null,
        corners: { front: corners, back: corners, spine: corners, fore: corners, head: corners, tail: corners },
        pose: { position, quaternion: [0, 0, 0, 1], thickness: 1, height: 2, depth: 3 },
        camera: { fov: 40, aspect: 1, position: cameraPosition, quaternion: [0, 0, 0, 1], viewOffset: null },
        canvas: { rect: { left: 0, top: 0, width: 10, height: 10 }, cssWidth: 10, cssHeight: 10, pixelRatio: 2 },
        time: 1,
      },
      measure,
      hold: () => false,
      release: () => undefined,
      onInvalidate: () => () => undefined,
    } as unknown as ShelfRowBookHandle
    const trigger = document.createElement('a')
    const { controller } = setup()
    expect(await controller.openBook(`/book/${BOOK_A}`, { origin: 'standard', trigger, shelf: handle })).toBe('opened')
    expect(controller.request.value!.shelf).toBe(handle)
    expect(controller.request.value!.trigger).toBe(trigger)
    expect(controller.request.value!.shelf!.measure).toBe(measure)
    expect(controller.request.value!.shelf!.initial!.camera.position).toBe(cameraPosition)
    expect(controller.request.value!.shelf!.initial!.corners.front).toBe(corners)
    expect(isReadonly(handle)).toBe(false)
    expect(isReadonly(controller.request.value!.shelf)).toBe(false)
    expect(isReadonly(controller.request)).toBe(true)
  })
})

describe('N2 scanner lookup cancellation', () => {
  it('aborts the pending lookup and ignores its late hit when closed before the answer arrives', async () => {
    const gate = deferred<{ key: string } | null>()
    let signal: AbortSignal | undefined
    const dismiss = vi.fn()
    const deliver = vi.fn()
    const lookups = createScannerLookup()
    const run = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: (_isbn, lookupSignal) => {
        signal = lookupSignal
        return gate.promise
      },
      active: () => true,
      dismiss,
      afterClose: async () => undefined,
      deliver,
    })
    lookups.cancel() // the scanner's close() while the lookup is in flight
    expect(signal?.aborted).toBe(true)
    gate.resolve({ key: BOOK_A })
    expect(await run).toBe('stale')
    expect(dismiss).not.toHaveBeenCalled()
    expect(deliver).not.toHaveBeenCalled()
  })

  it('aborts and invalidates a pending lookup on unmount', async () => {
    const gate = deferred<{ key: string } | null>()
    let signal: AbortSignal | undefined
    const deliver = vi.fn()
    const lookups = createScannerLookup()
    const run = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: (_isbn, lookupSignal) => {
        signal = lookupSignal
        return gate.promise
      },
      active: () => !lookups.disposed,
      dismiss: () => undefined,
      afterClose: async () => undefined,
      deliver,
    })
    lookups.dispose() // the component unmounts while the search is in flight
    expect(signal?.aborted).toBe(true)
    expect(lookups.disposed).toBe(true)
    gate.resolve({ key: BOOK_A })
    expect(await run).toBe('stale')
    expect(deliver).not.toHaveBeenCalled()
  })

  it('guards the post-nextTick hit handoff when Search/tab closes after the scanner closed', async () => {
    const afterClose = deferred<void>()
    let afterCloseStarted = false
    let active = true
    const deliver = vi.fn()
    const lookups = createScannerLookup()
    const run = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: async () => ({ key: BOOK_A }),
      active: () => active,
      dismiss: () => lookups.cancel(), // scanner close() + camera stop, then await nextTick()
      afterClose: () => {
        afterCloseStarted = true
        return afterClose.promise
      },
      deliver,
    })
    await vi.waitFor(() => expect(afterCloseStarted).toBe(true))
    expect(deliver).not.toHaveBeenCalled()
    active = false // Search closed via Back/Escape while the close rendered.
    afterClose.resolve()
    expect(await run).toBe('stale')
    expect(deliver).not.toHaveBeenCalled()
  })

  it('guards a late miss against overwriting a later query and invalidates on route/tab change', async () => {
    const afterClose = deferred<void>()
    let afterCloseStarted = false
    const query = ref('later query')
    const lookups = createScannerLookup()
    const run = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: async () => null,
      active: () => true,
      dismiss: () => lookups.cancel(),
      afterClose: () => {
        afterCloseStarted = true
        return afterClose.promise
      },
      deliver: () => {
        query.value = ISBN
      },
    })
    await vi.waitFor(() => expect(afterCloseStarted).toBe(true))
    // A route/tab change cancels the pending handoff before it reaches the app.
    lookups.cancel()
    afterClose.resolve()
    expect(await run).toBe('stale')
    expect(query.value).toBe('later query')
  })

  it('delivers once after the scanner close and next tick when nothing cancelled it', async () => {
    const log: string[] = []
    const lookups = createScannerLookup()
    const run = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: async () => ({ key: BOOK_A }),
      active: () => true,
      dismiss: () => {
        log.push('close')
        lookups.cancel()
      },
      afterClose: async () => {
        log.push('nextTick')
      },
      deliver: (hit) => {
        log.push(`deliver:${hit?.key}`)
      },
    })
    expect(await run).toBe('delivered')
    expect(log).toEqual(['close', 'nextTick', `deliver:${BOOK_A}`])
  })

  it('cancels an earlier lookup when another scan starts; the stale first result is ignored', async () => {
    const firstGate = deferred<{ key: string } | null>()
    let firstSignal: AbortSignal | undefined
    const delivered: (string | null)[] = []
    const lookups = createScannerLookup()
    const runOne = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: (_isbn, signal) => {
        firstSignal = signal
        return firstGate.promise
      },
      active: () => true,
      dismiss: () => undefined,
      afterClose: async () => undefined,
      deliver: (hit) => delivered.push(hit?.key ?? null),
    })
    const runTwo = lookups.run({
      isbn13: ISBN,
      online: true,
      lookup: async () => null,
      active: () => true,
      dismiss: () => undefined,
      afterClose: async () => undefined,
      deliver: (hit) => delivered.push(hit?.key ?? 'miss'),
    })
    expect(await runTwo).toBe('delivered')
    expect(firstSignal?.aborted).toBe(true)
    firstGate.resolve({ key: BOOK_A })
    expect(await runOne).toBe('stale')
    expect(delivered).toEqual(['miss'])
  })
})

describe('scroll and focus restoration', () => {
  it('returns focus to the row then the heading without touching a nonzero scroll position', () => {
    document.body.innerHTML = '<main><h1 data-testid="library.title">Library</h1><div data-list></div></main>'
    const list = document.querySelector<HTMLElement>('[data-list]')!
    const heading = document.querySelector<HTMLElement>('h1')!
    Object.defineProperty(list, 'scrollTop', { value: 180, writable: true, configurable: true })
    const row = document.createElement('button')
    row.dataset.testid = 'search.result'
    list.append(row)
    row.focus()
    expect(document.activeElement).toBe(row)
    restoreBookFocus(row)
    expect(document.activeElement).toBe(row)
    expect(list.scrollTop).toBe(180)
    row.remove()
    restoreBookFocus(row)
    expect(document.activeElement).toBe(heading)
    expect(heading.getAttribute('tabindex')).toBe('-1')
    expect(list.scrollTop).toBe(180)
    document.body.innerHTML = ''
  })
})

  it('retries focus return once after the leaving sheet DOM is gone (WebKit Back leaves focus on the sheet)', async () => {
    document.body.innerHTML = ''
    const trigger = document.createElement('a')
    trigger.href = '#'
    document.body.append(trigger)
    const sheet = document.createElement('div')
    const sheetButton = document.createElement('button')
    sheet.append(sheetButton)
    document.body.append(sheet)
    sheetButton.focus()
    expect(document.activeElement).toBe(sheetButton)
    const { controller } = setup({ restoreFocus: undefined })
    expect(await controller.openBook(`/book/${BOOK_A}`, { trigger })).toBe('opened')
    sheetButton.focus()
    controller.requestClose('escape')
    controller.afterLeave()
    // The sheet still owns focus synchronously; once Vue removes it the body is focused.
    expect(document.activeElement).toBe(sheetButton)
    sheet.remove()
    expect(document.activeElement).toBe(document.body)
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    document.body.innerHTML = ''
  })

describe('Manual submit event order', () => {
  it('waits for the add before opening the created Book and never pushes the legacy route with a controller', async () => {
    const gate = deferred<{ book: { id: string } } | null>()
    const log: string[] = []
    const open = vi.fn(async (to: string) => {
      log.push(`open:${to}`)
      return 'opened'
    })
    const navigate = vi.fn(async (to: string) => {
      log.push(`navigate:${to}`)
    })
    const run = openManualBook(
      async () => {
        log.push('submit')
        const entry = await gate.promise
        log.push('submitted')
        return entry
      },
      { open, navigate },
    )
    expect(log).toEqual(['submit'])
    expect(open).not.toHaveBeenCalled()
    gate.resolve({ book: { id: BOOK_A } })
    expect(await run).toBe('opened')
    expect(log).toEqual(['submit', 'submitted', `open:/book/${BOOK_A}`])
    expect(navigate).not.toHaveBeenCalled()
  })

  it('opens nothing on a refused/null add and uses the legacy router push only without a controller', async () => {
    const open = vi.fn()
    const navigate = vi.fn(async () => undefined)
    expect(await openManualBook(async () => null, { open, navigate })).toBeNull()
    expect(open).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(await openManualBook(async () => ({ book: { id: BOOK_A } }), { navigate })).toBeUndefined()
    expect(navigate).toHaveBeenCalledWith(`/book/${BOOK_A}`)
  })
})

describe('N1/N2 lifecycle source wiring', () => {
  const host = read('composables/useBookDetail.ts')
  const scanner = read('components/shell/BarcodeScanner.vue')
  const manual = read('components/book/ManualSheet.vue')

  it('the shell binds pending opens to route plus Search open layer and cancels on change', () => {
    expect(host).toContain('request: shallowReadonly(request)')
    expect(host).toContain('const search = useSearchStore()')
    expect(host).toContain('originContext')
    expect(host).toContain('${route.fullPath}|${search.isOpen ?')
    expect(host).toContain("if (!controller.open.value) controller.requestClose('context')")
    expect(host).toContain("if (stale()) return 'ignored'")
    expect(host).toContain('const origin = originContext()')
  })

  it('the scanner aborts on close/unmount/route/visibility and guards post-nextTick handoff', () => {
    const found = scanner.slice(scanner.indexOf('async function found'), scanner.indexOf('const scanner = useBarcodeScanner'))
    const success = found.slice(found.indexOf('// Close the scanner'))
    expect(success.indexOf('close()')).toBeGreaterThan(-1)
    expect(success.indexOf('scanner.stop()')).toBeGreaterThan(success.indexOf('close()'))
    expect(success.indexOf('await nextTick()')).toBeGreaterThan(success.indexOf('scanner.stop()'))
    expect(found).toContain('lookups.run(')
    expect(found).toContain('active: () => search.isOpen')
    expect(success.indexOf('detail.openBook(to')).toBeGreaterThan(success.indexOf('await nextTick()'))
    expect(scanner).toContain('lookups.cancel()')
    expect(scanner).toContain('lookups.abort()')
    expect(scanner).toContain('lookups.dispose()')
    expect(scanner).toContain('else lookups.cancel()')
  })

  it('ManualSheet hands off through the pure helper with controller precedence and router fallback', () => {
    expect(manual).toContain("import { openManualBook } from '~/utils/manualSubmit'")
    expect(manual).toContain('await openManualBook(() => manual.submit(), {')
    expect(manual).toContain('open: detail ? (to) => detail.openBook(to) : undefined')
    expect(manual).toContain('navigate: (to) => router.push(to)')
    expect(manual.match(/manual\.submit\(\)/g)).toHaveLength(1)
  })
})
