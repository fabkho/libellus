import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { coverCandidateReady, foregroundCoverImage } from './bookSheetCoverFit'

export type CoverHandoffOptions = {
  /** The real hero cover box (the held copy above it is never measured). */
  root: Ref<HTMLElement | null>
  /** The current cover request (`identity\0url`), null while the cloth shows. */
  source: () => string | null
  /** Whether UiCover is showing the Placeholder cloth (no image left to load). */
  fallback: () => boolean
  /** Whether a paged handoff copy is held over this hero. */
  active: () => boolean
  /** Called once the hero's own accepted, decoded cover (or cloth) can take over from the copy. */
  onReady: () => void
}

/**
 * Holds a paged-in hero's handoff copy until UiCover's own foreground candidate is ready: accepted (not the blank
 * stand-in), decoded (`opacity-100` from the base, not a forced opacity) and still the current request. A stale
 * decode from a changed request is ignored. The cloth fallback releases on the next painted frame.
 */
export function useCoverHandoff(options: CoverHandoffOptions) {
  const settled = ref(false)
  let generation = 0
  let observer: MutationObserver | null = null
  let checkFrame = 0
  let releaseFrame = 0
  let pending: { image: HTMLImageElement; generation: number } | null = null

  const raf = (callback: () => void): number => {
    if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
    return setTimeout(callback, 0) as unknown as number
  }
  const cancelFrame = (id: number): void => {
    if (!id) return
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id)
    else clearTimeout(id as unknown as number)
  }

  function cancelChecks() {
    cancelFrame(checkFrame)
    checkFrame = 0
    cancelFrame(releaseFrame)
    releaseFrame = 0
  }

  function reset() {
    generation++
    pending = null
    cancelChecks()
    settled.value = false
  }

  function finish(token: number) {
    if (token !== generation || !options.active() || settled.value) return
    settled.value = true
    options.onReady()
  }

  function scheduleRelease(token: number, image: HTMLImageElement) {
    cancelFrame(releaseFrame)
    releaseFrame = raf(() => {
      releaseFrame = 0
      if (token !== generation || !options.active() || settled.value) return
      if (!coverCandidateReady(options.source(), image)) return
      finish(token)
    })
  }

  function check(token = generation) {
    if (token !== generation || !options.active() || settled.value) return
    if (options.fallback()) {
      cancelFrame(releaseFrame)
      releaseFrame = raf(() => finish(token))
      return
    }
    const image = foregroundCoverImage(options.root.value)
    if (!image || !coverCandidateReady(options.source(), image)) return
    if (pending && pending.image === image && pending.generation === token) return
    pending = { image, generation: token }
    const release = () => {
      if (token !== generation || !options.active() || settled.value) return
      if (pending?.image === image && pending.generation === token) pending = null
      if (!coverCandidateReady(options.source(), image)) return
      scheduleRelease(token, image)
    }
    if (typeof image.decode === 'function') image.decode().then(release, () => undefined)
    else scheduleRelease(token, image)
  }

  function notify() {
    if (!options.active() || settled.value) return
    if (typeof requestAnimationFrame !== 'function') {
      check(generation)
      return
    }
    if (checkFrame) return
    checkFrame = requestAnimationFrame(() => {
      checkFrame = 0
      check(generation)
    })
  }

  function observe(root: HTMLElement | null) {
    observer?.disconnect()
    observer = null
    if (!root || typeof MutationObserver === 'undefined') return
    observer = new MutationObserver(notify)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'src', 'srcset'] })
  }

  watch(options.root, (root) => {
    observe(root)
    notify()
  }, { flush: 'post' })

  watch(options.active, (active) => {
    reset()
    if (!active) return
    void nextTick(() => {
      observe(options.root.value)
      notify()
    })
  }, { immediate: true, flush: 'post' })

  watch(() => options.source(), () => {
    generation++
    pending = null
    cancelChecks()
    if (options.active()) settled.value = false
    notify()
  }, { flush: 'post' })

  watch(() => options.fallback(), notify, { flush: 'post' })

  onBeforeUnmount(() => {
    generation++
    observer?.disconnect()
    observer = null
    cancelChecks()
  })

  return { settled, check, notify }
}
