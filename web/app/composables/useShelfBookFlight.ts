/**
 * The Book detail sheet's measured shelf flight (docs/plans/
 * book-detail-sheet-implementation.md, M2 flight): one controller per Book
 * request, coordinating the R2 row handle and its frozen `shelfBookFlight`
 * geometry kernel with the live M1 `DetailVolume` hero.
 *
 * States: `measuring → opening → open → returning → closing`, with
 * `interrupted` when Back cancels an opening and a shared 2D fade fallback for
 * every case where the measured flight cannot be used (no handle, invalid or
 * stale geometry, reduced motion, no hero anchor, image error, context loss,
 * edition/target swap, viewport or motion change).
 *
 * The controller is framework-light (no Vue dependency beyond the default
 * `nextTick`, no Three/TresJS/Regal/WebGL, no router or history writer) so
 * Vitest drives every transition with a fake clock, fake Web Animations and
 * the real R2 handle/lease from `utils/shelfRowBridge.ts` +
 * `utils/shelfBookFlight.ts`; `useShelfBookFlight` is the thin Vue wrapper
 * DetailSheet binds its conditional enter/leave hooks and `volume` hero prop
 * to. All transient work (rAF, WAAPI, timers, listeners, invalidation
 * subscriptions, clones, inline styles, body guard, mover registration) is
 * released in `finally`/cleanup, idempotently.
 */
import { nextTick as vueNextTick, shallowRef } from 'vue'
import { addMover, easingToken, progressAt } from '#layers/ui/app/utils/motion'
import {
  SHELF_OPEN_MS,
  SHELF_RETURN_MS,
  SHELF_RETURN_SCROLL_MS,
  clamp01,
  clampShelfTilt,
  clampShelfTurn,
  createShelfFlightLease,
  isShelfRowBookHandle,
  shelfBookHandleOf,
  shelfFaceOfTurn,
  shelfFaceQuad,
  sameShelfPose,
  shelfFaceTurn,
  shelfFallbackMotion,
  shelfFlightFrame,
  shelfFlightMode,
  shelfFlightReadiness,
  shelfMeasureProblem,
  shelfMeasureVisibility,
  type ShelfFlightAbortReason,
  type ShelfFlightSource,
  type ShelfRowBookHandle,
  type ShelfRowRect,
  type ShelfRowSelectionMeasure,
  type ShelfVolumeFace,
} from '~/utils/shelfBookFlight'
import type { BookOpen } from '~/utils/bookSheet'
import { layerFlightZ } from '~/utils/readerLayer'

export interface SheetMotionElements {
  panel: HTMLElement
  scrim: HTMLElement | null
  header: HTMLElement | null
  body: HTMLElement | null
}

/** Structural copy of UiSheet's coordinated motion hook context (components/ui/Sheet.vue). */
export interface SheetMotionContext {
  phase: 'enter' | 'leave'
  elements: SheetMotionElements
  signal: AbortSignal
  done: () => void
  complete: Promise<void>
}

/** The live hero's 3D volume switch (DetailBody `volume` prop); null means the default 2D flip cover. */
export interface ShelfVolumeHero {
  face: ShelfVolumeFace
  reduced?: boolean
}

/** Everything the live `DetailVolume` and the flight clone need from the Book body. */
export interface ShelfVolumeData {
  title: string
  author?: string | null
  authors?: readonly string[] | null
  description?: string | null
  isbn13?: string | null
  isbnLabel?: string | null
  coverSrc?: string | null
  coverSrcset?: string | null
  cloth?: string | null
}

export interface ShelfFlightUiState {
  mode: ShelfFlightMode
  volume: ShelfVolumeHero | null
}

export type ShelfFlightMode = 'standard' | '2d' | '3d'

export interface ShelfFlightAnimation {
  cancel: () => void
  finished: Promise<unknown>
}

/** Injectable browser surface; defaults use the real window/document, tests replace the clock/animations/timers. */
export interface ShelfFlightEnv {
  window: Window | null
  document: Document | null
  now: () => number
  raf: (callback: (time: number) => void) => number
  cancelRaf: (id: number) => void
  animate: (element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => ShelfFlightAnimation
  setTimeout: (callback: () => void, ms: number) => number
  clearTimeout: (id: number) => void
  nextTick: () => Promise<void>
  afterLayout: () => Promise<void>
  addMover: (moving: () => boolean) => () => void
  easing: (name: string) => string
  reducedMotion: () => boolean
  viewport: () => { width: number; height: number }
}

export interface ShelfBookFlightOptions {
  /** The active Book request (current.value in DetailSheet). */
  request: () => BookOpen | null
  /** Whether the sheet is logically open right now. */
  open: () => boolean
  /** The Book's id once the body has it (null before then). */
  bookId: () => string | null
  /** Copy/art/cloth for the live volume and its flight clone. */
  volumeData: () => ShelfVolumeData | null
  /** The sheet body's reserved 2:3 hero anchor (viewport CSS px via getBoundingClientRect). */
  heroAnchor: () => HTMLElement | null
  /** The wrapper around the hero cover, hidden while the clone is in the air. */
  heroCover: () => HTMLElement | null
  /** The live DetailVolume root, whose face/turn/tilt start the return pose. */
  liveVolume: () => HTMLElement | null
  /** The clone layer's host-relative z index (above the Book panel, below the next layer's scrim). Default: level 0. */
  flightZ?: () => number
  /** Called when the hero volume mode changes (null = default 2D flip cover). */
  onChange?: (state: ShelfFlightUiState) => void
  env?: Partial<ShelfFlightEnv>
}

export interface ShelfBookFlightController {
  enter: (context: SheetMotionContext) => Promise<void>
  leave: (context: SheetMotionContext) => Promise<void>
  abort: (reason: ShelfFlightAbortReason) => void
  setFace: (face: ShelfVolumeFace) => void
  settle: () => void
  dispose: () => void
  mode: () => ShelfFlightMode
  phase: () => string
}

/** A shelf-origin Book request: the conditional motion hooks are only handed to UiSheet for these. */
export function usesShelfFlightMotion(request: BookOpen | null | undefined): boolean {
  if (!request) return false
  return request.origin !== 'standard' || Boolean(request.shelf)
}

function defaultEnv(): ShelfFlightEnv {
  const win = typeof window !== 'undefined' ? window : null
  const doc = win?.document ?? (typeof document !== 'undefined' ? document : null)
  return {
    window: win,
    document: doc,
    now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
    raf: (callback) => {
      if (win && typeof win.requestAnimationFrame === 'function') return win.requestAnimationFrame(callback)
      return setTimeout(() => callback(Date.now()), 16) as unknown as number
    },
    cancelRaf: (id) => {
      if (win && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id)
      else clearTimeout(id)
    },
    animate: (element, frames, options) => {
      if (typeof element.animate !== 'function') return { cancel: () => undefined, finished: Promise.resolve() }
      const animation = element.animate(frames, options)
      return {
        cancel: () => {
          try {
            animation.cancel()
          } catch {
            // already finished or detached
          }
        },
        finished: animation.finished.catch(() => undefined),
      }
    },
    setTimeout: (callback, ms) => setTimeout(callback, ms) as unknown as number,
    clearTimeout: (id) => clearTimeout(id),
    nextTick: () => vueNextTick(),
    afterLayout: async () => {
      await vueNextTick()
      await new Promise<void>((resolve) => {
        if (win && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => resolve())
        else resolve()
      })
    },
    addMover: (moving) => addMover(moving),
    easing: (name) => easingToken(name),
    reducedMotion: () => Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false),
    viewport: () => ({ width: win?.innerWidth ?? 0, height: win?.innerHeight ?? 0 }),
  }
}

