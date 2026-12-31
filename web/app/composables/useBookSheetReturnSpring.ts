import { durationToken, moving } from '#layers/ui/app/utils/motion'
import { toValue, watch, type MaybeRefOrGetter } from 'vue'

type SheetElement = MaybeRefOrGetter<HTMLElement | null>
type ReturnSpringOptions = {
  /** Open, topmost, and not dragging or settling the horizontal pager. */
  enabled: () => boolean
  /** Change before a Book/edition replacement or a programmatic scroll restore. */
  resetKey: () => unknown
}

const TOP = 1
const MIN_TRAVEL = 48
const MIN_SPEED = 0.65 // px/ms
const SAMPLE_GAP = 100
const MOMENTUM_WINDOW = 180

export function useBookSheetReturnSpring(bodyEl: SheetElement, panelEl: SheetElement, options: ReturnSpringOptions) {
  let reset: (() => void) | undefined

  watch([() => toValue(bodyEl), () => toValue(panelEl), options.enabled, options.resetKey], ([body, panel, enabled], _, onCleanup) => {
    if (!enabled || !body || !panel || typeof panel.animate !== 'function') return
    const scroller = body
    const sheet = panel
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const listeners = new AbortController()
    const passive = { passive: true, signal: listeners.signal }
    let animation: Animation | undefined
    let touch: { x: number; y: number; returning: boolean } | undefined
    let inputUntil = 0
    let lastY = Math.max(0, body.scrollTop)
    let lastTime = performance.now()
    let travel = 0
    let samples = 0
    let fastAt = -Infinity
    let speed = 0
    let pending = 0

    function stopAnimation() {
      animation?.cancel()
      animation = undefined
    }

    function clearRun() {
      lastY = Math.max(0, scroller.scrollTop)
      lastTime = performance.now()
      travel = samples = speed = pending = 0
      fastAt = -Infinity
    }

    function cancel() {
      touch = undefined
      inputUntil = 0
      clearRun()
      stopAnimation()
    }
    reset = cancel

    function blocked() {
      return motion.matches || moving() || sheet.matches('[data-moving], [data-keyboard], [data-book-pager-dragging]')
        || Boolean(sheet.style.translate || sheet.style.transform || sheet.style.transition === 'none')
    }

    function spring(impact: number) {
      if (blocked() || scroller.scrollTop > TOP) return
      // The hosted tab bar only stays viewport-fixed when promoted to the top layer.
      const tabs = sheet.querySelector('[data-testid="shell.tabs"]')
      if (tabs && (!CSS.supports('selector(:popover-open)') || !tabs.matches(':popover-open'))) return
      const duration = durationToken('unfold')
      if (!duration) return
      const depth = Math.min(42, 16 + 9 * impact)
      stopAnimation()
      const pose = (fraction: number) => `0 ${depth * fraction}px`
      animation = sheet.animate([
        { translate: pose(0), offset: 0, easing: 'ease-out' },
        { translate: pose(1), offset: 0.27, easing: 'ease-in-out' },
        { translate: pose(0.18), offset: 0.7, easing: 'ease-out' },
        { translate: pose(0), offset: 1 },
      ], { duration })
      animation.onfinish = () => { animation = undefined }
    }

    function onScroll() {
      const now = performance.now()
      const y = Math.max(0, scroller.scrollTop)
      const elapsed = now - lastTime
      const delta = lastY - y
      lastY = y
      lastTime = now
      if (y > TOP) stopAnimation()
      if (blocked() || !(touch?.returning || now < inputUntil) || delta < 0) {
        clearRun()
        return
      }
      if (delta === 0) return
      if (elapsed > SAMPLE_GAP) {
        travel = samples = speed = 0
        fastAt = -Infinity
      }
      const velocity = delta / Math.max(8, elapsed)
      travel += delta
      samples++
      if (elapsed <= SAMPLE_GAP && velocity >= MIN_SPEED) {
        fastAt = now
        speed = velocity
      }
      if (y > TOP) return
      if (samples >= 2 && travel >= MIN_TRAVEL && now - fastAt <= SAMPLE_GAP) {
        if (touch) pending = speed
        else spring(speed)
      }
      travel = samples = speed = 0
      fastAt = -Infinity
    }

    panel.addEventListener('pointerdown', stopAnimation, passive)
    panel.addEventListener('touchstart', (event) => {
      cancel()
      const finger = event.touches[0]
      if (!event.isTrusted || event.touches.length !== 1 || !finger || !body.contains(event.target as Node)) return
      touch = { x: finger.clientX, y: finger.clientY, returning: false }
    }, passive)
    panel.addEventListener('touchmove', (event) => {
      const finger = event.touches[0]
      if (!touch || !finger || event.touches.length !== 1) return
      if (event.defaultPrevented) {
        cancel()
        return
      }
      const dx = Math.abs(finger.clientX - touch.x)
      const dy = finger.clientY - touch.y
      if (Math.max(dx, Math.abs(dy)) < 6) return
      touch.returning = dy > dx
      if (!touch.returning) clearRun()
    }, passive)
    panel.addEventListener('touchend', () => {
      if (touch?.returning) {
        inputUntil = performance.now() + MOMENTUM_WINDOW
        if (pending && performance.now() - lastTime <= SAMPLE_GAP) spring(pending)
      }
      touch = undefined
      pending = 0
    }, passive)
    panel.addEventListener('touchcancel', cancel, passive)
    panel.addEventListener('wheel', (event) => {
      if (!event.isTrusted || event.ctrlKey) return
      if (event.deltaY >= 0 || Math.abs(event.deltaX) >= -event.deltaY) {
        cancel()
        return
      }
      if (body.scrollTop <= TOP && animation) return
      const now = performance.now()
      if (now >= inputUntil) clearRun()
      inputUntil = now + MOMENTUM_WINDOW
    }, passive)
    body.addEventListener('scroll', () => {
      if (performance.now() < inputUntil && lastY > body.scrollTop) inputUntil = performance.now() + MOMENTUM_WINDOW
      onScroll()
    }, passive)
    motion.addEventListener('change', cancel, passive)

    const guard = new MutationObserver(() => { if (blocked()) cancel() })
    guard.observe(panel, { attributes: true, attributeFilter: ['style', 'data-moving', 'data-keyboard', 'data-book-pager-dragging'] })
    onCleanup(() => {
      guard.disconnect()
      listeners.abort()
      cancel()
      reset = undefined
    })
  }, { immediate: true, flush: 'sync' })

  return { cancel: () => reset?.() }
}
