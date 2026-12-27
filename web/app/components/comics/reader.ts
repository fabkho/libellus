/**
 * Reader-surface state and lifecycle (U1). Framework glue only: Vue refs/computed around the pure
 * layout/input helpers in ./surface.ts and the bounded render coordinator in ./render.ts.
 *
 * No app state: no Book route, Pinia store, i18n, Locale, router or format adapter import. The
 * surface consumes one `PageDocument`, owns its visible leases, and emits reason-coded settled
 * events and safe error codes for a later session/integration task to wire.
 */
import { computed, reactive, ref, type ComputedRef, type Ref } from 'vue'
import type {
  DocumentManifest,
  PageDocument,
  PageGeometry,
  PageRenderLease,
  PageRenderRequest,
  ReadingDirection,
  Rotation,
  ViewportGeometry,
} from '@libellus/reader-engine/types'
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '@libellus/reader-engine/limits'
import {
  buildSurfaceSpreads,
  clampOrdinal,
  clampPan,
  clampZoom,
  computePagedFrame,
  fallbackPageGeometry,
  finitePageCount,
  geometryForOrdinal,
  geometryFromDescriptor,
  isCanceledError,
  isPageZoomed,
  layoutVertical,
  pageLabelOf,
  pageViewport,
  pinchZoom,
  resolveComicSettings,
  resolveKey,
  resolveSwipe,
  resolveTap,
  rotateBy,
  safeComicError,
  settledEvent,
  settledKey,
  settledVerticalRange,
  spreadIndexOfOrdinal,
  spreadViewOf,
  targetOrdinalForSpread,
  verticalAnchorAt,
  verticalScrollTopForAnchor,
  verticalWindow,
  viewportRequestFor,
  visibleSourceFor,
  zoomBy,
  zoomPanAround,
  VERTICAL_OVERSCAN_PX,
  type ComicFit,
  type ComicKeyAction,
  type ComicKeyEventLike,
  type ComicMode,
  type ComicPagedFrame,
  type ComicSettled,
  type ComicSettledReason,
  type ComicSettingsInput,
  type ComicSpreadMode,
  type ComicSpreadView,
  type ComicSurfaceError,
  type ComicTapResult,
  type ComicSwipeResult,
  type Pan,
  type VerticalAnchor,
  type VerticalPageBox,
} from './surface'
import { createComicRenderCoordinator, type ComicRenderCoordinator, type ComicRenderState, type ComicRenderTarget } from './render'

export interface ComicReaderOptions {
  document: PageDocument
  viewportWidth: number
  viewportHeight: number
  mode?: ComicMode
  fit?: ComicFit
  zoom?: number
  rotation?: Rotation
  direction?: ReadingDirection | null
  spread?: ComicSpreadMode
  coverOffset?: 0 | 1 | null
  pairing?: 'cover' | 'offset' | null
  initialPage?: number
  initialOffsetFraction?: number
  padding?: number
  dpr?: number
  overscanPx?: number
  controlsOpen?: boolean
  maxConcurrentRenders?: number
  maxDecodedBytes?: number
  onSettled?: (event: ComicSettled) => void
  onError?: (error: ComicSurfaceError) => void
  onRenderState?: (state: ComicRenderState) => void
  onClose?: () => void
}

export interface ComicPagedView {
  readonly ordinal: number
  readonly geometry: PageGeometry
  readonly viewport: ViewportGeometry
  readonly box: ComicPagedFrame['pages'][number]['box']
  readonly lease: PageRenderLease | null
}

export interface ComicVerticalView extends VerticalPageBox {
  readonly lease: PageRenderLease | null
}

export interface ComicReader {
  readonly source: PageDocument
  readonly manifest: DocumentManifest
  readonly pageCount: ComputedRef<number>
  readonly mode: Ref<ComicMode>
  readonly fit: Ref<ComicFit>
  readonly zoom: Ref<number>
  readonly rotation: Ref<Rotation>
  readonly pan: Ref<Pan>
  readonly direction: ComputedRef<ReadingDirection>
  readonly settings: ComputedRef<ReturnType<typeof resolveComicSettings>>
  readonly spreads: ComputedRef<ReturnType<typeof buildSurfaceSpreads>>
  readonly spreadIndex: ComputedRef<number>
  readonly currentSpread: ComputedRef<ComicSpreadView>
  readonly pagedFrame: ComputedRef<ComicPagedFrame | null>
  readonly zoomed: ComputedRef<boolean>
  readonly pagedViews: ComputedRef<readonly ComicPagedView[]>
  readonly verticalLayout: ComputedRef<ReturnType<typeof layoutVertical>>
  readonly verticalViews: ComputedRef<readonly ComicVerticalView[]>
  readonly verticalWindow: ComputedRef<ReturnType<typeof verticalWindow>>
  readonly visibleRange: ComputedRef<{ readonly start: number; readonly end: number }>
  readonly visiblePages: ComputedRef<readonly number[]>
  readonly furthestVisible: ComputedRef<number>
  readonly atStart: ComputedRef<boolean>
  readonly atEnd: ComputedRef<boolean>
  readonly currentOrdinal: Ref<number>
  readonly offsetFraction: Ref<number>
  readonly scrollTop: Ref<number>
  readonly scrollTopTarget: Ref<number>
  readonly controlsOpen: Ref<boolean>
  readonly jumpOpen: Ref<boolean>
  readonly jumpInvalid: Ref<boolean>
  readonly error: Ref<ComicSurfaceError | null>
  readonly lastSettled: Ref<ComicSettled | null>
  readonly renderState: Ref<ComicRenderState>
  readonly coordinator: ComicRenderCoordinator
  readonly started: Ref<boolean>
  readonly closed: Ref<boolean>