interface CloneHandle {
  layer: HTMLElement
  cloneEl: HTMLElement
  volumeEl: HTMLElement
  img: HTMLImageElement | null
  removeImageListener: () => void
}

interface FlightRun {
  token: number
  request: BookOpen
  mode: '2d' | '3d'
  phase: 'measuring' | 'opening' | 'open' | 'interrupted' | 'scroll-return' | 'returning' | 'closing' | 'downgraded' | 'done'
  handle: ShelfRowBookHandle | null
  source: ShelfFlightSource | null
  lease: ReturnType<typeof createShelfFlightLease> | null
  returnLease: ReturnType<typeof createShelfFlightLease> | null
  bookId: string | null
  face: ShelfVolumeFace
  volumeData: ShelfVolumeData | null
  enterCtx: SheetMotionContext | null
  leaveCtx: SheetMotionContext | null
  enterResolve: (() => void) | null
  leaveResolve: (() => void) | null
  enterFinished: boolean
  leaveFinished: boolean
  cleanups: Array<() => void>
  openCleanups: Array<() => void>
  invalidationUnsub: (() => void) | null
  liveArtCleanup: (() => void) | null
  animations: ShelfFlightAnimation[]
  raf: number | null
  clockResolve: ((completed: boolean) => void) | null
  timerId: number | null
  timerResolve: ((completed: boolean) => void) | null
  moverDispose: (() => void) | null
  clone: CloneHandle | null
  heroHiddenEl: HTMLElement | null
  panelEl: HTMLElement | null
  scrimEl: HTMLElement | null
  panelTouched: boolean
  bodyGuardEl: HTMLElement | null
  bodyGuardPointerEvents: string
  target: ShelfRowRect | null
  measure: ShelfRowSelectionMeasure | null
  progress: number
  released: boolean
  abortReason: ShelfFlightAbortReason | null
  aborted: boolean
  signalAborted: boolean
  downgrading: boolean
  cleanupDone: boolean
  disposed: boolean
}

