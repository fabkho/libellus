/**
 * The Book sheet's 2D cover-origin morph (docs/MOTION.md, Book sheet grows out
 * of its cover): the tapped cover flies into the hero while the panel clips open
 * from that cover's box; closing reverses to the active origin cover or falls
 * back. Framework-light controller reusing the page-flight snapshot/FLIP engine.
 */
import { addMover, durationToken, easingToken } from '#layers/ui/app/utils/motion'
import type { Box } from '~/utils/flight'
import { coverClipPath, captureCoverSource, measureBox, morphTransform, type CapturedCoverSource } from '~/utils/bookSheetCover'
import { findBookSheetCloseTarget, type BookSheetCloseTarget } from '~/utils/bookSheetCloseTarget'
import type { BookOpen } from '~/utils/bookSheet'

export const COVER_GROW_EARLY = 0.2
export const COVER_GROW_LATE = 0.76
export const COVER_GROW_HEADER = 0.36

export type CoverMotionContext = {
  phase: 'enter' | 'leave'
  elements: { panel: HTMLElement; scrim: HTMLElement | null; header: HTMLElement | null; body: HTMLElement | null }
  signal: AbortSignal
  done: () => void
}

type AnimationLike = { cancel: () => void; finished: Promise<unknown> }

export type CoverMotionEnv = {
  window: Window | null
  document: Document | null
  animate: (element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => AnimationLike
  supportsAnimate: (element: HTMLElement) => boolean
  setTimeout: (callback: () => void, ms: number) => number
  clearTimeout: (id: number) => void
  requestAnimationFrame: (callback: (time: number) => void) => number
  cancelAnimationFrame: (id: number) => void
  reducedMotion: () => boolean
  addMover: (moving: () => boolean) => () => void
  duration: (name: string) => number
  easing: (name: string) => string
  findCloseCover: (request: BookOpen) => BookSheetCloseTarget | null
}

export type BookSheetCoverMotionOptions = {
  request: () => BookOpen | null
  open: () => boolean
  /** The clone layer's z index (above the sheet panel, below the next layer's scrim). */
  stackZ: () => number
  /** Applies the pager's rest inset/dataset on the panel before measuring. */
  preparePanel?: (panel: HTMLElement) => void
  /** Called once the cover flight layer and all clones/styles are gone. */
  onSettle?: () => void
  /** Current origin page context (route fullPath + Search open) for close-target validation. */
  originContext?: () => string
  env?: Partial<CoverMotionEnv>
}

export type BookSheetCoverMotionController = {
  enter: (ctx: CoverMotionContext) => Promise<void>
  leave: (ctx: CoverMotionContext) => Promise<void>
  abort: (reason: string) => void
  settle: () => void
  dispose: () => void
}

const HIDDEN = 'data-book-sheet-hidden'

function defaultEnv(options: BookSheetCoverMotionOptions): CoverMotionEnv {
  const win = typeof window !== 'undefined' ? window : null
  const doc = typeof document !== 'undefined' ? document : null
  const reducedMotion = () => Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false)
  return {
    window: win,
    document: doc,
    supportsAnimate: (element) => typeof element.animate === 'function',
    animate: (element, frames, options) => {
      if (typeof element.animate !== 'function') return { cancel: () => undefined, finished: Promise.resolve() }
      const animation = element.animate(frames, options)
      return { cancel: () => animation.cancel(), finished: animation.finished.catch(() => undefined) }
    },
    setTimeout: (callback, ms) => window.setTimeout(callback, ms) as unknown as number,
    clearTimeout: (id) => window.clearTimeout(id),
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    cancelAnimationFrame: (id) => window.cancelAnimationFrame(id),
    reducedMotion,
    addMover: (moving) => addMover(moving),
    duration: (name) => durationToken(name),
    easing: (name) => easingToken(name),
    findCloseCover: (request) =>
      findBookSheetCloseTarget(request, {
        document: doc,
        window: win,
        originContext: options.originContext,
        reducedMotion,
      }),
  }
}

