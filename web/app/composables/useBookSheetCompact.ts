import { onBeforeUnmount, ref, watch } from 'vue'
import { compactAtGeometry, headerInsetOf } from '~/utils/bookSheetCompact'

export interface BookSheetCompactOptions {
  /** The single scrolling `[data-sheet-body]` element. */
  body: () => HTMLElement | null
  /** The sheet header element, measured for its inset over the body. */
  header: () => HTMLElement | null
  /** The sentinel at the end of the hero title (null while there is no title yet). */
  sentinel: () => HTMLElement | null
  /** Whether the sheet is open; closed resets compact. */
  active?: () => boolean
}

interface Observed {
  body: HTMLElement
  sentinel: HTMLElement
  inset: number
}

/**
 * Observes the hero-title sentinel against the sheet body to decide the
 * compact header state:
 * - an IntersectionObserver rooted at that body with the measured header inset
 *   as its top rootMargin, plus scroll/resize/font/mutation re-evaluation;
 * - `evaluate()` is exposed so the host can re-measure after a title, anchors
 *   or edition change, next tick.
 *
 * Compact is a visual chrome state only: the header keeps the same controls
 * and focus nodes, and the body never remounts or scrolls on its own.
 */
export function useBookSheetCompact(options: BookSheetCompactOptions) {
  const compact = ref(false)
  const headerInset = ref(0)

  let scheduled: number | ReturnType<typeof setTimeout> | undefined
  let usingFrame = false
  let observer: IntersectionObserver | null = null
  let observed: Observed | null = null
  let mutations: MutationObserver | null = null
  let resizes: ResizeObserver | null = null
  let boundBody: HTMLElement | null = null
  let cleanupBody: (() => void) | null = null

  function client() {
    return typeof window !== 'undefined' && typeof document !== 'undefined'
  }

  function cancelSchedule() {
    if (scheduled === undefined) return
    if (usingFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scheduled as number)
    else clearTimeout(scheduled as ReturnType<typeof setTimeout>)
    scheduled = undefined
  }

  function schedule() {
    if (!client() || scheduled !== undefined) return
    if (typeof requestAnimationFrame === 'function') {
      usingFrame = true
      scheduled = requestAnimationFrame(() => {
        scheduled = undefined
        measure()
      })
    } else {
      usingFrame = false
      scheduled = setTimeout(() => {
        scheduled = undefined
        measure()
      }, 0)
    }
  }

  function syncObserver(body: HTMLElement, sentinel: HTMLElement, inset: number) {
    if (typeof IntersectionObserver === 'undefined') return
    if (observed && observed.body === body && observed.sentinel === sentinel && Math.abs(observed.inset - inset) < 0.5) return
    observer?.disconnect()
    observed = { body, sentinel, inset }
    observer = new IntersectionObserver(() => schedule(), {
      root: body,
      rootMargin: `-${Math.max(0, Math.round(inset))}px 0px 0px 0px`,
      threshold: 0,
    })
    observer.observe(sentinel)
  }

  function resetObserver() {
    observer?.disconnect()
    observer = null
    observed = null
  }

  function measure() {
    const body = options.body()
    const sentinel = options.sentinel()
    const active = options.active?.() ?? true
    if (!client() || !body || !sentinel || !active) {
      compact.value = false
      headerInset.value = 0
      resetObserver()
      return
    }
    const bodyRect = body.getBoundingClientRect()
    const header = options.header()
    const headerBottom = header?.getBoundingClientRect().bottom ?? bodyRect.top
    const inset = headerInsetOf(bodyRect.top, headerBottom)
    headerInset.value = inset
    const sentinelTop = sentinel.getBoundingClientRect().top
    compact.value = compactAtGeometry({ bodyTop: bodyRect.top, sentinelTop, headerInset: inset })
    syncObserver(body, sentinel, inset)
  }

  function unbind() {
    cancelSchedule()
    resetObserver()
    mutations?.disconnect()
    mutations = null
    resizes?.disconnect()
    resizes = null
    cleanupBody?.()
    cleanupBody = null
    boundBody = null
  }

  function bind() {
    unbind()
    if (!client()) return
    const body = options.body()
    if (!body) {
      compact.value = false
      headerInset.value = 0
      return
    }
    boundBody = body
    const cleanups: Array<() => void> = []

    const onScroll = () => schedule()
    const onResize = () => schedule()
    const onFonts = () => schedule()
    body.addEventListener('scroll', onScroll, { passive: true })
    cleanups.push(() => body.removeEventListener('scroll', onScroll))
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    cleanups.push(() => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    })
    const fonts = document.fonts
    if (fonts && typeof fonts.addEventListener === 'function') {
      fonts.addEventListener('loadingdone', onFonts)
      cleanups.push(() => fonts.removeEventListener('loadingdone', onFonts))
    }
    if (fonts?.ready?.then) {
      void fonts.ready.then(() => {
        if (boundBody === body) schedule()
      }).catch(() => undefined)
    }
    if (typeof ResizeObserver !== 'undefined') {
      resizes = new ResizeObserver(() => schedule())
      resizes.observe(body)
      const header = options.header()
      if (header) resizes.observe(header)
    }
    if (typeof MutationObserver !== 'undefined') {
      mutations = new MutationObserver(() => schedule())
      mutations.observe(body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden'],
      })
    }
    cleanupBody = () => {
      for (const fn of cleanups) fn()
    }
    measure()
  }

  watch(() => options.body(), bind, { immediate: true, flush: 'post' })

  /** Re-measure now (after a title/anchors/edition change or from the sheet's ready). */
  function evaluate() {
    if (!boundBody || boundBody !== options.body()) bind()
    measure()
  }

  onBeforeUnmount(unbind)

  return {
    compact,
    headerInset,
    evaluate,
    refresh: bind,
  }
}