function finiteRect(rect: ShelfRowRect | null | undefined): ShelfRowRect | null {
  if (!rect) return null
  const { left, top, width, height } = rect
  if (![left, top, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) return null
  if (width <= 0 || height <= 0) return null
  return { left, top, width, height }
}

function rectOf(element: HTMLElement | null): ShelfRowRect | null {
  if (!element) return null
  try {
    const r = element.getBoundingClientRect()
    return finiteRect({ left: r.left, top: r.top, width: r.width, height: r.height })
  } catch {
    return null
  }
}

function sameRect(a: ShelfRowRect, b: ShelfRowRect, epsilon = 1.5): boolean {
  return (
    Math.abs(a.left - b.left) <= epsilon &&
    Math.abs(a.top - b.top) <= epsilon &&
    Math.abs(a.width - b.width) <= epsilon &&
    Math.abs(a.height - b.height) <= epsilon
  )
}

function parseDeg(value: string, fallback: number): number {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : fallback
}

function safeMeasure(handle: ShelfRowBookHandle | null): ShelfRowSelectionMeasure | null {
  if (!handle) return null
  try {
    return handle.measure() ?? null
  } catch {
    return null
  }
}

/**
 * Creates the per-shell flight controller. DetailSheet calls `enter`/`leave`
 * from UiSheet's coordinated motion hooks; tests call the same methods with a
 * synthetic context and environment.
 */
export function createShelfBookFlight(options: ShelfBookFlightOptions): ShelfBookFlightController {
  const env: ShelfFlightEnv = { ...defaultEnv(), ...(options.env ?? {}) }
  let currentRun: FlightRun | null = null
  let lastMode: ShelfFlightMode = 'standard'
  let tokenSequence = 0
  let disposed = false

  function emit(run: FlightRun | null): void {
    const mode: ShelfFlightMode = run ? run.mode : 'standard'
    lastMode = mode
    const volume = run && run.mode === '3d' ? { face: run.face } : null
    options.onChange?.({ mode, volume })
  }

  function makeRun(request: BookOpen): FlightRun {
    return {
      token: ++tokenSequence,
      request,
      mode: '2d',
      phase: 'measuring',
      handle: null,
      source: null,
      lease: null,
      returnLease: null,
      bookId: null,
      face: 'front',
      volumeData: null,
      enterCtx: null,
      leaveCtx: null,
      enterResolve: null,
      leaveResolve: null,
      enterFinished: false,
      leaveFinished: false,
      cleanups: [],
      openCleanups: [],
      invalidationUnsub: null,
      liveArtCleanup: null,
      animations: [],
      raf: null,
      clockResolve: null,
      timerId: null,
      timerResolve: null,
      moverDispose: null,
      clone: null,
      heroHiddenEl: null,
      panelEl: null,
      scrimEl: null,
      panelTouched: false,
      bodyGuardEl: null,
      bodyGuardPointerEvents: '',
      target: null,
      measure: null,
      progress: 0,
      released: false,
      abortReason: null,
      aborted: false,
      signalAborted: false,
      downgrading: false,
      cleanupDone: false,
      disposed: false,
    }
  }

  function resolveEnter(run: FlightRun): void {
    const resolve = run.enterResolve
    run.enterResolve = null
    resolve?.()
  }

  function resolveLeave(run: FlightRun): void {
    const resolve = run.leaveResolve
    run.leaveResolve = null
    resolve?.()
  }

  function finishEnter(run: FlightRun): void {
    if (run.enterFinished) {
      resolveEnter(run)
      return
    }
    run.enterFinished = true
    if (!run.signalAborted && !run.disposed) {
      try {
        run.enterCtx?.done()
      } catch {
        // never throw out of a motion hook
      }
    }
    resolveEnter(run)
  }

  function finishLeave(run: FlightRun): void {
    if (run.leaveFinished) {
      resolveLeave(run)
      return
    }
    run.leaveFinished = true
    if (!run.signalAborted && !run.disposed) {
      try {
        run.leaveCtx?.done()
      } catch {
        // never throw out of a motion hook
      }
    }
    resolveLeave(run)
  }

  function currentElements(run: FlightRun, ctx?: SheetMotionContext | null): SheetMotionElements | null {
    return ctx?.elements ?? run.leaveCtx?.elements ?? run.enterCtx?.elements ?? null
  }

  function bindContext(run: FlightRun, ctx: SheetMotionContext): void {
    const onAbort = () => {
      if (run.cleanupDone || run.disposed) return
      run.signalAborted = true
      if (ctx.phase === 'enter') {
        run.aborted = true
        stopClock(run)
        settleTimer(run, false)
        if (!options.open()) {
          // Back mid-open: keep the current clone/pose; the leave hook continues from it.
          run.phase = run.mode === '3d' && run.clone ? 'interrupted' : 'done'
          resolveEnter(run)
        } else {
          void downgradeRun(run, 'cancel')
        }
      } else {
        // Leave cancelled (reopened or unmounted): drop this run; a reopened sheet starts a new one.
        stopClock(run)
        settleTimer(run, false)
        cleanupRun(run)
        resolveLeave(run)
      }
    }
    if (ctx.signal.aborted) {
      onAbort()
      return
    }
    ctx.signal.addEventListener('abort', onAbort, { once: true })
    run.cleanups.push(() => ctx.signal.removeEventListener('abort', onAbort))
  }

  function begin(ctx: SheetMotionContext): FlightRun | null {
    if (disposed) return null
    const request = options.request()
    if (!request || !usesShelfFlightMotion(request)) return null
    if (currentRun && !currentRun.cleanupDone) cleanupRun(currentRun)
    const run = makeRun(request)
    currentRun = run
    run.enterCtx = ctx
    run.panelEl = ctx.elements.panel
    run.scrimEl = ctx.elements.scrim
    run.moverDispose = env.addMover(() => runAnimating(run))
    bindContext(run, ctx)
    return run
  }

  function runAnimating(run: FlightRun): boolean {
    if (run.cleanupDone || run.disposed) return false
    return (
      run.phase === 'opening' ||
      run.phase === 'scroll-return' ||
      run.phase === 'returning' ||
      run.phase === 'closing' ||
      run.raf !== null ||
      run.timerId !== null
    )
  }

  function stopClock(run: FlightRun): void {
    if (run.raf !== null) {
      try {
        env.cancelRaf(run.raf)
      } catch {
        // ignore
      }
      run.raf = null
    }
    const resolve = run.clockResolve
    run.clockResolve = null
    resolve?.(false)
  }

  function settleTimer(run: FlightRun, completed: boolean): void {
    if (run.timerId !== null) {
      try {
        env.clearTimeout(run.timerId)
      } catch {
        // ignore
      }
      run.timerId = null
    }
    const resolve = run.timerResolve
    run.timerResolve = null
    resolve?.(completed)
  }

  function cancelAnimations(run: FlightRun): void {
    const animations = run.animations.splice(0)
    for (const animation of animations) {
      try {
        animation.cancel()
      } catch {
        // ignore
      }
    }
  }

  function clearPanelStyles(run: FlightRun): void {
    const panel = run.panelEl
    const scrim = run.scrimEl
    if (panel) {
      panel.style.removeProperty('transform')
      panel.style.removeProperty('opacity')
      panel.style.removeProperty('transition')
      panel.style.removeProperty('visibility')
    }
    if (scrim) scrim.style.removeProperty('opacity')
    run.panelTouched = false
  }

  function hideHero(run, elements: SheetMotionElements): void {
    const hero =
      options.heroCover() ??
      elements.body?.querySelector<HTMLElement>('[data-testid="book.cover"]') ??
      null
    if (!hero) return
    run.heroHiddenEl = hero
    hero.style.visibility = 'hidden'
  }

  function revealHero(run: FlightRun): void {
    if (!run.heroHiddenEl) return
    run.heroHiddenEl.style.visibility = ''
    run.heroHiddenEl = null
  }

  function findHeroAnchor(elements: SheetMotionElements | null): HTMLElement | null {
    return (
      options.heroAnchor() ??
      elements?.body?.querySelector<HTMLElement>('[data-testid="book.sheet.heroAnchor"]') ??
      null
    )
  }

  function measureTarget(run: FlightRun, elements: SheetMotionElements | null): ShelfRowRect | null {
    const anchor = findHeroAnchor(elements)
    if (!anchor) return null
    return rectOf(anchor)
  }

  function findLiveVolume(run: FlightRun, elements: SheetMotionElements | null): HTMLElement | null {
    const body = elements?.body ?? run.enterCtx?.elements.body ?? null
    return (
      options.liveVolume() ??
      body?.querySelector<HTMLElement>('[data-testid="book.cover"] [data-testid="book.volume"]') ??
      body?.querySelector<HTMLElement>('[data-testid="book.volume"]') ??
      null
    )
  }

  function releaseLease(run: FlightRun, reason: ShelfFlightAbortReason | null, mode: 'abort' | 'finish' | 'dispose'): void {
    const lease = run.lease
    if (!lease) return
    try {
      if (mode === 'finish' && lease.active) lease.finish()
      else if (mode === 'abort' && lease.active) lease.abort(reason ?? 'cancel')
      else lease.dispose()
    } catch {
      // release already guarded inside the lease
    }
    run.released = true
  }

  /** Releases the reverse hold once (landing, abort, teardown); a lease always releases its own hold once. */
  function releaseReturnLease(run: FlightRun): void {
    const lease = run.returnLease
    if (!lease) return
    run.returnLease = null
    try {
      lease.dispose()
    } catch {
      // release already guarded inside the lease
    }
  }

  function subscribeOpenInvalidation(run: FlightRun): void {
    if (!run.handle || run.invalidationUnsub) return
    try {
      const unsubscribe = run.handle.onInvalidate((reason) => {
        if (run.cleanupDone || run.downgrading) return
        abortFromEnvironment(run, reason)
      })
      if (typeof unsubscribe === 'function') run.invalidationUnsub = unsubscribe
    } catch {
      // an absent invalidation channel still allows the 2D close path
    }
  }

  function removeOpenListeners(run: FlightRun): void {
    const cleanups = run.openCleanups.splice(0)
    for (const cleanup of cleanups) {
      try {
        cleanup()
      } catch {
        // ignore teardown errors
      }
    }
    if (run.invalidationUnsub) {
      const unsubscribe = run.invalidationUnsub
      run.invalidationUnsub = null
      try {
        unsubscribe()
      } catch {
        // ignore
      }
    }
    if (run.liveArtCleanup) {
      const remove = run.liveArtCleanup
      run.liveArtCleanup = null
      try {
        remove()
      } catch {
        // ignore
      }
    }
  }

  function watchLiveArtwork(run: FlightRun): void {
    if (run.liveArtCleanup) return
    const live = findLiveVolume(run, run.enterCtx?.elements ?? null)
    const img = live?.querySelector('img') ?? null
    if (!img) return
    const onError = () => {
      if (run.cleanupDone || run.downgrading) return
      abortFromEnvironment(run, 'image-error')
    }
    img.addEventListener('error', onError, { once: true })
    run.liveArtCleanup = () => img.removeEventListener('error', onError)
  }

  function installOpenListeners(run: FlightRun): void {
    const win = env.window
    if (win && typeof win.addEventListener === 'function') {
      const onResize = () => abortFromEnvironment(run, 'resize')
      const onOrientation = () => abortFromEnvironment(run, 'resize')
      win.addEventListener('resize', onResize)
      win.addEventListener('orientationchange', onOrientation)
      run.openCleanups.push(() => {
        win.removeEventListener('resize', onResize)
        win.removeEventListener('orientationchange', onOrientation)
      })
      const media = typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-reduced-motion: reduce)') : null
      if (media) {
        const onMedia = (event: MediaQueryListEvent) => {
          if (event.matches) abortFromEnvironment(run, 'motion-change')
        }
        if (typeof media.addEventListener === 'function') {
          media.addEventListener('change', onMedia)
          run.openCleanups.push(() => media.removeEventListener('change', onMedia))
        } else if (typeof media.addListener === 'function') {
          media.addListener(onMedia)
          run.openCleanups.push(() => media.removeListener?.(onMedia))
        }
      }
    }
  }

  function abortFromEnvironment(run: FlightRun, reason: ShelfFlightAbortReason): void {
    if (run.cleanupDone || run.downgrading) return
    run.abortReason = reason
    run.aborted = true
    if (run.phase === 'measuring') return
    if (run.phase === 'open' && run.mode === '2d') return
    void downgradeRun(run, reason)
  }

  function removeClone(run: FlightRun): void {
    const clone = run.clone
    if (!clone) return
    run.clone = null
    try {
      clone.removeImageListener()
    } catch {
      // ignore
    }
    try {
      clone.layer.remove()
    } catch {
      // ignore
    }
  }

  function setClonePose(clone: CloneHandle, turn: number, tilt: number): void {
    clone.volumeEl.style.setProperty('--volume-turn', `${clampShelfTurn(turn)}deg`)
    clone.volumeEl.style.setProperty('--volume-tilt', `${clampShelfTilt(tilt)}deg`)
    clone.volumeEl.setAttribute('data-face', shelfFaceOfTurn(turn))
  }

  function createClone(
    run: FlightRun,
    target: ShelfRowRect,
    data: ShelfVolumeData,
    face: ShelfVolumeFace,
    turn: number,
    tilt: number,
  ): CloneHandle | null {
    const doc = env.document
    if (!doc || !doc.body) return null
    const layer = doc.createElement('div')
    layer.className = 'shelf-flight-layer'
    layer.setAttribute('data-flight-layer', '')
    layer.setAttribute('data-testid', 'book.sheet.flight')
    layer.setAttribute('aria-hidden', 'true')
    layer.setAttribute('inert', '')
    layer.style.pointerEvents = 'none'
    layer.style.zIndex = String(options.flightZ?.() ?? layerFlightZ(0))

    const cloneEl = doc.createElement('div')
    cloneEl.className = 'shelf-flight-clone'
    cloneEl.setAttribute('data-flight-clone', '')
    cloneEl.style.left = `${target.left}px`
    cloneEl.style.top = `${target.top}px`
    cloneEl.style.width = `${target.width}px`
    cloneEl.style.height = `${target.height}px`
    cloneEl.style.transformOrigin = '0 0'

    const volumeEl = doc.createElement('div')
    volumeEl.className = 'shelf-flight-volume'
    volumeEl.setAttribute('data-flight-volume', '')
    volumeEl.style.setProperty('--volume-width', `${target.width}px`)
    volumeEl.style.setProperty('--volume-cloth', data.cloth || 'var(--color-cloth2)')
    setClonePose({ layer, cloneEl, volumeEl, img: null, removeImageListener: () => undefined }, turn, tilt)
    volumeEl.setAttribute('data-face', face === 'back' ? 'back' : shelfFaceOfTurn(turn))

    const stage = doc.createElement('div')
    stage.className = 'shelf-flight-stage'
    const book = doc.createElement('div')
    book.className = 'shelf-flight-book'

    const front = doc.createElement('div')
    front.className = 'shelf-flight-face shelf-flight-front'
    let img: HTMLImageElement | null = null
    let removeImageListener = () => undefined
    if (data.coverSrc) {
      img = doc.createElement('img')
      img.className = 'shelf-flight-art'
      img.src = data.coverSrc
      if (data.coverSrcset) img.srcset = data.coverSrcset
      img.alt = ''
      img.draggable = false
      img.decoding = 'async'
      const onError = () => {
        if (run.cleanupDone || run.disposed || run.downgrading) return
        run.abortReason = 'image-error'
        run.aborted = true
        void downgradeRun(run, 'image-error')
      }
      img.addEventListener('error', onError, { once: true })
      removeImageListener = () => img?.removeEventListener('error', onError)
      front.append(img)
    } else {
      const cloth = doc.createElement('div')
      cloth.className = 'shelf-flight-cloth shelf-flight-cloth--front'
      const title = doc.createElement('span')
      title.className = 'book-title shelf-flight-title'
      title.textContent = data.title
      cloth.append(title)
      const author = data.authors?.length ? data.authors.join(', ') : data.author || null
      if (author) {
        const authorEl = doc.createElement('span')
        authorEl.className = 'figures shelf-flight-meta'
        authorEl.textContent = author
        cloth.append(authorEl)
      }
      front.append(cloth)
    }

    const spine = doc.createElement('div')
    spine.className = 'shelf-flight-face shelf-flight-spine'
    if (data.title) {
      const spineTitle = doc.createElement('span')
      spineTitle.className = 'book-title shelf-flight-spine-title'
      spineTitle.textContent = data.title
      spine.append(spineTitle)
    }

    const pageEdge = doc.createElement('div')
    pageEdge.className = 'shelf-flight-face shelf-flight-pageEdge'

    const back = doc.createElement('div')
    back.className = 'shelf-flight-face shelf-flight-back'
    const backCloth = doc.createElement('div')
    backCloth.className = 'shelf-flight-cloth shelf-flight-cloth--back'
    const backTitle = doc.createElement('p')
    backTitle.className = 'book-title shelf-flight-title'
    backTitle.textContent = data.title
    backCloth.append(backTitle)
    const author = data.authors?.length ? data.authors.join(', ') : data.author || null
    if (author) {
      const authorEl = doc.createElement('p')
      authorEl.className = 'figures shelf-flight-meta'
      authorEl.textContent = author
      backCloth.append(authorEl)
    }
    if (data.description) {
      const blurb = doc.createElement('p')
      blurb.className = 'shelf-flight-blurb'
      blurb.textContent = data.description
      backCloth.append(blurb)
    }
    if (data.isbnLabel || data.isbn13) {
      const isbn = doc.createElement('p')
      isbn.className = 'figures shelf-flight-meta'
      isbn.textContent = data.isbnLabel || data.isbn13 || ''
      backCloth.append(isbn)
    }
    back.append(backCloth)

    book.append(front, spine, pageEdge, back)
    stage.append(book)
    volumeEl.append(stage)
    cloneEl.append(volumeEl)
    layer.append(cloneEl)
    doc.body.append(layer)
    return { layer, cloneEl, volumeEl, img, removeImageListener }
  }

  function readLivePose(run: FlightRun, elements: SheetMotionElements | null): { turn: number; tilt: number; face: ShelfVolumeFace } {
    const live = findLiveVolume(run, elements)
    let face: ShelfVolumeFace = run.face
    if (live) {
      const rawFace = live.getAttribute('data-face')
      if (rawFace === 'front' || rawFace === 'back') face = rawFace
    }
    const turnRaw = live ? live.style.getPropertyValue('--volume-turn') : ''
    const tiltRaw = live ? live.style.getPropertyValue('--volume-tilt') : ''
    return {
      turn: clampShelfTurn(parseDeg(turnRaw, shelfFaceTurn(face))),
      tilt: clampShelfTilt(parseDeg(tiltRaw, 0)),
      face,
    }
  }

  function validRowMeasure(run: FlightRun, measure: ShelfRowSelectionMeasure | null): ShelfRowSelectionMeasure | null {
    if (!measure) return null
    if (!run.bookId || shelfMeasureProblem(measure, run.bookId)) return null
    const visibility = shelfMeasureVisibility(measure, env.viewport())
    if (visibility.reason) return null
    if (!shelfFaceQuad(measure, measure.face)) return null
    return measure
  }

  function measureHeldRow(run: FlightRun): ShelfRowSelectionMeasure | null {
    const live = validRowMeasure(run, safeMeasure(run.handle))
    if (live) return live
    if (run.source && !shelfMeasureProblem(run.source.measure, run.bookId ?? '')) return run.source.measure
    return null
  }

  function measureReleasedRow(run: FlightRun): ShelfRowSelectionMeasure | null {
    const trigger = run.request.trigger
    if (trigger && typeof HTMLElement !== 'undefined' && trigger instanceof HTMLElement && !trigger.isConnected) return null
    const live = safeMeasure(run.handle)
    if (!live) return null
    if (run.bookId && live.bookId !== run.bookId) return null
    return validRowMeasure(run, live)
  }

  /** The held row is still the same Book generation as the one the open flight measured (not a rebuilt or changed row). */
  function measureReturnRow(run: FlightRun): ShelfRowSelectionMeasure | null {
    const live = validRowMeasure(run, safeMeasure(run.handle))
    if (!live) return null
    if (!run.source || !sameShelfPose(run.source.measure, live)) return null
    return live
  }

  /**
   * The reverse needs its own Regal hold: the open handoff released the row so the
   * background lists could unfreeze, and Regal only reports invalidations while a
   * mesh is held. Reacquire it before measuring, subscribe while held, and verify
   * the live row is still the same generation; on any failure return null so the
   * leave fades to the visible 2D sheet/row instead of flying from a stale mesh.
   */
  function acquireReturnHold(run: FlightRun): ShelfRowSelectionMeasure | null {
    const handle = run.handle
    if (!handle || !run.source) return null
    let held = false
    try {
      held = handle.hold()
    } catch {
      held = false
    }
    if (!held) return null
    const lease = createShelfFlightLease(handle, (reason) => {
      if (run.cleanupDone || run.downgrading) return
      run.abortReason = reason
      run.aborted = true
      void downgradeRun(run, reason)
    })
    run.returnLease = lease
    const live = measureReturnRow(run)
    if (!live) {
      releaseReturnLease(run)
      return null
    }
    return live
  }

  function prepareElements(run: FlightRun, ctx: SheetMotionContext): SheetMotionElements {
    run.panelEl = ctx.elements.panel
    run.scrimEl = ctx.elements.scrim
    if (!run.enterCtx) run.enterCtx = ctx
    return ctx.elements
  }

  function waitTimer(run: FlightRun, ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      settleTimer(run, false)
      run.timerResolve = resolve
      run.timerId = env.setTimeout(() => {
        run.timerId = null
        const finish = run.timerResolve
        run.timerResolve = null
        finish?.(true)
      }, ms)
    })
  }

  function playFade(run: FlightRun, elements: SheetMotionElements, direction: 'enter' | 'leave'): Promise<boolean> {
    const motion = shelfFallbackMotion()
    const duration = motion.durationMs
    const travel = motion.travelPx
    run.phase = direction === 'enter' ? 'opening' : 'closing'
    const panel = elements.panel
    const scrim = elements.scrim
    if (panel) {
      run.panelTouched = true
      panel.style.transition = 'none'
      const frames =
        direction === 'enter'
          ? [
              { opacity: '0', transform: `translateY(${travel}px)` },
              { opacity: '1', transform: 'translateY(0)' },
            ]
          : [
              { opacity: '1', transform: 'translateY(0)' },
              { opacity: '0', transform: `translateY(${travel}px)` },
            ]
      try {
        run.animations.push(env.animate(panel, frames, { duration, easing: env.easing('standard'), fill: 'both' }))
      } catch {
        // CSS-less environments still get the timer and final state
      }
    }
    if (scrim) {
      const frames = direction === 'enter' ? [{ opacity: '0' }, { opacity: '1' }] : [{ opacity: '1' }, { opacity: '0' }]
      try {
        run.animations.push(env.animate(scrim, frames, { duration, easing: env.easing('standard'), fill: 'both' }))
      } catch {
        // ignore
      }
    }
    return waitTimer(run, duration)
  }

  async function fallbackEnter(run: FlightRun, ctx: SheetMotionContext): Promise<void> {
    const elements = prepareElements(run, ctx)
    clearPanelStyles(run)
    run.mode = '2d'
    run.phase = 'opening'
    if (!run.lease) {
      const handle = run.handle ?? (isShelfRowBookHandle(shelfBookHandleOf(run.request)) ? shelfBookHandleOf(run.request) : null)
      if (handle) {
        run.handle = handle
        run.lease = createShelfFlightLease(handle, (reason) => {
          run.abortReason = reason
          run.aborted = true
        })
      }
    }
    emit(run)
    const completed = await playFade(run, elements, 'enter')
    if (run.cleanupDone || run.disposed) return
    if (!completed || run.signalAborted) {
      resolveEnter(run)
      return
    }
    cancelAnimations(run)
    clearPanelStyles(run)
    releaseLease(run, null, 'finish')
    run.phase = 'open'
    run.progress = 1
    finishEnter(run)
  }

  function applyOpenFrame(run: FlightRun, elements: SheetMotionElements, progress: number): void {
    const q = clamp01(progress)
    run.progress = q
    const panel = elements.panel
    const scrim = elements.scrim
    if (panel) {
      run.panelTouched = true
      panel.style.transition = 'none'
      if (q >= 1) panel.style.removeProperty('transform')
      else panel.style.transform = `translateY(${(1 - q) * 100}%)`
    }
    if (scrim) {
      if (q >= 1) scrim.style.removeProperty('opacity')
      else scrim.style.opacity = `${q}`
    }
    const clone = run.clone
    if (clone && run.source && run.target) {
      const frame = shelfFlightFrame(run.source.measure, run.source.face, run.target, q)
      if (frame) clone.cloneEl.style.transform = q >= 1 || frame.identity ? '' : frame.css
      clone.volumeEl.style.setProperty('--volume-arrival', `${q}`)
    }
  }

  function startClock(
    run: FlightRun,
    duration: number,
    frame: (timeFraction: number) => void,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      stopClock(run)
      const start = env.now()
      let settled = false
      const finish = (completed: boolean) => {
        if (settled) return
        settled = true
        if (run.clockResolve === finish) run.clockResolve = null
        resolve(completed)
      }
      run.clockResolve = finish
      const tick = () => {
        run.raf = null
        if (run.cleanupDone || run.disposed) return finish(false)
        try {
          const elapsed = env.now() - start
          const t = duration <= 0 ? 1 : Math.min(1, Math.max(0, elapsed / duration))
          frame(t)
          if (t >= 1) return finish(true)
        } catch {
          return finish(false)
        }
        run.raf = env.raf(tick)
      }
      run.raf = env.raf(tick)
    })
  }

  async function runEnter(run: FlightRun, ctx: SheetMotionContext): Promise<void> {
    const elements = prepareElements(run, ctx)
    const request = run.request
    const handleRaw = shelfBookHandleOf(request)
    const bookId = options.bookId()
    run.phase = 'measuring'
    const reduced = env.reducedMotion()
    const readiness = shelfFlightReadiness({
      handle: handleRaw,
      bookId: bookId ?? '',
      viewport: env.viewport(),
      reducedMotion: reduced,
    })
    if (isShelfRowBookHandle(handleRaw)) run.handle = handleRaw
    if (shelfFlightMode(readiness) !== '3d' || !readiness.source || !readiness.handle || !bookId) {
      await fallbackEnter(run, ctx)
      return
    }
    run.handle = readiness.handle
    run.source = readiness.source
    run.bookId = bookId
    run.face = readiness.source.face
    run.measure = readiness.source.measure
    run.lease = createShelfFlightLease(readiness.handle, (reason) => {
      if (run.cleanupDone || run.downgrading) return
      run.abortReason = reason
      run.aborted = true
      if (run.phase !== 'measuring') void downgradeRun(run, reason)
    })
    // The final-layout sheet is hidden while its anchor is measured; no rest-frame flash before the clock starts.
    if (elements.panel) elements.panel.style.visibility = 'hidden'
    if (elements.scrim) elements.scrim.style.opacity = '0'

    await env.nextTick()
    await env.afterLayout()
    if (run.cleanupDone || run.disposed) return
    if (run.signalAborted) {
      resolveEnter(run)
      return
    }
    if (run.aborted || run.abortReason) {
      await fallbackEnter(run, ctx)
      return
    }
    const target = measureTarget(run, elements)
    if (!target) {
      await fallbackEnter(run, ctx)
      return
    }
    const startFrame = shelfFlightFrame(run.source.measure, run.source.face, target, 0)
    const data = options.volumeData()
    if (!startFrame || !data) {
      await fallbackEnter(run, ctx)
      return
    }
    run.volumeData = data
    run.target = target
    let clone: CloneHandle | null = null
    try {
      clone = createClone(run, target, data, run.source.face, shelfFaceTurn(run.source.face), 0)
    } catch {
      clone = null
    }
    if (!clone) {
      await fallbackEnter(run, ctx)
      return
    }
    run.clone = clone
    clone.cloneEl.style.transform = startFrame.identity ? '' : startFrame.css
    clone.layer.setAttribute('data-moving', '')
    hideHero(run, elements)
    run.mode = '3d'
    emit(run)
    installOpenListeners(run)
    run.phase = 'opening'
    run.progress = 0
    if (elements.panel) elements.panel.style.removeProperty('visibility')
    applyOpenFrame(run, elements, 0)

    const openEasing = env.easing('sheet')
    const completed = await startClock(run, SHELF_OPEN_MS, (t) => {
      applyOpenFrame(run, elements, progressAt(openEasing, t))
    })
    if (run.cleanupDone || run.disposed) {
      resolveEnter(run)
      return
    }
    if (!completed || run.signalAborted || run.downgrading) {
      if (!run.signalAborted && !run.downgrading) resolveEnter(run)
      return
    }
    if (!options.open()) {
      run.phase = run.mode === '3d' && run.clone ? 'interrupted' : 'done'
      resolveEnter(run)
      return
    }
    if (run.abortReason) {
      await downgradeRun(run, run.abortReason)
      return
    }
    const targetNow = measureTarget(run, elements)
    if (!targetNow || !run.target || !sameRect(targetNow, run.target)) {
      await downgradeRun(run, 'target-changed')
      return
    }
    // Handoff: release the source at the handoff, before the sheet settles and background lists unfreeze.
    releaseLease(run, null, 'finish')
    subscribeOpenInvalidation(run)
    watchLiveArtwork(run)
    removeClone(run)
    clearPanelStyles(run)
    revealHero(run)
    run.phase = 'open'
    run.progress = 1
    finishEnter(run)
  }

  async function downgradeEnter(run: FlightRun, ctx: SheetMotionContext | null): Promise<void> {
    const elements = currentElements(run, ctx)
    stopClock(run)
    settleTimer(run, false)
    cancelAnimations(run)
    releaseLease(run, run.abortReason ?? 'cancel', 'abort')
    removeOpenListeners(run)
    removeClone(run)
    run.mode = '2d'
    emit(run)
    run.phase = 'downgraded'
    await env.nextTick()
    if (run.cleanupDone || run.disposed) return
    revealHero(run)
    if (run.signalAborted || !options.open()) {
      if (elements && run.panelTouched) clearPanelStyles(run)
      resolveEnter(run)
      return
    }
    if (!elements) {
      resolveEnter(run)
      return
    }
    // A short 2D fade from the current rendered pose to rest, at most 6 px travel.
    const motion = shelfFallbackMotion()
    let completed = true
    if (run.panelTouched && elements.panel) {
      const currentTransform = elements.panel.style.transform || 'none'
      const currentOpacity = elements.panel.style.opacity || '1'
      const scrimOpacity = elements.scrim?.style.opacity || '1'
      elements.panel.style.transition = 'none'
      try {
        run.animations.push(
          env.animate(
            elements.panel,
            [
              { opacity: currentOpacity, transform: currentTransform },
              { opacity: '1', transform: 'translateY(0)' },
            ],
            { duration: motion.durationMs, easing: env.easing('standard'), fill: 'both' },
          ),
        )
      } catch {
        // ignore
      }
      if (elements.scrim) {
        try {
          run.animations.push(
            env.animate(elements.scrim, [{ opacity: scrimOpacity }, { opacity: '1' }], {
              duration: motion.durationMs,
              easing: env.easing('standard'),
              fill: 'both',
            }),
          )
        } catch {
          // ignore
        }
      }
      completed = await waitTimer(run, motion.durationMs)
      cancelAnimations(run)
      clearPanelStyles(run)
    } else {
      clearPanelStyles(run)
      completed = await playFade(run, elements, 'enter')
      if (run.cleanupDone || run.disposed) return
      if (!completed || run.signalAborted) {
        resolveEnter(run)
        return
      }
      cancelAnimations(run)
      clearPanelStyles(run)
    }
    if (!completed || run.cleanupDone || run.disposed) return
    run.phase = 'open'
    run.progress = 1
    finishEnter(run)
  }

  async function downgradeOpen(run: FlightRun): Promise<void> {
    releaseLease(run, run.abortReason ?? 'cancel', 'abort')
    removeOpenListeners(run)
    removeClone(run)
    run.mode = '2d'
    emit(run)
    await env.nextTick()
    if (run.cleanupDone || run.disposed) return
    revealHero(run)
    run.phase = 'open'
    run.progress = 1
  }

  async function downgradeLeave(run: FlightRun, ctx: SheetMotionContext | null): Promise<void> {
    const elements = currentElements(run, ctx)
    const leaveCtx = run.leaveCtx
    if (!elements || !leaveCtx) {
      cleanupRun(run)
      resolveLeave(run)
      return
    }
    stopClock(run)
    settleTimer(run, false)
    cancelAnimations(run)
    releaseReturnLease(run)
    releaseLease(run, run.abortReason ?? 'cancel', 'abort')
    removeOpenListeners(run)
    removeClone(run)
    clearPanelStyles(run)
    run.mode = '2d'
    emit(run)
    run.phase = 'closing'
    const completed = await playFade(run, elements, 'leave')
    if (run.cleanupDone || run.disposed) return
    if (!completed || run.signalAborted) {
      resolveLeave(run)
      cleanupRun(run)
      return
    }
    finishLeave(run)
    cleanupRun(run)
  }

  async function downgradeRun(run: FlightRun, reason: ShelfFlightAbortReason): Promise<void> {
    if (run.cleanupDone || run.disposed || run.downgrading) return
    run.downgrading = true
    run.abortReason = reason
    try {
      if (run.phase === 'measuring') {
        run.aborted = true
        return
      }
      if (run.phase === 'opening') {
        await downgradeEnter(run, run.enterCtx)
        return
      }
      if (run.phase === 'open' || run.phase === 'interrupted') {
        await downgradeOpen(run)
        return
      }
      if (run.phase === 'scroll-return' || run.phase === 'returning' || run.phase === 'closing') {
        await downgradeLeave(run, run.leaveCtx)
      }
    } finally {
      run.downgrading = false
    }
  }

  async function animateScrollReturn(run: FlightRun, body: HTMLElement): Promise<boolean> {
    run.phase = 'scroll-return'
    run.bodyGuardEl = body
    run.bodyGuardPointerEvents = body.style.pointerEvents
    body.style.pointerEvents = 'none'
    body.setAttribute('data-flight-guard', '')
    const startTop = body.scrollTop
    const ease = env.easing('standard')
    const completed = await startClock(run, SHELF_RETURN_SCROLL_MS, (t) => {
      body.scrollTop = startTop * (1 - progressAt(ease, t))
    })
    if (completed) body.scrollTop = 0
    restoreBodyGuard(run)
    return completed
  }

  function restoreBodyGuard(run: FlightRun): void {
    const body = run.bodyGuardEl
    if (!body) return
    run.bodyGuardEl = null
    body.style.pointerEvents = run.bodyGuardPointerEvents
    body.removeAttribute('data-flight-guard')
  }

  async function runLeave(run: FlightRun, ctx: SheetMotionContext): Promise<void> {
    prepareElements(run, ctx)
    const elements = ctx.elements
    if (run.mode !== '3d' || !run.handle) {
      cancelAnimations(run)
      clearPanelStyles(run)
      run.phase = 'closing'
      const completed = await playFade(run, elements, 'leave')
      if (run.cleanupDone || run.disposed) return
      if (completed && !run.signalAborted) finishLeave(run)
      else resolveLeave(run)
      cleanupRun(run)
      return
    }

    if (env.reducedMotion()) {
      await downgradeLeave(run, ctx)
      return
    }
    const held = Boolean(run.lease?.active)
    const midOpen = run.phase === 'interrupted' && Boolean(run.clone)
    // A handed-off open released its hold so the rows behind the sheet are live again.
    // Reacquire the row hold for the reverse (same generation, subscribed while held);
    // if it cannot be reacquired, fade to the visible 2D sheet/row, never a stale mesh.
    let rowMeasure: ShelfRowSelectionMeasure | null = held ? measureHeldRow(run) : acquireReturnHold(run)
    if (!rowMeasure) {
      releaseReturnLease(run)
      await downgradeLeave(run, ctx)
      return
    }
    let startQ = 1
    let turnStart = shelfFaceTurn(run.face)
    let tiltStart = 0
    if (run.clone) {
      startQ = clamp01(run.progress)
      turnStart = clampShelfTurn(parseDeg(run.clone.volumeEl.style.getPropertyValue('--volume-turn'), turnStart))
      tiltStart = clampShelfTilt(parseDeg(run.clone.volumeEl.style.getPropertyValue('--volume-tilt'), 0))
    } else {
      const pose = readLivePose(run, elements)
      run.face = pose.face
      turnStart = pose.turn
      tiltStart = pose.tilt
    }

    const body = elements.body
    if (body && body.scrollTop > 0.5) {
      const scrolled = await animateScrollReturn(run, body)
      if (!scrolled || run.cleanupDone || run.disposed || run.signalAborted) return
      if (run.downgrading) return
      if (!midOpen) {
        rowMeasure = held ? measureHeldRow(run) : measureReturnRow(run)
        if (!rowMeasure) {
          releaseReturnLease(run)
          await downgradeLeave(run, ctx)
          return
        }
      }
    }
    if (run.cleanupDone || run.disposed || run.signalAborted) return
    if (run.downgrading) return

    let target: ShelfRowRect | null
    if (midOpen) {
      target = run.target
    } else {
      target = measureTarget(run, elements)
    }
    if (!target) {
      await downgradeLeave(run, ctx)
      return
    }
    if (!run.clone) {
      const data = options.volumeData() ?? run.volumeData
      if (!data) {
        await downgradeLeave(run, ctx)
        return
      }
      let clone: CloneHandle | null = null
      try {
        clone = createClone(run, target, data, run.face, turnStart, tiltStart)
      } catch {
        clone = null
      }
      if (!clone) {
        await downgradeLeave(run, ctx)
        return
      }
      run.clone = clone
      clone.cloneEl.style.transform = ''
      clone.layer.setAttribute('data-moving', '')
      hideHero(run, elements)
    }
    run.target = target
    run.measure = rowMeasure
    run.phase = 'returning'
    const targetTurn = shelfFaceTurn(rowMeasure.face)
    const exitEasing = env.easing('exit')
    const completed = await startClock(run, SHELF_RETURN_MS, (t) => {
      const p = progressAt(exitEasing, t)
      const q = startQ * (1 - p)
      run.progress = q
      const clone = run.clone
      if (clone) {
        const frame = shelfFlightFrame(rowMeasure, rowMeasure.face, target, q)
        if (frame) clone.cloneEl.style.transform = q >= 1 || frame.identity ? '' : frame.css
        clone.volumeEl.style.setProperty('--volume-arrival', `${q}`)
        setClonePose(clone, turnStart + (targetTurn - turnStart) * p, tiltStart * (1 - p))
      }
      if (elements.panel) {
        elements.panel.style.transition = 'none'
        if (q <= 0) elements.panel.style.transform = `translateY(100%)`
        else elements.panel.style.transform = `translateY(${(1 - q) * 100}%)`
      }
      if (elements.scrim) elements.scrim.style.opacity = `${q}`
    })
    if (!completed || run.cleanupDone || run.disposed || run.signalAborted || run.downgrading) return
    removeClone(run)
    releaseReturnLease(run)
    releaseLease(run, null, 'dispose')
    run.phase = 'closing'
    finishLeave(run)
    cleanupRun(run)
  }

  function cleanupRun(run: FlightRun): void {
    if (run.cleanupDone) return
    run.cleanupDone = true
    run.disposed = true
    stopClock(run)
    settleTimer(run, false)
    cancelAnimations(run)
    removeOpenListeners(run)
    releaseReturnLease(run)
    removeClone(run)
    restoreBodyGuard(run)
    revealHero(run)
    clearPanelStyles(run)
    const cleanups = run.cleanups.splice(0)
    for (const cleanup of cleanups) {
      try {
        cleanup()
      } catch {
        // ignore teardown errors
      }
    }
    // Defensive pointer-capture release for any guard element that held the pointer.
    for (const element of [run.bodyGuardEl, run.heroHiddenEl, run.clone?.layer]) {
      const target = element as (HTMLElement & { hasPointerCapture?: (id: number) => boolean; releasePointerCapture?: (id: number) => void }) | undefined
      if (!target) continue
      try {
        if (typeof target.hasPointerCapture === 'function' && typeof target.releasePointerCapture === 'function' && target.hasPointerCapture(1)) {
          target.releasePointerCapture(1)
        }
      } catch {
        // ignore
      }
    }
    const lease = run.lease
    if (lease) {
      try {
        lease.dispose()
      } catch {
        // ignore
      }
    }
    if (run.moverDispose) {
      const disposeMover = run.moverDispose
      run.moverDispose = null
      try {
        disposeMover()
      } catch {
        // ignore
      }
    }
    run.phase = 'done'
    resolveEnter(run)
    resolveLeave(run)
    if (currentRun === run) currentRun = null
    if (!disposed) options.onChange?.({ mode: 'standard', volume: null })
    lastMode = 'standard'
  }

  function enterHook(ctx: SheetMotionContext): Promise<void> {
    const run = begin(ctx)
    if (!run) {
      ctx.done()
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      run.enterResolve = resolve
      void runEnter(run, ctx).catch(() => {
        if (run.cleanupDone || run.disposed) {
          resolveEnter(run)
          return
        }
        if (!options.open() || run.signalAborted) {
          run.phase = run.mode === '3d' && run.clone ? 'interrupted' : 'done'
          resolveEnter(run)
          return
        }
        if (run.phase === 'measuring' || run.phase === 'downgraded') {
          void fallbackEnter(run, ctx).catch(() => {
            if (!run.cleanupDone) cleanupRun(run)
            resolveEnter(run)
          })
          return
        }
        void downgradeRun(run, 'cancel')
      })
    })
  }

  function leaveHook(ctx: SheetMotionContext): Promise<void> {
    const run = currentRun
    if (!run || run.cleanupDone || run.disposed) {
      ctx.done()
      return Promise.resolve()
    }
    run.leaveCtx = ctx
    // An enter cancelled for Back mid-open is not a cancelled leave: the leave hook continues from the rendered pose.
    run.signalAborted = false
    run.panelEl = ctx.elements.panel
    run.scrimEl = ctx.elements.scrim
    return new Promise<void>((resolve) => {
      run.leaveResolve = resolve
      const onAbort = () => {
        if (run.cleanupDone || run.disposed) {
          resolveLeave(run)
          return
        }
        run.signalAborted = true
        stopClock(run)
        settleTimer(run, false)
        cleanupRun(run)
        resolveLeave(run)
      }
      if (ctx.signal.aborted) {
        onAbort()
        return
      }
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      run.cleanups.push(() => ctx.signal.removeEventListener('abort', onAbort))
      void (async () => {
        try {
          await runLeave(run, ctx)
        } catch {
          if (!run.cleanupDone) {
            stopClock(run)
            settleTimer(run, false)
            cancelAnimations(run)
            removeClone(run)
            removeOpenListeners(run)
            releaseLease(run, 'cancel', 'dispose')
            if (!run.signalAborted && !run.disposed) finishLeave(run)
            else resolveLeave(run)
            cleanupRun(run)
          }
        }
      })()
    })
  }

  function abort(reason: ShelfFlightAbortReason): void {
    const run = currentRun
    if (!run || run.cleanupDone || run.disposed) return
    if (run.phase === 'measuring') {
      run.aborted = true
      run.abortReason = reason
      return
    }
    if (run.mode !== '3d') return
    if (run.phase === 'interrupted') {
      if (reason === 'navigation' || reason === 'logout') void downgradeRun(run, reason)
      return
    }
    void downgradeRun(run, reason)
  }

  function setFace(face: ShelfVolumeFace): void {
    const run = currentRun
    if (!run || run.cleanupDone || run.disposed || run.mode !== '3d') return
    if (face !== 'front' && face !== 'back') return
    if (run.face === face) return
    run.face = face
    emit(run)
  }

  function settle(): void {
    const run = currentRun
    if (run && !run.cleanupDone) cleanupRun(run)
    if (currentRun === run) currentRun = null
  }

  function dispose(): void {
    disposed = true
    const run = currentRun
    currentRun = null
    if (run && !run.cleanupDone) cleanupRun(run)
  }

  return {
    enter: enterHook,
    leave: leaveHook,
    abort,
    setFace,
    settle,
    dispose,
    mode: () => (currentRun && !currentRun.cleanupDone ? currentRun.mode : lastMode),
    phase: () => (currentRun ? currentRun.phase : 'idle'),
  }
}

/**
 * Vue wrapper for DetailSheet: exposes the reactive hero-volume switch and
 * stable enter/leave hooks for UiSheet's coordinated motion.
 */
export function useShelfBookFlight(options: ShelfBookFlightOptions) {
  const volume = shallowVolumeRef()
  const controller = createShelfBookFlight({
    ...options,
    onChange: (state) => {
      volume.value = state.volume
      options.onChange?.(state)
    },
  })
  return {
    volume,
    enter: controller.enter,
    leave: controller.leave,
    abort: controller.abort,
    setFace: controller.setFace,
    settle: controller.settle,
    dispose: controller.dispose,
    mode: controller.mode,
    phase: controller.phase,
  }
}

function shallowVolumeRef() {
  return shallowRef<ShelfVolumeHero | null>(null)
}
