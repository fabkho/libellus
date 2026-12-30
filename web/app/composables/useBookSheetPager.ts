/**
 * The Book sheet's horizontal pager gesture and settle (docs/MOTION.md, Book
 * sheet pager): drag on the active sheet with an axis lock (vertical stays
 * UiSheet's scroll/dismiss), rubber band at the ends, velocity/distance settle
 * and direct style writes for the panel and peek cards. The Vue layer commits
 * the chosen Book; URL, history, scroll and focus stay in the controller.
 */
import { onScopeDispose, ref, watch } from 'vue'
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { pagerAxis, pagerSettle, rubberBandOffset, type PagerDirection } from '~/utils/bookSheetPager'

export type BookSheetPagerOptions = {
  /** Whether the pager may be swiped now (list context, sheet open, no child layer above). */
  enabled: () => boolean
  nextKey: () => string | null
  prevKey: () => string | null
  /** Width of one sheet card (the track step). */
  step: () => number
  panel: () => HTMLElement | null
  /** The two neighbour cards, so they follow the same drag and settle. */
  cards: () => (HTMLElement | null | undefined)[]
  /** Called once a page move commits, after the card has settled. */
  onCommit: (key: string) => void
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

  const targetElements = (): HTMLElement[] => {
    const list: HTMLElement[] = []
    if (panel) list.push(panel)
    for (const card of options.cards()) {
      if (card && card !== panel) list.push(card)
    }
    return list
  }

  function applyOffset(offset: number): void {
    const value = `${Math.round(offset * 10) / 10}px 0px`
    for (const element of targetElements()) element.style.translate = value
  }

  function clearOffset(): void {
    for (const element of targetElements()) {
      element.style.removeProperty('translate')
    }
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
      const targetKey = direction === 'next' ? options.nextKey() : direction === 'prev' ? options.prevKey() : null
      const targetOffset = direction && targetKey ? (direction === 'next' ? -step : step) : 0
      markDragging(false)
      if (targetKey && direction) settleTo(targetOffset, targetKey)
      else settleTo(0, null)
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
      if (!panel) return
      panel.removeAttribute('data-book-pager-settling')
      panel.removeAttribute('data-book-pager-dragging')
      if (commit && commitKey) options.onCommit(commitKey)
    }
    settleFinish = () => finish(false)
    if (!animate) {
      finish(true)
      return
    }
    const duration = Math.max(1, durationToken('standard'))
    const easing = easingToken('standard')
    const current = `${Math.round(gesture?.offset ?? 0)}px 0px`
    const to = `${Math.round(target)}px 0px`
    animations = elements.map((element) => {
      const animation = element.animate(
        [{ translate: element.style.translate || current }, { translate: to }],
        { duration, easing, fill: 'both' },
      )
      return animation
    })
    timer = window.setTimeout(() => finish(true), duration + 90)
    Promise.all(animations.map((animation) => animation.finished.catch(() => undefined))).then(
      () => finish(true),
      () => finish(true),
    )
  }

  function onPointerDown(event: PointerEvent): void {
    cleanupSwallowClick()
    if (!panel || settling.value || !options.enabled()) return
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
      markDragging(true)
      try {
        panel?.setPointerCapture(event.pointerId)
      } catch {
        // Windows/older WebKit: window listeners still receive the moves.
      }
    }
    active.rawDx = dx
    const direction: PagerDirection = dx < 0 ? 'next' : 'prev'
    const hasTarget = direction === 'next' ? Boolean(options.nextKey()) : Boolean(options.prevKey())
    active.offset = hasTarget ? dx : rubberBandOffset(dx, active.step)
    applyOffset(active.offset)
  }


  /** Abort any drag or settle without committing (sheet closed, a child layer opened, source changed). */
  function cancel(): void {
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
    if (!panel || settling.value || !options.enabled()) return
    const key = direction === 'next' ? options.nextKey() : options.prevKey()
    if (!key) return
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
    }
    markDragging(false)
    settleTo(direction === 'next' ? -span : span, key)
    gesture = null
  }

  function bindPanel(element: HTMLElement | null): void {
    unbindPanel?.()
    unbindPanel = null
    panel = element
    if (!element) return
    element.addEventListener('pointerdown', onPointerDown, { passive: true })
    unbindPanel = () => {
      element.removeEventListener('pointerdown', onPointerDown)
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
    removeWindowListeners()
    settleFinish?.()
    swallowedClickCleanup?.()
    unbindPanel?.()
    panel = null
  })

  return { dragging, settling, step, cancel }
}
