/**
 * The Book detail sheet host (docs/plans/book-detail-sheet-implementation.md, N1 host; Address, Back and focus): one shell-scoped controller provided by layouts/tabs.vue and one lazy BookDetailSheet mounted outside the page slot. No DOM handles in Pinia, serialized Nuxt state, URL or history; the UI base's UiSheet owns the layer, the address marker (`layerHref`) and history.
 *
 * The factory (`createBookDetailController`) is framework-light so tests/book-sheet-host.test.ts drives the state machine and failures in Vitest; `provideBookDetail()` wires Nuxt's router, session and the `/book/<key>` route hand-off.
 *
 * Every signed-in member opens a Book in the sheet, at every width. One operation owns a request: stale lazy-import or open completions are invalidated by token/id. A different Book gets a fresh request (and body); an edition change replaces the address of the same request. The request and body stay mounted until the sheet emits `afterLeave`. A failed lazy import stays in the shell as a recoverable error with Retry (never a fallback page).
 */
import {
  computed,
  nextTick,
  onScopeDispose,
  provide,
  readonly,
  shallowReadonly,
  ref,
  shallowRef,
  watch,
  inject,
  type Component,
  type InjectionKey,
  type Ref,
} from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { bookRoutePending, clearBookRoutePending, shiftBookRoute } from '~/composables/useBookRouteHost'
import {
  bookOpenHref,
  canFocusBookTrigger,
  newBookRequestId,
  parseBookTarget,
  restoreBookFocus,
  type BookOpen,
  type BookOpenContext,
  type BookPagerContext,
  type BookOpenResult,
  type BookSheetFailure,
  type BookSheetPhase,
} from '~/utils/bookSheet'
import { mergePagerKeys, findBookPagerCover, findBookPagerTrigger, findCoverForTrigger, sanitizePagerKeys } from '~/utils/bookSheetPager'
import { captureCoverSource, type CapturedCoverSource } from '~/utils/bookSheetCover'
import { bookSheetOriginContext, closeReasonBlocksMorph, mergeCloseReason } from '~/utils/bookSheetCloseTarget'
import { takeBookSheetTrigger } from '~/utils/bookSheetTrigger'
import {
  clearBookNotesReturn,
  isKeptNotesPath,
  peekBookNotesReturn,
  takeBookNotesReturn,
  trimBookNotesPath,
} from '~/utils/bookNotesReturn'

export type ResolvedBookRoute = {
  path: string
  query: Record<string, unknown>
  fullPath: string
}

export type BookDetailControllerOptions = {
  /** The app router's resolution: path, query and fullPath of a destination. */
  resolve: (to: RouteLocationRaw) => ResolvedBookRoute
  /** The router's current path and fullPath (the page stays on the origin route under the Book layer). */
  currentPath: () => string
  currentFullPath: () => string
  /** The signed-in member's id (reactive; account changes dispose the sheet). */
  memberId: Readonly<Ref<string | null>>
  /** The lazy sheet chunk loader (default: dynamic import of components/book/DetailSheet.vue). */
  load?: () => Promise<Component>
  /** Fresh session-local request ids (injectable for tests). */
  id?: () => string
  /** Focus return after a leave completes (injectable for tests). */
  restoreFocus?: (request: BookOpen) => void
  /** Finds the active Book's row link on the origin page when a paged sheet switches (default: utils/bookSheetPager). */
  findTrigger?: (key: string, fallback: HTMLElement | null) => HTMLElement | null
  /** Originating route/layer/context of an activation (default: currentFullPath). Any change invalidates a pending open. */
  originContext?: () => unknown
  /** Activation-staleness context (defaults to originContext): Search result changes do not cancel an open, only morph eligibility. */
  activationContext?: () => unknown
  /** Whether a real router navigation is currently pending (a cold activation opened mid-navigation still closes as navigation). */
  navigationPending?: () => boolean
}