  start(): Promise<void>
  stop(): Promise<void>
  close(): Promise<void>
  prepareVisible(): Promise<void>
  flush(): Promise<void>
  refresh(): Promise<void>
  setViewport(width: number, height: number): Promise<void>

  next(): boolean
  prev(): boolean
  jumpTo(ordinal: number): boolean
  setMode(mode: ComicMode): Promise<void>
  setDirection(direction: ReadingDirection): Promise<void>
  setCoverOffset(offset: 0 | 1 | null): Promise<void>
  setPairing(pairing: 'cover' | 'offset' | null): Promise<void>
  setFit(fit: ComicFit): Promise<void>
  setZoom(zoom: number, point?: { x: number; y: number }): Promise<void>
  zoomIn(point?: { x: number; y: number }): Promise<void>
  zoomOut(point?: { x: number; y: number }): Promise<void>
  resetZoom(): Promise<void>
  rotate(delta?: number): Promise<void>
  panBy(dx: number, dy: number): void
  setPan(pan: Pan): void
  setScrollTop(scrollTop: number): number
  settleScroll(): void
  settle(reason: ComicSettledReason): void

  handleKey(event: ComicKeyEventLike): ComicKeyAction
  handleTap(x: number, y: number): ComicTapResult['action']
  handleSwipe(input: { dx: number; dy: number; durationMs: number }): ComicSwipeResult['action']
  handlePinch(startZoom: number, startDistance: number, distance: number, point?: { x: number; y: number }): number
  handlePanDrag(dx: number, dy: number): void
  toggleControls(open?: boolean): boolean
  openJump(): void
  closeJump(): void
  submitJump(value: number | string): boolean
  clearError(): void
  geometryOf(ordinal: number): PageGeometry
  labelOf(ordinal: number): string | undefined
}

