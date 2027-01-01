/**
 * The Book sheet's horizontal pager gesture and settle (docs/MOTION.md, Book
 * sheet pager): drag on the active sheet with an axis lock (vertical stays
 * UiSheet's scroll/dismiss), rubber band at the ends, velocity/distance settle
 * and direct style writes for the panel and peek cards. The Vue layer commits
 * the chosen Book; URL, history, scroll and focus stay in the controller.
 */
import { nextTick, onScopeDispose, ref, watch } from 'vue'
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { pagerAxis, pagerSettle, rubberBandOffset, type PagerDirection } from '~/utils/bookSheetPager'

export type BookSheetPagerOptions = {
  /** Whether the pager may be swiped now (list context, sheet open, no child layer above). */
  enabled: () => boolean
  nextKey: () => string | null
  prevKey: () => string | null
  /** Centre-to-centre distance, including the gap. */
  step: () => number
  panel: () => HTMLElement | null
  /** The two neighbour cards, so they follow the same drag and settle. */
  cards: () => (HTMLElement | null | undefined)[]
  /** Called once a page move commits, after the card has settled. */
  onCommit: (key: string) => void
  /** Called as a page move starts settling, before its animation or commit, so the host can decode the handoff artwork. */
  prepareCommit?: (key: string, direction: PagerDirection) => Promise<void> | void
}

type Sample = { x: number, time: number }

type Gesture = {
  pointerId: number
  startX: number
  startY: number
  axis: 'horizontal' | 'vertical' | null
  claimed: boolean
  rawDx: number
  offset: number
  step: number
  samples: Sample[]
  /** A drag that began while a settle was already running; its direction queues behind it. */
  deferred: boolean
}

const OWN_TOUCH = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-no-swipe], [data-book-pager-ignore]'

function isHorizontalScroller(element: HTMLElement): boolean {
  const { overflowX } = getComputedStyle(element)
  return (overflowX === 'auto' || overflowX === 'scroll') && element.scrollWidth > element.clientWidth + 1
}

/** Finger speed over the last 100 ms (px/ms, positive rightwards); zero when the finger has stopped. */
function horizontalVelocity(samples: readonly Sample[], now: number): number {
  const recent = samples.filter((sample) => now - sample.time <= 100)
  const first = recent[0]
  const last = recent[recent.length - 1]
  if (!first || !last || last.time === first.time) return 0
  if (now - last.time > 50) return 0
  return (last.x - first.x) / (last.time - first.time)
}