export type BookDetailController = {
  /** The lazily loaded sheet component (null until first prewarm/open). */
  component: Readonly<Ref<Component | null>>
  /** The current/last request; kept until afterLeave completes. */
  request: Readonly<Ref<BookOpen | null>>
  /** Whether the sheet is logically open (logical close is immediate; visual release follows afterLeave). */
  open: Readonly<Ref<boolean>>
  /** Read-only lifecycle phase of the host. */
  phase: Readonly<Ref<BookSheetPhase>>
  /** Read-only recoverable failure shown in the shell when the sheet chunk failed or a Book address is missing. */
  failure: Readonly<Ref<BookSheetFailure | null>>
  /** Whether `to` is an eligible Book address for this signed-in member (valid key, supported query). */
  canOpen: (to: RouteLocationRaw, context?: BookOpenContext) => boolean
  /** PressLink handled hook: true when the sheet took the activation, false for ordinary navigation. */
  take: (to: RouteLocationRaw, context?: BookOpenContext) => boolean
  /** PressLink preload hook: true for an eligible Book (warms the lazy sheet instead of preloading the page). */
  preload: (to: RouteLocationRaw, context?: BookOpenContext) => boolean
  /** Opens the sheet; a failed lazy chunk reports a recoverable failure in the shell (no page fallback). */
  openBook: (to: RouteLocationRaw, context?: BookOpenContext) => Promise<BookOpenResult>
  /** Tries the failed open again with its original target/context. */
  retry: () => Promise<BookOpenResult>
  /** Shows the missing-Book notice for an invalid/unsupported Book address. */
  reportMissing: (href?: string) => void
  /** Dismisses the current failure notice. */
  dismissFailure: () => void
  /** Idempotent close request (✕, Escape, scrim, Back, successful remove). */
  requestClose: (reason?: string) => void
  /** Records why the open sheet will close (navigation/tab/context force the leaf close) without closing it yet. */
  markCloseReason: (reason: string) => void
  /** Clears a previously marked close reason when that navigation was cancelled or failed and the sheet stayed open. */
  clearCloseReason: (reason: string) => void
  /** Replaces the current request's address (edition change), same request id, marker/depth preserved by the base. */
  replaceKey: (key: string) => void
  /** Switches the active Book of an open paged sheet (fresh request id/body, same layer/address replace, focus row kept). */
  paginate: (key: string, keys?: readonly string[]) => void
  /** Called by the host sheet when it emits update:open (false = close). */
  updateOpen: (open: boolean) => void
  /** Called by the host sheet after Leave has completed. */
  afterLeave: () => void
  /** Release the controller on shell loss; pending completions are ignored. */
  dispose: () => void
}