export function createComicReader(options: ComicReaderOptions): ComicReader {
  const source = options.document
  const manifest = source.manifest
  const count = finitePageCount(manifest)
  const padding = Math.max(0, options.padding ?? 0)
  const overscanPx = Math.max(0, options.overscanPx ?? VERTICAL_OVERSCAN_PX)

  const geometryMap = new Map<number, PageGeometry>()
  const geometryVersion = ref(0)
  if (manifest.pages) {
    for (const page of manifest.pages) {
      const geometry = geometryFromDescriptor(page)
      if (geometry) geometryMap.set(page.ordinal, geometry)
    }
  }

  const viewport = reactive({ width: Math.max(1, options.viewportWidth), height: Math.max(1, options.viewportHeight) })
  const mode = ref<ComicMode>(options.mode ?? 'paged')
  const fit = ref<ComicFit>(options.fit ?? 'page')
  const zoom = ref(clampZoom(options.zoom ?? 1))
  const rotation = ref<Rotation>(options.rotation ?? 0)
  const pan = ref<Pan>({ x: 0, y: 0 })
  const directionOverride = ref<ReadingDirection | null>(options.direction ?? null)
  const spreadMode = ref<ComicSpreadMode>(options.spread ?? 'auto')
  const coverOffsetOverride = ref<0 | 1 | null>(options.coverOffset ?? null)
  const pairingOverride = ref<'cover' | 'offset' | null>(options.pairing ?? null)

  const initialOrdinal = clampOrdinal(options.initialPage ?? 0, count)
  const initialFraction = Math.min(1, Math.max(0, Number.isFinite(options.initialOffsetFraction) ? (options.initialOffsetFraction as number) : 0))
  const currentOrdinal = ref(initialOrdinal)
  const offsetFraction = ref(initialFraction)
  const verticalAnchor = ref<VerticalAnchor>({ ordinal: initialOrdinal, fraction: initialFraction })
  const scrollTop = ref(0)
  const scrollTopTarget = ref(0)
  const controlsOpen = ref(options.controlsOpen ?? viewport.width >= 720)
  const jumpOpen = ref(false)
  const jumpInvalid = ref(false)
  const error = ref<ComicSurfaceError | null>(null)
  const lastSettled = ref<ComicSettled | null>(null)
  let previousSettledKey: string | null = null
  const renderVersion = ref(0)
  const visualGeneration = ref(0)
  /** The spread frame the reader actually shows; on a turn it stays on the old spread until the new leases are ready. */
  const displayedSpreadIndex = ref<number | null>(null)
  const displayedGeneration = ref(0)
  const started = ref(false)
  const closed = ref(false)
  const renderState = ref<ComicRenderState>({
    generation: 0,
    targets: [],
    leases: [],
    inFlight: [],
    queued: [],
    prepared: 0,
    released: 0,
    canceled: 0,
    staleDiscarded: 0,
    errors: 0,
    peakLeases: 0,
    decodedBytes: 0,
  })

  let coordinator!: ComicRenderCoordinator
  coordinator = createComicRenderCoordinator({
    document: source,
    maxConcurrent: options.maxConcurrentRenders ?? 2,
    ...(options.maxDecodedBytes !== undefined ? { maxDecodedBytes: options.maxDecodedBytes } : {}),
    onError: (safe) => {
      error.value = safe
      options.onError?.(safe)
    },
    onChange: (state) => {
      renderState.value = state
      renderVersion.value += 1
      syncPagedDisplay()
      options.onRenderState?.(state)
    },
  })

  const geometryControllers = new Set<AbortController>()
  const geometryPending = new Map<number, Promise<PageGeometry | null>>()

  const geometryOf = (ordinal: number): PageGeometry => geometryForOrdinal(ordinal, manifest, geometryMap)

  function seedKnownGeometry() {
    // Already seeded from manifest descriptors at construction; report the version so computeds rerun.
    geometryVersion.value += 1
  }

  function loadGeometry(ordinal: number, quiet = false): Promise<PageGeometry | null> {
    if (geometryMap.has(ordinal)) return Promise.resolve(geometryMap.get(ordinal) ?? null)
    const descriptor = manifest.pages?.[ordinal]
    if (descriptor) {
      const fromDescriptor = geometryFromDescriptor(descriptor)
      if (fromDescriptor) {
        geometryMap.set(ordinal, fromDescriptor)
        geometryVersion.value += 1
        return Promise.resolve(fromDescriptor)
      }
    }
    const pending = geometryPending.get(ordinal)
    if (pending) return pending
    const controller = new AbortController()
    geometryControllers.add(controller)
    const promise = source
      .describePage(ordinal, controller.signal)
      .then((geometry) => {
        if (closed.value || controller.signal.aborted) return null
        geometryMap.set(ordinal, geometry)
        geometryVersion.value += 1
        return geometry
      })
      .catch((reason: unknown) => {
        if (closed.value || controller.signal.aborted || isCanceledError(reason)) return null
        if (!quiet) {
          const safe = safeComicError(reason, ordinal)
          error.value = safe
          options.onError?.(safe)
        }
        return null
      })
      .finally(() => {
        geometryControllers.delete(controller)
        geometryPending.delete(ordinal)
      })
    geometryPending.set(ordinal, promise)
    return promise
  }

  async function ensureGeometries(ordinals: readonly number[], quiet = false): Promise<void> {
    const missing = [...new Set(ordinals)].filter((ordinal) => ordinal >= 0 && ordinal < count && !geometryMap.has(ordinal))
    if (!missing.length) return
    await Promise.all(missing.map((ordinal) => loadGeometry(ordinal, quiet)))
  }

  const settings = computed(() => {
    geometryVersion.value
    const input: ComicSettingsInput = {
      direction: directionOverride.value,
      spread: spreadMode.value,
      coverOffset: coverOffsetOverride.value,
      pairing: pairingOverride.value,
    }
    return resolveComicSettings(manifest, input, [...geometryMap.values()])
  })
  const direction = computed<ReadingDirection>(() => settings.value.direction)
  const pageCount = computed(() => count)
  const spreads = computed(() => {
    geometryVersion.value
    return buildSurfaceSpreads({
      manifest,
      settings: settings.value,
      mode: mode.value,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    })
  })
  const spreadIndex = computed(() => spreadIndexOfOrdinal(spreads.value, currentOrdinal.value))
  const currentSpread = computed<ComicSpreadView>(() => spreadViewOf(spreads.value, spreadIndex.value))

  function requestFor(viewportWidth: number, viewportHeight: number, zoomValue: number, geometry = fallbackPageGeometry(0)) {
    return viewportRequestFor(geometry, {
      viewportWidth,
      viewportHeight,
      fit: fit.value,
      zoom: zoomValue,
      rotation: rotation.value,
      padding,
      dpr: options.dpr,
    })
  }

  function pagedFrameFor(spread: ComicSpreadView, zoomValue: number, panValue: Pan): ComicPagedFrame | null {
    if (!spread.pages.length) return null
    const spreadRaw = spreads.value.spreads[spread.index]
    if (!spreadRaw) return null
    const geometries = spread.pages.map((ordinal) => geometryOf(ordinal))
    const request = requestFor(viewport.width, viewport.height, zoomValue, geometries[0])
    return computePagedFrame({ spread: spreadRaw, direction: direction.value, geometries, request, pan: panValue })
  }

  const pagedFrame = computed<ComicPagedFrame | null>(() => {
    geometryVersion.value
    if (mode.value !== 'paged' || count === 0) return null
    return pagedFrameFor(currentSpread.value, zoom.value, pan.value)
  })
  const zoomed = computed(() => mode.value === 'paged' && pagedFrame.value !== null && isPageZoomed(pagedFrame.value, viewport.width, viewport.height))

  const pagedViews = computed<readonly ComicPagedView[]>(() => {
    renderVersion.value
    geometryVersion.value
    if (mode.value !== 'paged' || count === 0) return []
    const index = displayedSpreadIndex.value
    if (index === null || displayedGeneration.value !== visualGeneration.value) return []
    const frame = pagedFrameFor(spreadViewOf(spreads.value, index), zoom.value, pan.value)
    if (!frame) return []
    return frame.pages.map((page) => ({
      ordinal: page.ordinal,
      geometry: page.geometry,
      viewport: page.viewport,
      box: page.box,
      lease: coordinator.leaseOf(page.ordinal),
    }))
  })

  const verticalLayout = computed(() => {
    geometryVersion.value
    const pages = Array.from({ length: count }, (_, ordinal) => ({ ordinal, geometry: geometryOf(ordinal) }))
    return layoutVertical(pages, { viewportWidth: viewport.width, padding, gap: 0, rotation: rotation.value })
  })
  const verticalWindowInfo = computed(() => verticalWindow(verticalLayout.value, scrollTop.value, viewport.height, overscanPx))
  const verticalSettled = computed(() => settledVerticalRange(verticalLayout.value, scrollTop.value, viewport.height))

  const verticalViews = computed<readonly ComicVerticalView[]>(() => {
    renderVersion.value
    geometryVersion.value
    if (mode.value !== 'vertical' || count === 0) return []
    const mounted = new Set(verticalWindowInfo.value.mounted)
    return verticalLayout.value.items
      .filter((item) => mounted.has(item.ordinal))
      .map((item) => ({ ...item, lease: coordinator.leaseOf(item.ordinal) }))
  })

  const visibleRange = computed(() => (mode.value === 'vertical' ? verticalSettled.value.range : currentSpread.value.range))
  const visiblePages = computed<readonly number[]>(() => (mode.value === 'vertical' ? verticalSettled.value.visible : currentSpread.value.pages))
  const furthestVisible = computed(() => (mode.value === 'vertical' ? verticalSettled.value.furthestVisible : currentSpread.value.range.end))
  const atStart = computed(() => (mode.value === 'vertical' ? verticalSettled.value.range.start <= 0 && verticalAnchor.value.fraction <= 0.001 : spreadIndex.value <= 0))
  const atEnd = computed(() =>
    mode.value === 'vertical' ? verticalSettled.value.range.end >= Math.max(0, count - 1) : spreadIndex.value >= Math.max(0, spreads.value.spreads.length - 1),
  )

  function bumpVisualGeneration() {
    visualGeneration.value += 1
  }

  function pagedPageRequest(
    generation: number,
    page: { ordinal: number; geometry: PageGeometry; viewport: ViewportGeometry; box: ComicPagedFrame['pages'][number]['box'] },
  ): PageRenderRequest {
    const visibleSource = visibleSourceFor(page.geometry, page.viewport, page.box, viewport.width, viewport.height)
    return {
      viewport: page.viewport,
      visibleSource,
      generation,
      maxCanvasSide: MAX_CANVAS_SIDE,
      maxCanvasPixels: MAX_CANVAS_PIXELS,
      maxSurfaceBytes: Math.max(1, page.viewport.pixelWidth * page.viewport.pixelHeight * 4),
    }
  }

  /** Next spread, then previous spread (bounded neighbour window). */
  function pagedNeighbourSpreads(): ComicSpreadView[] {
    const current = currentSpread.value
    const spreadsRaw = spreads.value.spreads
    const neighbours: ComicSpreadView[] = []
    for (const index of [current.index + 1, current.index - 1]) {
      if (index < 0 || index >= spreadsRaw.length) continue
      const spread = spreadViewOf(spreads.value, index)
      if (spread.pages.length) neighbours.push(spread)
    }
    return neighbours
  }

  /** Visible spread first (pinned); neighbours only when their geometry is already known (prefetched). */
  function buildPagedTargets(): ComicRenderTarget[] {
    const current = currentSpread.value
    const frame = pagedFrameFor(current, zoom.value, pan.value)
    if (!frame) return []
    const generation = visualGeneration.value
    const targets: ComicRenderTarget[] = frame.pages.map((page) => ({
      ordinal: page.ordinal,
      request: pagedPageRequest(generation, page),
      visible: true,
    }))
    for (const neighbour of pagedNeighbourSpreads()) {
      if (!neighbour.pages.every((ordinal) => geometryMap.has(ordinal))) continue
      const neighbourFrame = pagedFrameFor(neighbour, zoom.value, pan.value)
      if (!neighbourFrame) continue
      for (const page of neighbourFrame.pages) {
        if (targets.some((target) => target.ordinal === page.ordinal)) continue
        targets.push({ ordinal: page.ordinal, request: pagedPageRequest(generation, page), visible: false })
      }
    }
    return targets
  }

  /** Old displayed spread leases kept on a page turn until the new visible spread commits. */
  function retainedDisplayedOrdinals(): number[] {
    if (mode.value !== 'paged') return []
    const index = displayedSpreadIndex.value
    if (index === null || displayedGeneration.value !== visualGeneration.value) return []
    if (index === currentSpread.value.index) return []
    return spreadViewOf(spreads.value, index).pages.slice()
  }

  let syncingDisplay = false
  /** Atomically commits the displayed paged spread once all its visible leases are ready, then releases old ones. */
  function syncPagedDisplay(): void {
    if (syncingDisplay) return
    syncingDisplay = true
    try {
      if (mode.value !== 'paged' || count === 0) {
        displayedSpreadIndex.value = null
        return
      }
      if (displayedGeneration.value !== visualGeneration.value) {
        displayedSpreadIndex.value = null
        displayedGeneration.value = visualGeneration.value
      }
      const current = currentSpread.value
      const frame = pagedFrame.value
      if (!frame) return
      if (displayedSpreadIndex.value === current.index) return
      if (!frame.pages.length || !frame.pages.every((page) => coordinator.isReady(page.ordinal))) return
      displayedSpreadIndex.value = current.index
      displayedGeneration.value = visualGeneration.value
      // Vue flushes the DOM replacement first (old canvas detached), then the old leases are released.
      queueMicrotask(() => {
        if (closed.value || mode.value !== 'paged' || displayedSpreadIndex.value !== current.index) return
        coordinator.setWindow(buildPagedTargets(), { retain: [] })
      })
    } finally {
      syncingDisplay = false
    }
  }

  function buildVerticalRequests(): ComicRenderTarget[] {
    const win = verticalWindowInfo.value
    const priority = [...win.visible, ...win.mounted.filter((ordinal) => !win.visible.includes(ordinal))]
    const pinned = new Set(win.visible)
    const byOrdinal = new Map(verticalLayout.value.items.map((item) => [item.ordinal, item]))
    const generation = visualGeneration.value
    const requests: ComicRenderTarget[] = []
    for (const ordinal of priority) {
      const item = byOrdinal.get(ordinal)
      if (!item) continue
      const geometry = geometryOf(ordinal)
      const viewport = pageViewport(geometry, {
        viewportWidth: item.cssWidth,
        viewportHeight: Math.max(1, item.cssHeight),
        fit: 'width',
        zoom: 1,
        rotation: rotation.value,
        padding: 0,
        dpr: options.dpr,
      })
      requests.push({
        ordinal,
        request: {
          viewport,
          generation,
          maxCanvasSide: MAX_CANVAS_SIDE,
          maxCanvasPixels: MAX_CANVAS_PIXELS,
          maxSurfaceBytes: Math.max(1, viewport.pixelWidth * viewport.pixelHeight * 4),
        },
        visible: pinned.has(ordinal),
      })
    }
    return requests
  }

  let prepareSequence = 0
  async function prepareVisible(): Promise<void> {
    if (count === 0) {
      coordinator.setWindow([])
      return
    }
    const sequence = ++prepareSequence
    if (mode.value === 'paged') {
      const visible = currentSpread.value.pages.slice()
      await ensureGeometries(visible)
      if (sequence !== prepareSequence || closed.value || mode.value !== 'paged') return
      const apply = () => {
        if (sequence !== prepareSequence || closed.value || mode.value !== 'paged') return
        coordinator.setWindow(buildPagedTargets(), { retain: retainedDisplayedOrdinals() })
        syncPagedDisplay()
      }
      apply()
      // Load neighbour geometry in the background and widen the window when it arrives.
      const neighbourOrdinals = [
        ...new Set(pagedNeighbourSpreads().flatMap((spread) => spread.pages)),
      ].filter((ordinal) => ordinal >= 0 && ordinal < count && !geometryMap.has(ordinal))
      if (neighbourOrdinals.length) {
        void ensureGeometries(neighbourOrdinals, true).then(() => {
          if (sequence !== prepareSequence || closed.value || mode.value !== 'paged') return
          apply()
        })
      }
      return
    }
    const win = verticalWindowInfo.value
    const priority = [...win.visible, ...win.mounted.filter((ordinal) => !win.visible.includes(ordinal))]
    await ensureGeometries(priority)
    if (sequence !== prepareSequence || closed.value) return
    const target = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
    if (Math.abs(target - scrollTop.value) > 0.5) {
      scrollTop.value = target
      scrollTopTarget.value = target
    }
    coordinator.setWindow(buildVerticalRequests())
  }

  function emitSettled(reason: ComicSettledReason): ComicSettled | null {
    if (count === 0 || !started.value) return null
    const spread = currentSpread.value
    const range = mode.value === 'vertical' ? verticalSettled.value.range : spread.range
    const visible = mode.value === 'vertical' ? verticalSettled.value.visible : spread.pages
    const furthest = mode.value === 'vertical' ? verticalSettled.value.furthestVisible : spread.range.end
    const ordinal = clampOrdinal(currentOrdinal.value, count)
    const event = settledEvent({
      reason,
      mode: mode.value,
      direction: direction.value,
      ordinal,
      pageCount: count,
      label: pageLabelOf(manifest, ordinal),
      spread,
      range,
      visible,
      furthestVisible: furthest,
      atStart: atStart.value,
      atEnd: atEnd.value,
      fit: fit.value,
      zoom: zoom.value,
      rotation: rotation.value,
      offsetFraction: mode.value === 'vertical' ? offsetFraction.value : 0,
      coverOffset: settings.value.coverOffset,
      pairing: pairingOverride.value,
    })
    const key = settledKey(event)
    if (reason === 'scroll' || reason === 'resize') {
      if (key === previousSettledKey) return event
    }
    previousSettledKey = key
    lastSettled.value = event
    options.onSettled?.(event)
    return event
  }

  function setVerticalScroll(value: number): number {
    const max = Math.max(0, verticalLayout.value.totalHeight - viewport.height)
    const clamped = Math.min(max, Math.max(0, Number.isFinite(value) ? value : 0))
    scrollTop.value = clamped
    scrollTopTarget.value = clamped
    const anchor = verticalAnchorAt(verticalLayout.value, clamped)
    verticalAnchor.value = anchor
    currentOrdinal.value = anchor.ordinal
    offsetFraction.value = anchor.fraction
    return clamped
  }

  async function start(): Promise<void> {
    if (started.value) return
    started.value = true
    closed.value = false
    stopped = false
    seedKnownGeometry()
    if (mode.value === 'vertical' && count > 0) {
      verticalAnchor.value = { ordinal: initialOrdinal, fraction: initialFraction }
      const target = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = target
      scrollTopTarget.value = target
      currentOrdinal.value = verticalAnchor.value.ordinal
      offsetFraction.value = verticalAnchor.value.fraction
    }
    await prepareVisible()
    emitSettled(options.initialPage !== undefined || initialFraction > 0 ? 'restore' : 'open')
    await coordinator.flushVisible()
    syncPagedDisplay()
  }

  let stopped = false
  async function stop(): Promise<void> {
    if (stopped) {
      await coordinator.close()
      return
    }
    stopped = true
    closed.value = true
    started.value = false
    for (const controller of geometryControllers) {
      if (!controller.signal.aborted) controller.abort()
    }
    geometryControllers.clear()
    geometryPending.clear()
    displayedSpreadIndex.value = null
    await coordinator.close()
    renderVersion.value += 1
  }

  let closePromise: Promise<void> | null = null
  function close(): Promise<void> {
    if (closePromise) return closePromise
    emitSettled('close')
    closePromise = (async () => {
      await stop()
      options.onClose?.()
    })()
    return closePromise
  }

  async function flush(): Promise<void> {
    await prepareVisible()
    await coordinator.flush()
  }

  async function refresh(): Promise<void> {
    error.value = null
    bumpVisualGeneration()
    await flush()
  }

  async function setViewport(width: number, height: number): Promise<void> {
    const nextWidth = Math.max(1, Math.round(Number.isFinite(width) ? width : viewport.width))
    const nextHeight = Math.max(1, Math.round(Number.isFinite(height) ? height : viewport.height))
    if (nextWidth === viewport.width && nextHeight === viewport.height) return
    viewport.width = nextWidth
    viewport.height = nextHeight
    bumpVisualGeneration()
    if (!started.value) return
    if (mode.value === 'vertical') {
      const target = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = target
      scrollTopTarget.value = target
      currentOrdinal.value = verticalAnchor.value.ordinal
      offsetFraction.value = verticalAnchor.value.fraction
    } else {
      const frame = pagedFrame.value
      if (frame) pan.value = clampPan(pan.value, frame.bounds)
      else pan.value = { x: 0, y: 0 }
    }
    await prepareVisible()
    emitSettled('resize')
  }

  function next(): boolean {
    if (count === 0) return false
    if (mode.value === 'vertical') {
      const anchor = verticalAnchor.value
      if (anchor.ordinal >= count - 1 && anchor.fraction >= 0.999) return false
      const target = clampOrdinal(anchor.ordinal + 1, count)
      verticalAnchor.value = { ordinal: target, fraction: 0 }
      currentOrdinal.value = target
      offsetFraction.value = 0
      const top = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = top
      scrollTopTarget.value = top
      void prepareVisible()
      emitSettled('turn')
      return true
    }
    const targetIndex = spreadIndex.value + 1
    const target = targetOrdinalForSpread(spreads.value, targetIndex)
    if (target === null) return false
    currentOrdinal.value = target
    pan.value = { x: 0, y: 0 }
    offsetFraction.value = 0
    void prepareVisible()
    emitSettled('turn')
    return true
  }

  function prev(): boolean {
    if (count === 0) return false
    if (mode.value === 'vertical') {
      const anchor = verticalAnchor.value
      if (anchor.ordinal <= 0 && anchor.fraction <= 0.001) return false
      const target = anchor.fraction > 0.001 ? anchor.ordinal : clampOrdinal(anchor.ordinal - 1, count)
      verticalAnchor.value = { ordinal: target, fraction: 0 }
      currentOrdinal.value = target
      offsetFraction.value = 0
      const top = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = top
      scrollTopTarget.value = top
      void prepareVisible()
      emitSettled('turn')
      return true
    }
    const targetIndex = spreadIndex.value - 1
    const target = targetOrdinalForSpread(spreads.value, targetIndex)
    if (target === null) return false
    currentOrdinal.value = target
    pan.value = { x: 0, y: 0 }
    offsetFraction.value = 0
    void prepareVisible()
    emitSettled('turn')
    return true
  }

  function jumpTo(ordinal: number): boolean {
    if (!Number.isFinite(ordinal) || !Number.isInteger(ordinal) || ordinal < 0 || ordinal >= count) return false
    if (mode.value === 'vertical') {
      verticalAnchor.value = { ordinal, fraction: 0 }
      offsetFraction.value = 0
      currentOrdinal.value = ordinal
      const top = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = top
      scrollTopTarget.value = top
    } else {
      currentOrdinal.value = ordinal
      pan.value = { x: 0, y: 0 }
      offsetFraction.value = 0
    }
    void prepareVisible()
    emitSettled('jump')
    return true
  }

  async function setMode(nextMode: ComicMode): Promise<void> {
    if (nextMode !== 'paged' && nextMode !== 'vertical') return
    if (mode.value === nextMode) return
    if (mode.value === 'vertical') {
      verticalAnchor.value = { ordinal: verticalAnchor.value.ordinal, fraction: offsetFraction.value }
      currentOrdinal.value = verticalAnchor.value.ordinal
    }
    mode.value = nextMode
    bumpVisualGeneration()
    pan.value = { x: 0, y: 0 }
    if (nextMode === 'vertical') {
      verticalAnchor.value = { ordinal: currentOrdinal.value, fraction: offsetFraction.value }
      const top = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = top
      scrollTopTarget.value = top
      currentOrdinal.value = verticalAnchor.value.ordinal
    } else {
      currentOrdinal.value = verticalAnchor.value.ordinal
      offsetFraction.value = 0
    }
    await prepareVisible()
    emitSettled('mode')
  }

  async function setDirection(nextDirection: ReadingDirection): Promise<void> {
    if (nextDirection !== 'ltr' && nextDirection !== 'rtl') return
    if (direction.value === nextDirection) return
    directionOverride.value = nextDirection
    bumpVisualGeneration()
    pan.value = { x: 0, y: 0 }
    await prepareVisible()
    emitSettled('direction')
  }

  async function setCoverOffset(offset: 0 | 1 | null): Promise<void> {
    if (coverOffsetOverride.value === offset) return
    coverOffsetOverride.value = offset
    pairingOverride.value = null
    // Keep the logical page: the spread containing currentOrdinal wins.
    bumpVisualGeneration()
    pan.value = { x: 0, y: 0 }
    await prepareVisible()
    emitSettled('pairing')
  }

  async function setPairing(pairing: 'cover' | 'offset' | null): Promise<void> {
    if (pairingOverride.value === pairing) return
    pairingOverride.value = pairing
    coverOffsetOverride.value = null
    bumpVisualGeneration()
    pan.value = { x: 0, y: 0 }
    await prepareVisible()
    emitSettled('pairing')
  }

  async function setFit(nextFit: ComicFit): Promise<void> {
    if (nextFit !== 'page' && nextFit !== 'width') return
    fit.value = nextFit
    zoom.value = 1
    pan.value = { x: 0, y: 0 }
    if (mode.value !== 'paged') {
      emitSettled('fit')
      return
    }
    bumpVisualGeneration()
    await prepareVisible()
    emitSettled('fit')
  }

  async function applyZoom(nextZoom: number, point?: { x: number; y: number }, announce = true): Promise<void> {
    const clamped = clampZoom(nextZoom)
    if (Math.abs(clamped - zoom.value) < 0.0001) return
    if (mode.value !== 'paged') {
      zoom.value = clamped
      if (announce) emitSettled('zoom')
      return
    }
    if (mode.value === 'paged') {
      const oldFrame = pagedFrameFor(currentSpread.value, zoom.value, pan.value)
      const nextFrame = pagedFrameFor(currentSpread.value, clamped, { x: 0, y: 0 })
      if (oldFrame && nextFrame) {
        if (point) {
          pan.value = zoomPanAround(
            { pan: pan.value, contentWidth: oldFrame.contentWidth, contentHeight: oldFrame.contentHeight },
            { contentWidth: nextFrame.contentWidth, contentHeight: nextFrame.contentHeight },
            point,
            { width: viewport.width, height: viewport.height },
            nextFrame.bounds,
          )
        } else {
          pan.value = clampPan(pan.value, nextFrame.bounds)
        }
      }
    }
    zoom.value = clamped
    bumpVisualGeneration()
    await prepareVisible()
    if (announce) emitSettled('zoom')
  }

  async function setZoom(nextZoom: number, point?: { x: number; y: number }): Promise<void> {
    await applyZoom(nextZoom, point, true)
  }

  async function zoomIn(point?: { x: number; y: number }): Promise<void> {
    await applyZoom(zoomBy(zoom.value, 'in'), point, true)
  }

  async function zoomOut(point?: { x: number; y: number }): Promise<void> {
    await applyZoom(zoomBy(zoom.value, 'out'), point, true)
  }

  async function resetZoom(): Promise<void> {
    zoom.value = 1
    pan.value = { x: 0, y: 0 }
    if (mode.value !== 'paged') {
      emitSettled('zoom')
      return
    }
    bumpVisualGeneration()
    await prepareVisible()
    emitSettled('zoom')
  }

  async function rotate(delta = 90): Promise<void> {
    const nextRotation = rotateBy(rotation.value, delta)
    if (nextRotation === rotation.value) return
    if (mode.value === 'vertical') {
      verticalAnchor.value = { ordinal: currentOrdinal.value, fraction: offsetFraction.value }
    }
    rotation.value = nextRotation
    bumpVisualGeneration()
    pan.value = { x: 0, y: 0 }
    if (mode.value === 'vertical') {
      const top = verticalScrollTopForAnchor(verticalLayout.value, verticalAnchor.value)
      scrollTop.value = top
      scrollTopTarget.value = top
      currentOrdinal.value = verticalAnchor.value.ordinal
      offsetFraction.value = verticalAnchor.value.fraction
    }
    await prepareVisible()
    emitSettled('rotation')
  }

  function panBy(dx: number, dy: number): void {
    if (mode.value !== 'paged') return
    const frame = pagedFrame.value
    if (!frame) return
    pan.value = clampPan({ x: pan.value.x + (Number.isFinite(dx) ? dx : 0), y: pan.value.y + (Number.isFinite(dy) ? dy : 0) }, frame.bounds)
  }

  function setPan(nextPan: Pan): void {
    if (mode.value !== 'paged') return
    const frame = pagedFrame.value
    if (!frame) return
    pan.value = clampPan(nextPan, frame.bounds)
  }

  function setScrollTop(top: number): number {
    if (mode.value !== 'vertical') return 0
    const value = setVerticalScroll(top)
    void prepareVisible()
    return value
  }

  function settleScroll(): void {
    emitSettled('scroll')
  }

  function settle(reason: ComicSettledReason): void {
    emitSettled(reason)
  }

  function toggleControls(open?: boolean): boolean {
    const nextOpen = open ?? !controlsOpen.value
    controlsOpen.value = nextOpen
    if (!nextOpen) closeJump()
    return nextOpen
  }

  function openJump(): void {
    controlsOpen.value = true
    jumpOpen.value = true
    jumpInvalid.value = false
  }

  function closeJump(): void {
    jumpOpen.value = false
    jumpInvalid.value = false
  }

  function submitJump(value: number | string): boolean {
    const raw = typeof value === 'string' ? value.trim() : String(value)
    const number = raw === '' ? Number.NaN : Number(raw)
    if (!Number.isInteger(number) || number < 1 || number > count) {
      jumpInvalid.value = true
      return false
    }
    jumpInvalid.value = false
    jumpOpen.value = false
    return jumpTo(number - 1)
  }

  function scrollBy(delta: number): void {
    if (mode.value !== 'vertical') return
    const before = scrollTop.value
    const nextTop = setScrollTop(before + delta)
    if (nextTop !== before) settleScroll()
  }

  function handleKey(event: ComicKeyEventLike): ComicKeyAction {
    const action = resolveKey(event, {
      mode: mode.value,
      direction: direction.value,
      zoomed: zoomed.value,
      jumpOpen: jumpOpen.value,
      controlsOpen: controlsOpen.value,
      viewportHeight: viewport.height,
    })
    switch (action.type) {
      case 'next':
        next()
        break
      case 'prev':
        prev()
        break
      case 'pan':
        panBy(action.dx, action.dy)
        break
      case 'scroll':
        scrollBy(action.delta)
        break
      case 'zoom':
        void (action.direction === 'in' ? zoomIn() : zoomOut())
        break
      case 'resetZoom':
        void resetZoom()
        break
      case 'escape':
        if (action.target === 'jump') closeJump()
        else if (action.target === 'controls') toggleControls(false)
        else void close()
        break
      default:
        break
    }
    return action
  }

  function handleTap(x: number, y: number): ComicTapResult['action'] {
    const result = resolveTap({
      x,
      y,
      width: viewport.width,
      height: viewport.height,
      direction: direction.value,
      mode: mode.value,
      zoomed: zoomed.value,
    })
    if (result.action === 'toggleControls') toggleControls()
    else if (result.action === 'next') next()
    else if (result.action === 'prev') prev()
    return result.action
  }

  function handleSwipe(input: { dx: number; dy: number; durationMs: number }): ComicSwipeResult['action'] {
    const result = resolveSwipe({
      dx: input.dx,
      dy: input.dy,
      durationMs: input.durationMs,
      width: viewport.width,
      direction: direction.value,
      mode: mode.value,
      zoomed: zoomed.value,
    })
    if (result.action === 'next') next()
    else if (result.action === 'prev') prev()
    return result.action
  }

  function handlePinch(startZoom: number, startDistance: number, distance: number, point?: { x: number; y: number }): number {
    const nextZoom = pinchZoom(startZoom, startDistance, distance)
    if (Math.abs(nextZoom - zoom.value) > 0.0001) void applyZoom(nextZoom, point, false)
    return nextZoom
  }

  function handlePanDrag(dx: number, dy: number): void {
    panBy(dx, dy)
  }

  function clearError(): void {
    error.value = null
  }

  return {
    source,
    manifest,
    pageCount,
    mode,
    fit,
    zoom,
    rotation,
    pan,
    direction,
    settings,
    spreads,
    spreadIndex,
    currentSpread,
    pagedFrame,
    zoomed,
    pagedViews,
    verticalLayout,
    verticalViews,
    verticalWindow: verticalWindowInfo,
    visibleRange,
    visiblePages,
    furthestVisible,
    atStart,
    atEnd,
    currentOrdinal,
    offsetFraction,
    scrollTop,
    scrollTopTarget,
    controlsOpen,
    jumpOpen,
    jumpInvalid,
    error,
    lastSettled,
    renderState,
    coordinator,
    started,
    closed,
    start,
    stop,
    close,
    prepareVisible,
    flush,
    refresh,
    setViewport,
    next,
    prev,
    jumpTo,
    setMode,
    setDirection,
    setCoverOffset,
    setPairing,
    setFit,
    setZoom,
    zoomIn,
    zoomOut,
    resetZoom,
    rotate,
    panBy,
    setPan,
    setScrollTop,
    settleScroll,
    settle,
    handleKey,
    handleTap,
    handleSwipe,
    handlePinch,
    handlePanDrag,
    toggleControls,
    openJump,
    closeJump,
    submitJump,
    clearError,
    geometryOf,
    labelOf: (ordinal: number) => pageLabelOf(manifest, ordinal),
  }
}