export function useBookSheetPager(options: BookSheetPagerOptions) {
  const dragging = ref(false)
  const settling = ref(false)
  let panel: HTMLElement | null = null
  let unbindPanel: (() => void) | null = null
  let detachWindow: (() => void) | null = null
  let gesture: Gesture | null = null
  let settleFinish: (() => void) | null = null
  let swallowedClickCleanup: (() => void) | null = null
  const queued: PagerDirection[] = []
  const MAX_QUEUE = 4

  const targetElements = (): HTMLElement[] => {
    const list: HTMLElement[] = []
    if (panel) list.push(panel)
    for (const card of options.cards()) {
      if (card && card !== panel) list.push(card)
    }
    return list
  }

  const incoming = ref<PagerDirection | null>(null)

  // A peek starts one inset below the live card. Drag and settle share exactly
  // the same endpoints, so promoting it doesn't change its position or tint.
  function pose(element: HTMLElement, offset: number, span: number) {
    const fraction = Math.min(1, Math.abs(offset) / span)
    const approaching = element.dataset.side === (offset < 0 ? 'next' : 'prev')
    const lift = approaching ? fraction : 0
    const drop = element === panel && (offset < 0 ? options.nextKey() : options.prevKey()) ? fraction : 0
    return {
      translate: `${offset}px calc(var(--spacing-md) * ${drop - lift})`,
      dim: String(1 - lift),
    }
  }

  function applyOffset(offset: number, span: number): void {
    incoming.value = offset < 0 ? 'next' : 'prev'
    for (const element of targetElements()) {
      const frame = pose(element, offset, span)
      element.style.translate = frame.translate
      const veil = element.querySelector<HTMLElement>(':scope > .book-sheet-peek-dim')
      if (veil) veil.style.opacity = frame.dim
    }
  }

  function clearOffset(): void {
    incoming.value = null
    for (const element of targetElements()) {
      element.style.removeProperty('translate')
      element.querySelector<HTMLElement>(':scope > .book-sheet-peek-dim')?.style.removeProperty('opacity')
    }
  }

  /** Slide one card over and commit its neighbour; false when there is no neighbour that way. */
  function play(direction: PagerDirection): boolean {
    if (settling.value || gesture || !panel || !options.enabled()) return false
    const key = direction === 'next' ? options.nextKey() : options.prevKey()
    if (!key) return false
    const span = Math.max(1, options.step())
    gesture = {
      pointerId: -1,
      startX: 0,
      startY: 0,
      axis: 'horizontal',
      claimed: true,
      rawDx: direction === 'next' ? -span : span,
      offset: 0,
      step: span,
      samples: [],
      deferred: false,
    }
    markDragging(false)
    settleTo(direction === 'next' ? -span : span, key)
    gesture = null
    return true
  }

  /** Run queued swipes one settle apart; after a commit the DOM needs a tick for its new neighbours. */
  function resumeQueue(): void {
    if (queued.length) void nextTick(drainQueue)
  }

  function drainQueue(): void {
    if (!options.enabled()) {
      queued.length = 0
      return
    }
    if (settling.value || gesture) return
    while (queued.length) {
      const direction = queued.shift()
      if (direction && play(direction)) return
    }
  }

  function enqueue(direction: PagerDirection): void {
    if (queued.length >= MAX_QUEUE) return
    queued.push(direction)
    if (!settling.value) resumeQueue()
  }

  function markDragging(value: boolean): void {
    dragging.value = value
    if (!panel) return
    if (value) panel.setAttribute('data-book-pager-dragging', '')
    else panel.removeAttribute('data-book-pager-dragging')
  }

  function cleanupSwallowClick(): void {
    swallowedClickCleanup?.()
    swallowedClickCleanup = null
  }

  /** Swallow the click the browser may send for a drag on the panel, never a later intentional tap elsewhere. */
  function swallowNextClick(): void {
    cleanupSwallowClick()
    const swallow = (event: Event) => {
      const target = event.target
      const inside = target instanceof Node && panel ? panel.contains(target) : false
      cleanupSwallowClick()
      if (!inside) return
      event.stopPropagation()
      event.preventDefault()
    }
    window.addEventListener('click', swallow, { capture: true })
    const timer = window.setTimeout(cleanupSwallowClick, 160)
    swallowedClickCleanup = () => {
      window.removeEventListener('click', swallow, true)
      window.clearTimeout(timer)
      swallowedClickCleanup = null
    }
  }

  function releaseCapture(pointerId: number): void {
    try {
      if (panel?.hasPointerCapture(pointerId)) panel.releasePointerCapture(pointerId)
    } catch {
      // Synthetic pointers or an already released capture.
    }
  }

  function removeWindowListeners(): void {
    detachWindow?.()
    detachWindow = null
  }

  function endGesture(cancelled: boolean): void {
    const active = gesture
    removeWindowListeners()
    if (!active) return
    releaseCapture(active.pointerId)
    if (active.axis === 'horizontal' && active.claimed) {
      if (!cancelled) swallowNextClick()
      const now = performance.now()
      const velocity = cancelled ? 0 : horizontalVelocity(active.samples, now)
      const step = active.step
      const direction: PagerDirection | null = cancelled ? null : pagerSettle(active.rawDx, velocity, step)
      if (active.deferred) {
        gesture = null
        if (direction) enqueue(direction)
        else resumeQueue()
        return
      }
      const targetKey = direction === 'next' ? options.nextKey() : direction === 'prev' ? options.prevKey() : null
      const targetOffset = direction && targetKey ? (direction === 'next' ? -step : step) : 0
      markDragging(false)
      if (targetKey && direction) settleTo(targetOffset, targetKey)
      else settleTo(0, null)
    } else if (active.deferred) {
      gesture = null
      resumeQueue()
      return
    } else {
      markDragging(false)
      clearOffset()
    }
    gesture = null
  }

  function settleTo(target: number, commitKey: string | null): void {
    const elements = targetElements()
    const animate = !prefersReducedMotion() && typeof elements[0]?.animate === 'function' && typeof requestAnimationFrame !== 'undefined'
    settling.value = true
    panel?.setAttribute('data-book-pager-settling', '')
    let finished = false
    let animations: Animation[] = []
    let timer = 0
    const direction: PagerDirection | null = commitKey ? (target < 0 ? 'next' : 'prev') : null
    const prepared = commitKey && direction ? options.prepareCommit?.(commitKey, direction) : undefined
    const preparation = prepared?.catch(() => undefined)
    const finish = (commit: boolean) => {
      if (finished) return
      finished = true
      window.clearTimeout(timer)
      settleFinish = null
      for (const animation of animations) {
        try {
          animation.cancel()
        } catch {
          // already finished
        }
      }
      animations = []
      clearOffset()
      settling.value = false
      if (!panel) {
        queued.length = 0
        return
      }
      panel.removeAttribute('data-book-pager-settling')
      panel.removeAttribute('data-book-pager-dragging')
      if (commit && commitKey) options.onCommit(commitKey)
      resumeQueue()
    }
    const complete = () => {
      if (preparation) void preparation.then(() => finish(true))
      else finish(true)
    }
    settleFinish = () => finish(false)
    if (!animate) {
      complete()
      return
    }
    const duration = Math.max(1, durationToken('standard'))
    const timing = { duration, easing: easingToken('sheet'), fill: 'both' } as const
    const span = gesture?.step ?? options.step()
    const offset = gesture?.offset ?? 0
    if (direction) incoming.value = direction
    for (const element of elements) {
      const from = pose(element, offset, span)
      const to = pose(element, target, span)
      animations.push(element.animate([{ translate: from.translate }, { translate: to.translate }], timing))
      const veil = element.querySelector<HTMLElement>(':scope > .book-sheet-peek-dim')
      if (veil) animations.push(veil.animate([{ opacity: from.dim }, { opacity: to.dim }], timing))
    }
    timer = window.setTimeout(complete, duration + 90)
    void Promise.all(animations.map((animation) => animation.finished.catch(() => undefined))).then(complete)
  }

  function onPointerDown(event: PointerEvent): void {
    cleanupSwallowClick()
    if (!panel || !options.enabled()) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (gesture) {
      // A second finger cancels the gesture in progress instead of being taken over.
      endGesture(true)
      return
    }
    if (!event.isPrimary && event.pointerType !== 'mouse') return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (!target) return
    if (target.closest(OWN_TOUCH)) return
    const nestedDialog = target.closest('[role="dialog"]')
    if (nestedDialog && nestedDialog !== panel) return
    for (let el: HTMLElement | null = target; el && el !== panel; el = el.parentElement) {
      if (isHorizontalScroller(el)) return
    }
    gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      axis: null,
      claimed: false,
      rawDx: 0,
      offset: 0,
      step: Math.max(1, options.step()),
      samples: [{ x: event.clientX, time: event.timeStamp || performance.now() }],
      deferred: settling.value,
    }
    const move = (moveEvent: PointerEvent) => onPointerMove(moveEvent)
    const up = (upEvent: PointerEvent) => {
      if (!gesture || upEvent.pointerId !== gesture.pointerId) return
      endGesture(false)
    }
    const cancel = (cancelEvent: PointerEvent) => {
      if (!gesture || cancelEvent.pointerId !== gesture.pointerId) return
      endGesture(true)
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    detachWindow = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }

  function onPointerMove(event: PointerEvent): void {
    const active = gesture
    if (!active || event.pointerId !== active.pointerId) return
    const time = event.timeStamp || performance.now()
    active.samples.push({ x: event.clientX, time })
    if (active.samples.length > 12) active.samples.shift()
    const dx = event.clientX - active.startX
    const dy = event.clientY - active.startY
    if (!active.axis) {
      active.axis = pagerAxis(dx, dy)
      if (!active.axis) return
      if (active.axis === 'vertical') return
    }
    if (active.axis !== 'horizontal') return
    if (event.cancelable) event.preventDefault()
    if (!active.claimed) {
      active.claimed = true
      if (!active.deferred) markDragging(true)
      try {
        panel?.setPointerCapture(event.pointerId)
      } catch {
        // Windows/older WebKit: window listeners still receive the moves.
      }
    }
    active.rawDx = dx
    if (active.deferred) return
    const direction: PagerDirection = dx < 0 ? 'next' : 'prev'
    const hasTarget = direction === 'next' ? Boolean(options.nextKey()) : Boolean(options.prevKey())
    active.offset = hasTarget ? dx : rubberBandOffset(dx, active.step)
    applyOffset(active.offset, active.step)
  }


  /** Abort any drag or settle without committing (sheet closed, a child layer opened, source changed). */
  function cancel(): void {
    queued.length = 0
    removeWindowListeners()
    if (gesture) {
      releaseCapture(gesture.pointerId)
      gesture = null
    }
    markDragging(false)
    settleFinish?.()
    clearOffset()
    settling.value = false
    panel?.removeAttribute('data-book-pager-settling')
    panel?.removeAttribute('data-book-pager-dragging')
  }

  /** Single-tap / keyboard paging: slides one card over and commits the neighbour. */
  function step(direction: PagerDirection): void {
    if (!panel || !options.enabled() || gesture) return
    if (settling.value) {
      enqueue(direction)
      return
    }
    play(direction)
  }

  /** A swipe can start on the arriving card while the active panel is still sliding. */
  function onWindowPointerDown(event: PointerEvent): void {
    if (!panel || !settling.value || gesture) return
    if (event.target instanceof Node && panel.contains(event.target)) return
    onPointerDown(event)
  }
  function bindPanel(element: HTMLElement | null): void {
    unbindPanel?.()
    unbindPanel = null
    panel = element
    if (!element) return
    element.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerdown', onWindowPointerDown, { passive: true })
    unbindPanel = () => {
      element.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerdown', onWindowPointerDown)
    }
  }

  watch(
    () => options.panel(),
    (element) => {
      if (panel && panel !== element) cancel()
      bindPanel(element)
    },
    { immediate: true },
  )
  watch(
    () => options.enabled(),
    (enabled) => {
      if (!enabled) cancel()
    },
  )

  onScopeDispose(() => {
    cancel()
    swallowedClickCleanup?.()
    unbindPanel?.()
    panel = null
  })

  return { dragging, settling, incoming, step, cancel }
}