export function createBookDetailController(options: BookDetailControllerOptions): BookDetailController {
  const component = shallowRef<Component | null>(null)
  const request = shallowRef<BookOpen | null>(null)
  const open = ref(false)
  const phaseRef = ref<BookSheetPhase>('idle')
  const failure = ref<BookSheetFailure | null>(null)
  const memberId = options.memberId
  const load = options.load ?? (() => import('~/components/book/DetailSheet.vue').then((module) => module.default))
  const idOf = options.id ?? newBookRequestId
  let failureRetry: (() => Promise<BookOpenResult>) | null = null

  let disposed = false
  let operation = 0
  let sheetLoad: Promise<Component> | null = null

  const restoreFocus =
    options.restoreFocus ??
    ((closed: BookOpen) => {
      const restore = () => {
        // The base layer hands focus back to the opener first; after paging, hand it on to the active Book's row.
        const active = typeof document === 'undefined' ? null : document.activeElement
        const origin = closed.pager?.originTrigger ?? null
        const onOrigin = active instanceof HTMLElement && origin instanceof HTMLElement && (active === origin || origin.contains(active) || active.contains(origin))
        const target = closed.trigger
        if (onOrigin) {
          if (canFocusBookTrigger(target)) {
            if (target !== active) target.focus({ preventScroll: true })
            return
          }
          // A focusable row in an open dialog (Search results) stays put; otherwise fall back to the heading.
          if (active instanceof HTMLElement && canFocusBookTrigger(active) && active.closest('[role="dialog"]')) return
          restoreBookFocus(target, undefined, true)
          return
        }
        restoreBookFocus(target)
      }
      restore()
      // The leaving sheet's panel can still own focus when afterLeave fires; retry once after
      // Vue removes it, when a still-free focus (body) can go back to the row or page heading.
      void nextTick(() => {
        if (disposed || open.value || request.value || phaseRef.value !== 'idle') return
        restore()
      })
    })
  const originContext = options.originContext ?? (() => options.currentFullPath())
  const activationContext = options.activationContext ?? originContext
  /** Invalidate every pending completion (close during load, account change, dispose). */
  function invalidate() {
    operation++
  }

  function reset(): void {
    invalidate()
    request.value = null
    open.value = false
    phaseRef.value = 'idle'
    failure.value = null
    failureRetry = null
  }

  function loadSheet(): Promise<Component> {
    if (component.value) return Promise.resolve(component.value)
    if (!sheetLoad) {
      sheetLoad = load()
        .then((loaded) => {
          if (disposed) return loaded
          component.value = loaded
          return loaded
        })
        .catch((error) => {
          // Let a later, separate activation or Retry try again.
          sheetLoad = null
          throw error
        })
    }
    return sheetLoad
  }

  function prewarm(): void {
    if (disposed || component.value) return
    void loadSheet().catch(() => undefined)
  }

  function targetOf(to: RouteLocationRaw) {
    const resolved = options.resolve(to)
    return { resolved, target: parseBookTarget(resolved.path, resolved.query) }
  }

  /** Whether the current environment allows the sheet for a resolved Book target (pure check, tap-time). */
  function eligible(target: ReturnType<typeof parseBookTarget>): boolean {
    if (disposed || !memberId.value || !target || target.kind !== 'sheet') return false
    return true
  }

  function canOpen(to: RouteLocationRaw, _context: BookOpenContext = {}): boolean {
    const { target } = targetOf(to)
    return eligible(target)
  }

  function reportFailure(next: BookSheetFailure, retry?: () => Promise<BookOpenResult>): void {
    failure.value = next
    failureRetry = retry ?? null
  }

  function reportMissing(href?: string): void {
    if (disposed) return
    reportFailure({ kind: 'missing', ...(href ? { href } : {}) })
  }

  function dismissFailure(): void {
    failure.value = null
    failureRetry = null
  }

  async function retry(): Promise<BookOpenResult> {
    if (disposed || !failure.value) return 'ignored'
    const run = failureRetry
    dismissFailure()
    if (!run) return 'ignored'
    return run()
  }

  async function openBook(to: RouteLocationRaw, context: BookOpenContext = {}): Promise<BookOpenResult> {
    if (disposed) return 'ignored'
    const { target } = targetOf(to)
    if (!target || target.kind === 'other') return 'ignored'
    if (!eligible(target)) return 'ignored'
    // target is narrowed to a sheet target by eligible().
    const sheetTarget = target as Extract<typeof target, { kind: 'sheet' }>
    if (open.value && request.value && request.value.href === sheetTarget.href) return 'ignored'
    dismissFailure()

    const token = ++operation
    const activation = activationContext()
    const origin = originContext()
    const id = idOf()
    phaseRef.value = component.value ? 'opening' : 'loading'
    /** A close, route/tab change or layer/context change makes this pending activation stale before it opens. */
    const stale = () => {
      if (token !== operation || disposed) return true
      if (activationContext() === activation) return false
      invalidate()
      phaseRef.value = open.value && request.value ? 'open' : 'idle'
      return true
    }
    let loaded: Component
    try {
      loaded = await loadSheet()
    } catch {
      if (stale()) return 'ignored'
      phaseRef.value = 'idle'
      reportFailure(
        { kind: 'chunk', key: sheetTarget.key, href: sheetTarget.href, ...(sheetTarget.withMember ? { withMember: sheetTarget.withMember } : {}) },
        () => openBook(to, context),
      )
      return 'failed'
    }
    if (stale()) return 'ignored'
    // Conditions may have changed while the chunk loaded (account change invalidated the token above).
    if (!eligible(target)) {
      phaseRef.value = 'idle'
      return 'ignored'
    }
    if (!loaded) {
      phaseRef.value = 'idle'
      reportFailure(
        { kind: 'chunk', key: sheetTarget.key, href: sheetTarget.href, ...(sheetTarget.withMember ? { withMember: sheetTarget.withMember } : {}) },
        () => openBook(to, context),
      )
      return 'failed'
    }
    const captured = context.trigger ? takeBookSheetTrigger(context.trigger) : null
    const pagerContext: BookPagerContext | undefined = context.pager ?? captured?.pager
    const cover = context.cover ?? captured?.cover
    const pager = pagerContext
      ? { ...pagerContext, keys: sanitizePagerKeys(pagerContext.keys), originTrigger: context.trigger ?? null }
      : undefined
    const originValue = typeof origin === 'string' ? origin : origin == null ? undefined : String(origin)
    const next: BookOpen = {
      id,
      key: sheetTarget.key,
      withMember: sheetTarget.withMember,
      href: sheetTarget.href,
      origin: context.origin ?? 'standard',
      trigger: context.trigger ?? null,
      shelf: context.shelf,
      restore: context.restore,
      ...(originValue !== undefined ? { originContext: originValue } : {}),
      ...(options.navigationPending?.() ? { closeReason: 'navigation' } : {}),
      ...(pager ? { pager } : {}),
      ...(cover ? { cover } : {}),
    }
    request.value = next
    open.value = true
    phaseRef.value = 'opening'
    await nextTick()
    if (token !== operation || disposed) return 'ignored'
    if (activationContext() !== activation) {
      if (request.value?.id === id) {
        invalidate()
        request.value = null
        open.value = false
        phaseRef.value = 'idle'
      }
      return 'ignored'
    }
    if (open.value && request.value?.id === id) phaseRef.value = 'open'
    return phaseRef.value === 'open' ? 'opened' : 'ignored'
  }

  function take(to: RouteLocationRaw, context: BookOpenContext = {}): boolean {
    if (!canOpen(to, context)) return false
    void openBook(to, context).catch(() => undefined)
    return true
  }

  function preload(to: RouteLocationRaw, context: BookOpenContext = {}): boolean {
    if (!canOpen(to, context)) return false
    prewarm()
    return true
  }

  function markCloseReason(reason: string): void {
    if (disposed) return
    const current = request.value
    if (!current) return
    const next = mergeCloseReason(current.closeReason, reason)
    if (next !== current.closeReason) request.value = { ...current, closeReason: next }
  }

  function clearCloseReason(reason: string): void {
    if (disposed || !open.value) return
    const current = request.value
    if (!current || current.closeReason !== reason) return
    request.value = { ...current, closeReason: undefined }
  }

  function requestClose(reason?: string): void {
    if (disposed) return
    const closeReason = reason ?? 'ui'
    if (!open.value) {
      // Pending before the sheet mounted (lazy chunk still loading or before its next tick): cancel it.
      if (!request.value && phaseRef.value !== 'idle') {
        invalidate()
        phaseRef.value = 'idle'
      }
      return
    }
    if (!request.value) {
      open.value = false
      phaseRef.value = 'idle'
      return
    }
    markCloseReason(closeReason)
    open.value = false
    phaseRef.value = 'closing'
  }
  function updateOpen(value: boolean): void {
    if (!value) requestClose('ui')
  }

  function replaceKey(key: string): void {
    if (disposed) return
    const current = request.value
    if (!current || !open.value) return
    if (key === current.key) return
    const target = parseBookTarget(`/book/${key}`, {})
    if (target.kind !== 'sheet') return
    request.value = {
      ...current,
      key: target.key,
      href: bookOpenHref(target.key, current.withMember),
      cover: undefined,
      returnCover: undefined,
      closeReason: closeReasonBlocksMorph(current.closeReason) ? current.closeReason : undefined,
    }
  }

  /** Switches an open paged sheet to another Book of its list: fresh request id/body, same layer and address replace. */
  function paginate(key: string, keys?: readonly string[]): void {
    if (disposed) return
    const current = request.value
    if (!current || !open.value) return
    if (key === current.key) return
    const target = parseBookTarget(`/book/${key}`, {})
    if (target.kind !== 'sheet') return
    const merged = current.pager ? mergePagerKeys(current.pager.keys, keys ?? []) : sanitizePagerKeys(keys ?? [])
    const pager = current.pager ? { ...current.pager, keys: merged.length ? merged : current.pager.keys } : undefined
    const fallback = pager?.originTrigger ?? current.trigger ?? null
    let found: HTMLElement | null
    let returnCover: CapturedCoverSource | undefined
    if (options.findTrigger) {
      found = options.findTrigger(target.key, fallback)
      if (found) {
        const cover = findCoverForTrigger(found)
        const captured = cover ? captureCoverSource(cover) : null
        if (captured) returnCover = captured
      }
    } else {
      const hit = findBookPagerCover(target.key, undefined, fallback, current.originContext)
      found = hit?.trigger ?? findBookPagerTrigger(target.key, undefined, fallback, current.originContext)
      const captured = hit ? captureCoverSource(hit.cover) : null
      if (captured) returnCover = captured
    }
    const contextValue = originContext()
    const originText = current.originContext ?? (typeof contextValue === 'string' ? contextValue : contextValue == null ? undefined : String(contextValue))
    clearBookNotesReturn()
    operation++
    request.value = {
      ...current,
      id: idOf(),
      key: target.key,
      href: bookOpenHref(target.key, current.withMember),
      trigger: found ?? fallback,
      restore: undefined,
      cover: undefined,
      returnCover,
      closeReason: closeReasonBlocksMorph(current.closeReason) ? current.closeReason : undefined,
      ...(originText !== undefined ? { originContext: originText } : {}),
      ...(pager ? { pager: { ...pager, originTrigger: fallback } } : {}),
    }
    if (open.value) phaseRef.value = 'open'
  }

  function afterLeave(): void {
    if (disposed || open.value) return
    const closed = request.value
    request.value = null
    phaseRef.value = 'idle'
    if (closed) restoreFocus(closed)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    reset()
  }

  watch(
    memberId,
    (next, before) => {
      if (next !== before) reset()
    },
    { flush: 'sync' },
  )

  return {
    component: readonly(component),
    request: shallowReadonly(request),
    open: readonly(open),
    phase: readonly(phaseRef),
    failure: readonly(failure),
    canOpen,
    take,
    preload,
    openBook,
    retry,
    reportMissing,
    dismissFailure,
    requestClose,
    markCloseReason,
    clearCloseReason,
    replaceKey,
    paginate,
    updateOpen,
    afterLeave,
    dispose,
  }
}