type Run = {
  token: number
  phase: 'enter' | 'leave' | 'done'
  ctx: CoverMotionContext
  layer: HTMLElement | null
  fly: HTMLElement | null
  copy: HTMLElement | null
  animations: AnimationLike[]
  timers: number[]
  raf: number | null
  moverDispose: (() => void) | null
  aborted: boolean
  resolved: boolean
  cleanups: (() => void)[]
  onResolved: (() => void) | null
  abortHandler: (() => void) | null
}

type TimedAnimation = { element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions }

// Custom properties still contain calc()/max() in computed styles. Let the browser resolve
// the same safe-area and pager insets as the scroll timeline, in the panel's own coordinates.
const REST_CLIP = 'inset(var(--book-sheet-rest-top, 0px) var(--book-sheet-rest-side, 0px) 0 round var(--radius-book-sheet) var(--radius-book-sheet) 0 0)'

function heroTargetOf(body: HTMLElement | null): HTMLElement | null {
  if (!body) return null
  return (
    body.querySelector<HTMLElement>('[data-testid="book.sheet.heroAnchor"]')
    ?? body.querySelector<HTMLElement>('[data-testid="book.cover"] [data-cover]')
    ?? body.querySelector<HTMLElement>('[data-testid="book.cover"]')
    ?? body.querySelector<HTMLElement>('[data-flight-stand-in]')
  )
}

function heroLiveCover(body: HTMLElement | null): HTMLElement | null {
  if (!body) return null
  // Hide the whole hero box (not only the inner sheet inside the 3D flip wrapper).
  return (
    body.querySelector<HTMLElement>('[data-testid="book.cover"]')
    ?? body.querySelector<HTMLElement>('[data-flight-stand-in]')
  )
}

function coverSheetOf(element: HTMLElement): HTMLElement {
  return element.querySelector<HTMLElement>('[data-cover]') ?? element
}

