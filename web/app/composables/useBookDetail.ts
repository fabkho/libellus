/**
 * The Book detail sheet host (docs/plans/book-detail-sheet-implementation.md, N1 host; Address, Back and focus): one shell-scoped controller provided by layouts/tabs.vue and one lazy BookDetailSheet mounted outside the page slot. No DOM handles in Pinia, serialized Nuxt state, URL or history; the UI base's UiSheet owns the layer, the address marker (`layerHref`) and history.
 *
 * The factory (`createBookDetailController`) is framework-light so tests/book-sheet-host.test.ts drives the state machine and fallbacks in Vitest; `provideBookDetail()` wires Nuxt's router, runtime config and session.
 *
 * Rollout (utils/bookSheet.ts): `runtimeConfig.public.bookSheet` (`NUXT_PUBLIC_BOOK_SHEET`, default `owner`) makes the sheet owner-only for the first production release; the owner is the existing `shelfOwnerId` (`NUXT_PUBLIC_SHELF_OWNER_ID`, utils/shelfOwner.ts). Every other member and every `off` / missing owner id stays on the normal Book page; `all` is the later full-release flip of the same flag.
 *
 * One operation owns a request: stale lazy-import or open completions are invalidated by token/id. A different Book gets a fresh request (and body); an edition change replaces the address of the same request. The request and body stay mounted until the sheet emits `afterLeave`. A failed lazy import falls back to the normal Book page once (no loop); so do a wide activation (48rem), a non-opt-in member, an unsupported query/key and a link from a standalone Book page (real router navigation, never a second Book body).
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
import { useBookPresentation } from '~/composables/useBookPresentation'
import {
  bookOpenHref,
  bookSheetAllowed,
  canFocusBookTrigger,
  isStandaloneBookPath,
  newBookRequestId,
  parseBookTarget,
  restoreBookFocus,
  wideViewportForBookSheet,
  type BookOpen,
  type BookOpenContext,
  type BookPagerContext,
  type BookOpenResult,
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
  /** The router's current path and fullPath (the page stays on `/library` under the Book layer). */
  currentPath: () => string
  currentFullPath: () => string
  /** Real router navigation for an outgoing / fallback Book page. */
  navigate: (to: RouteLocationRaw) => Promise<unknown> | unknown
  /** The signed-in member's id (reactive; account changes dispose the sheet). */
  memberId: Readonly<Ref<string | null>>
  /** `runtimeConfig.public.shelfOwnerId` (NUXT_PUBLIC_SHELF_OWNER_ID). */
  ownerId: () => unknown
  /** `runtimeConfig.public.bookSheet` (NUXT_PUBLIC_BOOK_SHEET), default `owner`. */
  rollout: () => unknown
  /** Owner preference: false chooses the old Book page; absent lets the rollout decide. */
  sheetEnabled?: () => boolean
  /** The 48rem wide-cutoff check at activation (injectable for tests). */
  wide?: () => boolean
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
  /** Whether `to` is an eligible Book address for this member right now (rollout, wide cutoff, not a standalone Book page). */
  canOpen: (to: RouteLocationRaw, context?: BookOpenContext) => boolean
  /** PressLink handled hook: true when the sheet took the activation, false for ordinary navigation. */
  take: (to: RouteLocationRaw, context?: BookOpenContext) => boolean
  /** PressLink preload hook: true for an eligible Book (warms the lazy sheet instead of preloading the page). */
  preload: (to: RouteLocationRaw, context?: BookOpenContext) => boolean
  /** Opens the sheet, or falls back to the real Book page once; resolves after the host is ready / navigation settles. */
  openBook: (to: RouteLocationRaw, context?: BookOpenContext) => Promise<BookOpenResult>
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
  const memberId = options.memberId
  const load = options.load ?? (() => import('~/components/book/DetailSheet.vue').then((module) => module.default))
  const idOf = options.id ?? newBookRequestId
  const wide = options.wide ?? (() => wideViewportForBookSheet())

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
          // Let a later, separate activation try again; this activation falls back once.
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
  function eligible(
    resolved: ResolvedBookRoute,
    target: ReturnType<typeof parseBookTarget>,
  ): boolean {
    if (disposed || !target || target.kind !== 'sheet') return false
    if (!bookSheetAllowed(options.rollout(), memberId.value, options.ownerId())) return false
    if (options.sheetEnabled && !options.sheetEnabled()) return false
    if (wide()) return false
    if (isStandaloneBookPath(options.currentPath())) return false
    return true
  }

  function canOpen(to: RouteLocationRaw, _context: BookOpenContext = {}): boolean {
    const { resolved, target } = targetOf(to)
    return eligible(resolved, target)
  }

  async function fallbackNavigate(to: RouteLocationRaw, resolved: ResolvedBookRoute): Promise<BookOpenResult> {
    if (resolved.fullPath === options.currentFullPath()) return 'ignored'
    try {
      await options.navigate(to)
    } catch {
      // A rejected/redirected guard still settles the fallback; never loop or reopen.
    }
    return 'navigated'
  }

  async function openBook(to: RouteLocationRaw, context: BookOpenContext = {}): Promise<BookOpenResult> {
    if (disposed) return 'ignored'
    const { resolved, target } = targetOf(to)
    if (!target || target.kind === 'other') return 'ignored'
    if (!eligible(resolved, target)) return fallbackNavigate(to, resolved)
    // target is narrowed to a sheet target by eligible().
    const sheetTarget = target as Extract<typeof target, { kind: 'sheet' }>
    if (open.value && request.value && request.value.href === sheetTarget.href) return 'ignored'

    const token = ++operation
    const activation = activationContext()
    const origin = originContext()
    const id = idOf()
    phaseRef.value = component.value ? 'opening' : 'loading'
    /** A close, route/tab change or layer/context change makes this pending activation stale before it opens or navigates. */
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
      // Release the pending intent/row and show the normal Book page once; no retry loop.
      return fallbackNavigate(to, resolved)
    }
    if (stale()) return 'ignored'
    // Conditions may have changed while the chunk loaded (account change invalidated the token above).
    const stillEligible = eligible(resolved, target)
    if (!stillEligible) {
      phaseRef.value = 'idle'
      return fallbackNavigate(to, resolved)
    }
    if (!loaded) {
      phaseRef.value = 'idle'
      return fallbackNavigate(to, resolved)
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
    canOpen,
    take,
    preload,
    openBook,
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
 * Reads the existing owner identity (`shelfOwnerId`) and the narrow rollout flag
 * (`bookSheet`), both from runtimeConfig.public; disposes on shell loss.
 */
export function provideBookDetail(): BookDetailController {
  const router = useRouter()
  const route = useRoute()
  const config = useRuntimeConfig().public as { shelfOwnerId?: unknown; bookSheet?: unknown }
  const session = useSessionStore()
  const search = useSearchStore()
  const presentation = useBookPresentation()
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
    navigate: (to) => router.push(to),
    memberId,
    ownerId: () => config.shelfOwnerId,
    rollout: () => config.bookSheet,
    sheetEnabled: () => presentation.mode.value === 'sheet',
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
  watch(
    [() => route.fullPath, () => search.isOpen],
    () => {
      // A pending cold activation (lazy chunk still loading) belongs to the route and layer it started on.
      if (!controller.open.value) controller.requestClose('context')
      else controller.markCloseReason('context')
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
    controller.dispose()
  })
  return controller
}

/** The shell's Book detail controller for Book links/buttons; null outside the signed-in shell. */
export function useBookDetail(): BookDetailController | null {
  return inject(BOOK_DETAIL_KEY, null)
}