export const BOOK_DETAIL_KEY: InjectionKey<BookDetailController> = Symbol('book-detail')

/**
 * Creates and provides the shell's Book detail controller (layouts/tabs.vue).
 * Wires Nuxt's router, session and the `/book/<key>` route hand-off; disposes on shell loss.
 */
export function provideBookDetail(): BookDetailController {
  const router = useRouter()
  const route = useRoute()
  const session = useSessionStore()
  const search = useSearchStore()
  const memberId = computed(() => session.member?.id ?? null)
  const originContext = () => bookSheetOriginContext(route.fullPath, search.isOpen, search)
  const activationContext = () => bookSheetOriginContext(route.fullPath, search.isOpen)
  let pendingNavigation: { to: unknown; fromPath: string } | null = null
  const controller = createBookDetailController({
    resolve: (to) => {
      const resolved = router.resolve(to)
      return { path: resolved.path, query: resolved.query as Record<string, unknown>, fullPath: resolved.fullPath }
    },
    currentPath: () => route.path,
    currentFullPath: () => route.fullPath,
    memberId,
    originContext,
    activationContext,
    navigationPending: () => pendingNavigation !== null,
  })
  const stopNavigationMark = router.beforeEach((to, from) => {
    if (to.fullPath !== from.fullPath) {
      pendingNavigation = { to, fromPath: from.fullPath }
      controller.markCloseReason('navigation')
    }
  })
  const stopNavigationFailure = router.afterEach((to, _from, failure) => {
    if (!failure) {
      pendingNavigation = null
      return
    }
    if (!pendingNavigation) return
    const failureTo = failure.to?.fullPath ?? null
    if (pendingNavigation.to !== to && failureTo !== pendingNavigation.fromPath) return
    pendingNavigation = null
    controller.clearCloseReason('navigation')
  })
  const stopNavigationError = router.onError((_error, to) => {
    if (to && pendingNavigation && pendingNavigation.to !== to) return
    pendingNavigation = null
    controller.clearCloseReason('navigation')
  })

  const pendingBookRoute = bookRoutePending()
  let drainingBookRoute = false
  /** A cold reload of an open Book layer replaced its entry with the origin; step back to the real origin entry so no duplicate stays. */
  async function stepBackToOrigin(): Promise<void> {
    await nextTick()
    await new Promise<void>((resolve) => {
      let done = false
      let timer = 0
      const finish = () => {
        if (done) return
        done = true
        window.removeEventListener('popstate', onPop)
        if (timer) window.clearTimeout(timer)
        resolve()
      }
      const onPop = () => finish()
      window.addEventListener('popstate', onPop)
      timer = window.setTimeout(finish, 300)
      try {
        window.history.back()
      } catch {
        finish()
      }
    })
    await nextTick()
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
  async function drainBookRoute(): Promise<void> {
    if (drainingBookRoute) return
    drainingBookRoute = true
    try {
      while (pendingBookRoute.value.length) {
        if (/^\/book(?:\/|$)/.test(route.path)) return
        const next = shiftBookRoute()
        if (!next) break
        if (next.stepBack) await stepBackToOrigin()
        if (next.kind === 'missing') controller.reportMissing(next.href)
        else await controller.openBook(next.href, { origin: 'standard' })
        await nextTick()
      }
    } finally {
      drainingBookRoute = false
    }
    if (pendingBookRoute.value.length) void drainBookRoute()
  }
  watch(
    () => pendingBookRoute.value.length,
    () => void drainBookRoute(),
    { immediate: true, flush: 'post' },
  )
  watch(
    [() => route.fullPath, () => search.isOpen],
    () => {
      // A pending cold activation (lazy chunk still loading) belongs to the route and layer it started on.
      if (!controller.open.value) controller.requestClose('context')
      else controller.markCloseReason('context')
      controller.dismissFailure()
    },
    { flush: 'sync' },
  )
  watch(
    memberId,
    (next, before) => {
      if (next !== before) clearBookNotesReturn()
    },
    { flush: 'sync' },
  )
  async function untilRouteStill(fullPath: string): Promise<boolean> {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    for (let i = 0; i < 150; i++) {
      await nextTick()
      if (route.fullPath !== fullPath) return false
      if (!document.documentElement.hasAttribute('data-moving')) return true
      await frame()
    }
    return route.fullPath === fullPath
  }
  // Book → Notes → Back: Back lands on the origin route with forward naming the Notes page; put the
  // sheet back at rest with its scroll and origin, not the bare list. A push onto the origin (tab tap,
  // link) has no matching forward and clears the kept visit.
  watch(
    () => route.fullPath,
    async (fullPath) => {
      const kept = peekBookNotesReturn()
      if (!kept) return
      if (kept.memberId !== memberId.value) {
        clearBookNotesReturn()
        return
      }
      if (isKeptNotesPath(fullPath, kept)) return
      if (trimBookNotesPath(fullPath) !== kept.originFullPath) {
        clearBookNotesReturn()
        return
      }
      const state = typeof window === 'undefined' ? null : (window.history.state as { forward?: unknown } | null)
      const forward = typeof state?.forward === 'string' ? trimBookNotesPath(state.forward) : ''
      if (forward !== kept.notesPath) {
        clearBookNotesReturn()
        return
      }
      const visit = takeBookNotesReturn()
      if (!visit || !(await untilRouteStill(fullPath))) return
      if (memberId.value !== visit.memberId) return
      if (trimBookNotesPath(route.fullPath) !== visit.originFullPath) return
      await controller.openBook(visit.href, {
        origin: visit.origin,
        trigger: visit.trigger ?? null,
        pager: visit.pager,
        restore: { scroll: visit.scroll, aboutExpanded: visit.aboutExpanded ?? false },
      })
    },
    { flush: 'post' },
  )
  provide(BOOK_DETAIL_KEY, controller)
  onScopeDispose(() => {
    stopNavigationMark()
    stopNavigationFailure()
    stopNavigationError()
    clearBookRoutePending()
    controller.dispose()
  })
  return controller
}

/** The shell's Book detail controller for Book links/buttons; null outside the signed-in shell. */
export function useBookDetail(): BookDetailController | null {
  return inject(BOOK_DETAIL_KEY, null)
}