export function createBookSheetCoverMotion(options: BookSheetCoverMotionOptions): BookSheetCoverMotionController {
  const env: CoverMotionEnv = { ...defaultEnv(options), ...options.env }
  let sequence = 0
  let current: Run | null = null
  let disposed = false

  function makeRun(phase: 'enter' | 'leave', ctx: CoverMotionContext): Run {
    return {
      token: ++sequence,
      phase,
      ctx,
      layer: null,
      fly: null,
      copy: null,
      animations: [],
      timers: [],
      raf: null,
      moverDispose: null,
      aborted: false,
      resolved: false,
      cleanups: [],
      onResolved: null,
      abortHandler: null,
    }
  }

  function setStyle(run: Run, element: HTMLElement, property: string, value: string): void {
    const previous = element.style.getPropertyValue(property)
    const priority = element.style.getPropertyPriority(property)
    element.style.setProperty(property, value)
    run.cleanups.push(() => {
      if (previous) element.style.setProperty(property, previous, priority)
      else element.style.removeProperty(property)
    })
  }

  function hide(run: Run, element: HTMLElement | null): void {
    if (!element || !element.isConnected) return
    element.setAttribute(HIDDEN, '')
    run.cleanups.push(() => element.removeAttribute(HIDDEN))
  }

  function unhide(element: HTMLElement | null): void {
    element?.removeAttribute(HIDDEN)
  }

  function cancelAnimations(run: Run): void {
    for (const animation of run.animations.splice(0)) {
      try {
        animation.cancel()
      } catch {
        // already finished/cancelled
      }
    }
  }

  function clearTimers(run: Run): void {
    for (const timer of run.timers.splice(0)) env.clearTimeout(timer)
    if (run.raf !== null) {
      env.cancelAnimationFrame(run.raf)
      run.raf = null
    }
  }

  function cleanupRun(run: Run): void {
    if (run.phase === 'done') return
    run.phase = 'done'
    cancelAnimations(run)
    clearTimers(run)
    run.layer?.remove()
    run.layer = null
    run.fly = null
    run.copy = null
    for (const undo of run.cleanups.splice(0).reverse()) {
      try {
        undo()
      } catch {
        // cleanup never throws out of a motion hook
      }
    }
    run.moverDispose?.()
    run.moverDispose = null
    if (run.abortHandler) {
      try {
        run.ctx.signal.removeEventListener('abort', run.abortHandler)
      } catch {
        // noop
      }
      run.abortHandler = null
    }
    options.onSettle?.()
  }

  function settleRun(run: Run, callDone: boolean): void {
    if (run.resolved) return
    run.resolved = true
    if (!callDone) run.aborted = true
    cleanupRun(run)
    if (callDone && !run.aborted && !disposed) {
      try {
        run.ctx.done()
      } catch {
        // never throw out of a motion hook
      }
    }
    if (current === run) current = null
    const resolve = run.onResolved
    run.onResolved = null
    resolve?.()
  }

  /** Runs animations with a bounded end (timer + finished); `onDone` runs once. */
  function runAnimations(run: Run, specs: TimedAnimation[], duration: number, onDone: () => void): void {
    let finished = false
    const complete = () => {
      if (finished) return
      finished = true
      for (const timer of run.timers.splice(0)) env.clearTimeout(timer)
      cancelAnimations(run)
      if (current !== run || run.resolved || run.aborted || disposed) return
      onDone()
    }
    const created: AnimationLike[] = []
    for (const spec of specs) {
      if (!env.supportsAnimate(spec.element)) continue
      try {
        const animation = env.animate(spec.element, spec.frames, spec.options)
        created.push(animation)
        run.animations.push(animation)
      } catch {
        // skip an element that cannot animate; still complete once
      }
    }
    if (!created.length) {
      complete()
      return
    }
    const longest = specs.reduce((max, spec) => Math.max(max, Number(spec.options.delay ?? 0) + Number(spec.options.duration ?? duration)), duration)
    const timer = env.setTimeout(complete, longest + 120)
    run.timers.push(timer)
    Promise.all(created.map((animation) => animation.finished.catch(() => undefined))).then(complete, complete)
  }

  function fallbackEnter(run: Run, ctx: CoverMotionContext): void {
    const { panel, scrim } = ctx.elements
    if (!env.supportsAnimate(panel)) {
      settleRun(run, true)
      return
    }
    const duration = Math.max(1, env.duration('sheet'))
    const easing = env.easing('sheet')
    setStyle(run, panel, 'transform', 'translateY(100%)')
    if (scrim) setStyle(run, scrim, 'opacity', '0')
    runAnimations(run, [
      { element: panel, frames: [{ transform: 'translateY(100%)' }, { transform: 'none' }], options: { duration, easing, fill: 'both' } },
      ...(scrim ? [{ element: scrim, frames: [{ opacity: '0' }, { opacity: '1' }], options: { duration, easing: env.easing('standard'), fill: 'both' as const } }] : []),
    ], duration, () => settleRun(run, true))
  }

  function fallbackLeave(run: Run, ctx: CoverMotionContext): void {
    const { panel, scrim } = ctx.elements
    if (!env.supportsAnimate(panel)) {
      settleRun(run, true)
      return
    }
    const duration = Math.max(1, env.duration('sheet-exit'))
    const easing = env.easing('exit')
    const start = panel.style.transform || 'none'
    runAnimations(run, [
      { element: panel, frames: [{ transform: start }, { transform: 'translateY(100%)' }], options: { duration, easing, fill: 'both' } },
      ...(scrim ? [{ element: scrim, frames: [{ opacity: scrim.style.opacity || '1' }, { opacity: '0' }], options: { duration, easing, fill: 'both' as const } }] : []),
    ], duration, () => settleRun(run, true))
  }

  function buildLayer(run: Run, z: number, box: Box, copySource: HTMLElement, radius: string): void {
    const doc = env.document
    if (!doc) return
    const layer = doc.createElement('div')
    layer.className = 'book-cover-flight-layer'
    Object.assign(layer.style, { position: 'fixed', inset: '0', pointerEvents: 'none', contain: 'layout paint', zIndex: `${z}` })
    layer.setAttribute('aria-hidden', 'true')
    layer.setAttribute('inert', '')
    layer.dataset.testid = 'book.sheet.coverFlightLayer'
    const fly = doc.createElement('div')
    fly.className = 'book-cover-flight'
    Object.assign(fly.style, {
      position: 'fixed',
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
      transformOrigin: '0 0',
      willChange: 'transform',
    })
    fly.dataset.testid = 'book.sheet.coverFlight'
    const copy = copySource.cloneNode(true) as HTMLElement
    copy.classList.add('book-cover-flight-copy')
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      node.removeAttribute('data-book-cover-key')
      node.removeAttribute('data-book-flight-id')
    }
    Object.assign(copy.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', borderRadius: radius, margin: '0' })
    fly.appendChild(copy)
    layer.appendChild(fly)
    doc.body.appendChild(layer)
    run.layer = layer
    run.fly = fly
    run.copy = copy
    run.cleanups.push(() => {
      layer.remove()
    })
  }

  function startMorph(run: Run, ctx: CoverMotionContext, source: CapturedCoverSource, hero: HTMLElement): void {
    const doc = env.document
    const { panel, scrim, header, body } = ctx.elements
    const panelBox = measureBox(panel)
    const targetBox = measureBox(hero)
    if (!doc || !panelBox || !targetBox) {
      fallbackEnter(run, ctx)
      return
    }
    const heroCover = heroLiveCover(body)
    const heroSheet = heroCover ? coverSheetOf(heroCover) : null
    const targetRadius = heroSheet ? getComputedStyle(heroSheet).borderRadius || '12px' : '12px'
    const measure = body?.querySelector<HTMLElement>('.book-sheet-measure') ?? null
    // The cover leads a short, strongly decelerating expansion. Chrome fades independently.
    const grow = Math.round((env.duration('standard') + env.duration('sheet')) / 2)
    const coverDuration = Math.max(1, Math.round(grow * 0.9))
    const scrimDuration = Math.max(1, env.duration('quick'))
    const contentDelay = Math.round(grow * 0.22)
    const contentDuration = Math.max(1, Math.round(grow * 0.62))
    const headerDelay = grow + env.duration('instant')
    const headerDuration = Math.max(1, env.duration('standard'))
    const easing = env.easing('sheet')
    const startClip = coverClipPath(panelBox, source.rect, source.radius)
    buildLayer(run, options.stackZ(), targetBox, source.copy, source.radius)
    hide(run, source.element)
    const measureBoxAtRest = measureBox(measure)
    if (!measureBoxAtRest) hide(run, heroCover)
    if (measure) setStyle(run, measure, 'opacity', '0')
    if (header) setStyle(run, header, 'opacity', '0')
    if (scrim) setStyle(run, scrim, 'opacity', '0')
    setStyle(run, panel, 'will-change', 'clip-path')
    const fly = run.fly
    const copy = run.copy
    if (!fly || !copy) {
      settleRun(run, true)
      return
    }
    const travel = [{ transform: morphTransform(targetBox, source.rect, 0) }, { transform: 'none' }]
    const flight = { duration: coverDuration, easing, fill: 'backwards' } as const
    const animations: TimedAnimation[] = [
      { element: panel, frames: [{ clipPath: startClip }, { clipPath: REST_CLIP }], options: { duration: grow, easing, fill: 'backwards' } },
      { element: fly, frames: travel, options: flight },
      { element: copy, frames: [{ borderRadius: source.radius }, { borderRadius: targetRadius }], options: { duration: coverDuration, easing, fill: 'both' } },
    ]
    if (scrim) animations.push({ element: scrim, frames: [{ opacity: '0' }, { opacity: '1' }], options: { duration: scrimDuration, easing: env.easing('standard'), fill: 'both' } })
    if (measure && measureBoxAtRest) {
      // Scale the body around the jacket's top left, not the centre of a long scroller.
      // Both covers now share every frame, so the thumbnail can dissolve before the chrome arrives.
      setStyle(run, measure, 'transform-origin', `${targetBox.left - measureBoxAtRest.left}px ${targetBox.top - measureBoxAtRest.top}px`)
      animations.push({ element: measure, frames: travel, options: flight })
      animations.push({
        element: fly,
        frames: [{ opacity: '1' }, { opacity: '0' }],
        options: { delay: contentDelay + contentDuration / 2, duration: env.duration('instant'), fill: 'both' },
      })
    }
    if (measure) {
      animations.push({
        element: measure,
        frames: [{ opacity: '0' }, { opacity: '1' }],
        options: { duration: contentDuration, delay: contentDelay, easing: env.easing('standard'), fill: 'both' },
      })
    }
    if (header) {
      animations.push({
        element: header,
        frames: [{ opacity: '0' }, { opacity: '1' }],
        options: { duration: headerDuration, delay: headerDelay, easing: env.easing('standard'), fill: 'both' },
      })
    }
    // A quick swipe or scroll takes over immediately; never leave a stationary clone above it.
    const land = () => settleRun(run, true)
    panel.addEventListener('pointerdown', land, { once: true, capture: true })
    run.cleanups.push(() => panel.removeEventListener('pointerdown', land, true))
    runAnimations(run, animations, headerDelay + headerDuration, land)
  }

  function enter(ctx: CoverMotionContext): Promise<void> {
    if (disposed) {
      ctx.done()
      return Promise.resolve()
    }
    if (current) settleRun(current, false)
    const request = options.request()
    const run = makeRun('enter', ctx)
    current = run
    run.moverDispose = env.addMover(() => current === run && run.phase !== 'done')
    const promise = new Promise<void>((resolvePromise) => {
      run.onResolved = resolvePromise
    })
    const onAbort = () => settleRun(run, false)
    run.abortHandler = onAbort
    if (ctx.signal.aborted) {
      onAbort()
      return promise
    }
    ctx.signal.addEventListener('abort', onAbort, { once: true })
    try {
      options.preparePanel?.(ctx.elements.panel)
    } catch {
      // noop
    }
    if (env.reducedMotion()) {
      settleRun(run, true)
      return promise
    }
    const source = request?.cover
    if (!source) {
      fallbackEnter(run, ctx)
      return promise
    }
    let waited = 0
    const waitHero = () => {
      if (run.aborted || run.phase === 'done' || run.resolved) return
      const target = heroTargetOf(ctx.elements.body)
      if (target && measureBox(target)) {
        startMorph(run, ctx, source, target)
        return
      }
      waited += 16
      if (waited > 600) {
        // Keep the base transition moving even without a measurable hero.
        fallbackEnter(run, ctx)
        return
      }
      run.raf = env.requestAnimationFrame(() => {
        run.raf = null
        waitHero()
      })
    }
    waitHero()
    return promise
  }

  function leave(ctx: CoverMotionContext): Promise<void> {
    if (disposed) {
      ctx.done()
      return Promise.resolve()
    }
    if (current) settleRun(current, false)
    const run = makeRun('leave', ctx)
    current = run
    run.moverDispose = env.addMover(() => current === run && run.phase !== 'done')
    const promise = new Promise<void>((resolvePromise) => {
      run.onResolved = resolvePromise
    })
    const onAbort = () => settleRun(run, false)
    run.abortHandler = onAbort
    if (ctx.signal.aborted) {
      onAbort()
      return promise
    }
    ctx.signal.addEventListener('abort', onAbort, { once: true })
    if (env.reducedMotion()) {
      settleRun(run, true)
      return promise
    }
    const request = options.request()
    const dest = request ? env.findCloseCover(request) : null
    const panelBox = measureBox(ctx.elements.panel)
    const liveHero = heroLiveCover(ctx.elements.body)
    const targetBox = dest ? (dest.box ?? measureBox(dest.cover)) : null
    if (!dest || !panelBox || !targetBox || !liveHero) {
      fallbackLeave(run, ctx)
      return promise
    }
    const clip = getComputedStyle(ctx.elements.panel).clipPath
    const startClip = clip && clip !== 'none' ? clip : REST_CLIP
    const targetRadius = getComputedStyle(dest.cover).borderRadius || '12px'
    const endClip = coverClipPath(panelBox, targetBox, targetRadius)
    const heroBox = measureBox(liveHero) ?? targetBox
    const heroSheet = coverSheetOf(liveHero)
    let copySource: HTMLElement
    try {
      copySource = captureCoverSource(heroSheet)?.copy ?? liveHero
    } catch {
      copySource = liveHero
    }
    buildLayer(run, options.stackZ(), targetBox, copySource, targetRadius)
    hide(run, dest.cover)
    hide(run, liveHero)
    const measure = ctx.elements.body?.querySelector<HTMLElement>('.book-sheet-measure') ?? null
    const header = ctx.elements.header
    const scrim = ctx.elements.scrim
    const grow = Math.max(1, env.duration('standard'))
    const coverDuration = Math.max(1, Math.round(grow * 0.9))
    // Text/chrome clear before the shrinking clip window can slice them.
    const fadeDuration = Math.max(1, Math.round(grow * 0.2))
    const easing = env.easing('sheet')
    if (measure) setStyle(run, measure, 'opacity', '1')
    if (header) setStyle(run, header, 'opacity', '1')
    setStyle(run, ctx.elements.panel, 'clip-path', startClip)
    const fly = run.fly
    const copy = run.copy
    if (!fly || !copy) {
      settleRun(run, true)
      return promise
    }
    const animations: TimedAnimation[] = [
      { element: ctx.elements.panel, frames: [{ clipPath: startClip }, { clipPath: endClip }], options: { duration: grow, easing, fill: 'both' } },
      {
        element: fly,
        frames: [
          { transform: morphTransform(targetBox, heroBox, 0) },
          { transform: morphTransform(targetBox, heroBox, 0.55), offset: 0.55 },
          { transform: 'none' },
        ],
        options: { duration: coverDuration, easing, fill: 'both' },
      },
      ...(measure ? [{ element: measure, frames: [{ opacity: '1' }, { opacity: '0' }], options: { duration: fadeDuration, easing: env.easing('standard'), fill: 'both' as const } }] : []),
      ...(header ? [{ element: header, frames: [{ opacity: '1' }, { opacity: '0' }], options: { duration: fadeDuration, easing: env.easing('standard'), fill: 'both' as const } }] : []),
      ...(scrim ? [{ element: scrim, frames: [{ opacity: scrim.style.opacity || '1' }, { opacity: '0' }], options: { duration: grow, easing: env.easing('standard'), fill: 'both' as const } }] : []),
    ]
    runAnimations(run, animations, grow, () => {
      unhide(dest.cover)
      settleRun(run, true)
    })
    return promise
  }

  function abort(_reason: string): void {
    if (!current) return
    const run = current
    // A leaf close already in flight is the desired end state; a navigation guard arriving
    // mid-leave must not cancel its slide-down and leave the sheet half open.
    if (run.phase === 'leave' && !run.layer) return
    run.aborted = true
    settleRun(run, false)
  }

  function settle(): void {
    if (!current) return
    settleRun(current, false)
  }

  function dispose(): void {
    disposed = true
    if (current) {
      const run = current
      run.aborted = true
      run.resolved = true
      cleanupRun(run)
      current = null
      const resolve = run.onResolved
      run.onResolved = null
      resolve?.()
    }
  }

  return { enter, leave, abort, settle, dispose }
}

/** Vue wrapper for DetailSheet: stable enter/leave hooks for UiSheet's coordinated motion. */
export function useBookSheetCoverMotion(options: BookSheetCoverMotionOptions) {
  const controller = createBookSheetCoverMotion(options)
  return {
    enter: controller.enter,
    leave: controller.leave,
    abort: controller.abort,
    settle: controller.settle,
    dispose: controller.dispose,
  }
}
