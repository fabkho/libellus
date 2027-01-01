import { watch, type Ref } from 'vue'
import { durationToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'

/**
 * The quiet entry-list motion a Collection's rows and the Library's lists share
 * (docs/MOTION.md, "Collection rows"): a row is `li > .track > .surface`; the
 * surface carries the opening stagger (`entry-in`), the enter/leave surface
 * animation and the press scale, while `UiListMotion` gives the row its room.
 */

/** Two fifths of `instant` per row; the eighth and later rows land together. */
export function entryDelay(index: number, instant: number): number {
  return Math.min(Math.max(0, index), 7) * instant * 0.4
}

/** The Collection's name for the stagger helper, kept for the collection tests and callers. */
export const collectionEntryDelay = entryDelay

export type EntryListMotionOptions = {
  /** The surfaces inside the root, in DOM order. Default: the root list's direct rows (`:scope > li > .track > .surface`). */
  surfaces?: string
  /** The element that carries `data-moving` while the opening runs. Default: the root's parent (the list's host). */
  host?: (root: HTMLElement) => Element | null
  /**
   * The list may mount into an already-connected page (the Library's lists, mounted after the store
   * loads), so UiListMotion's enter hooks see rows that were there from the start. Those rows get
   * the opening stagger only: `data-entry-opening` on the root suppresses the room styles while the
   * first frame runs, and their own enter hook is skipped. A row added later still enters.
   */
  quietMount?: boolean
}

export function useEntryListMotion(
  root: Readonly<Ref<HTMLElement | undefined>>,
  order: () => string,
  options: EntryListMotionOptions = {},
) {
  let finishOpening: (() => void) | undefined
  /** Waiting for the first stylesheet (the motion tokens) on a cold visit. */
  let pendingFrame: number | undefined
  let pendingAbort: AbortController | undefined
  /** Lists whose first render has been seen, and the rows that came with it (not later additions). */
  const seenRoots = new WeakSet<Element>()
  const initialRows = new WeakSet<Element>()

  function noteRoot(el: HTMLElement) {
    seenRoots.add(el)
    el.querySelectorAll('li').forEach((row) => initialRows.add(row))
  }

  function clearPending() {
    if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame)
    pendingFrame = undefined
    pendingAbort?.abort()
    pendingAbort = undefined
  }

  function canAnimate(el: Element) {
    // UiListMotion marks the list detached on its first render, before it is in the page; the live
    // connection and visibility are the honest check for the opening and the later enter/leave hooks.
    return el.isConnected && !document.hidden && !prefersReducedMotion()
  }

  function startOpening(el: HTMLElement, attempt = 0) {
    if (root.value !== el || !canAnimate(el)) return
    const instant = durationToken('instant')
    const standard = durationToken('standard')
    if ((!instant || !standard) && attempt < 60) {
      // A cold first visit can mount the list before the stylesheet has resolved the motion tokens.
      // Wait a frame (cancellable by a press, focus, list change or unmount) rather than run at 0 ms.
      if (!pendingAbort) {
        pendingAbort = new AbortController()
        const { signal } = pendingAbort
        el.addEventListener('pointerdown', clearPending, { capture: true, signal })
        el.addEventListener('focusin', clearPending, { signal })
      }
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = undefined
        startOpening(el, attempt + 1)
      })
      return
    }
    const surfaces = [...el.querySelectorAll<HTMLElement>(options.surfaces ?? ':scope > li > .track > .surface')]
    const last = surfaces[surfaces.length - 1]
    if (!last) return
    const host = options.host ? options.host(el) : el.parentElement
    if (!host) return
    clearPending()

    if (options.quietMount) el.setAttribute('data-entry-opening', '')
    host.setAttribute('data-moving', '')
    surfaces.forEach((surface, index) => {
      surface.style.setProperty('--entry-delay', `${entryDelay(index, instant)}ms`)
      surface.setAttribute('data-entry-intro', '')
    })

    const listeners = new AbortController()
    const { signal } = listeners
    const finish = () => {
      listeners.abort()
      stopWatching()
      window.clearTimeout(timer)
      clearPending()
      el.removeAttribute('data-entry-opening')
      surfaces.forEach((surface) => {
        surface.removeAttribute('data-entry-intro')
        surface.style.removeProperty('--entry-delay')
      })
      host.removeAttribute('data-moving')
      finishOpening = undefined
    }
    const onEnd = (event: AnimationEvent) => {
      if (event.target === last) finish()
    }
    const stopWatching = watch(order, finish)
    const timer = window.setTimeout(finish, entryDelay(surfaces.length - 1, instant) + standard + instant)
    last.addEventListener('animationend', onEnd, { signal })
    last.addEventListener('animationcancel', onEnd, { signal })
    el.addEventListener('pointerdown', finish, { capture: true, signal })
    el.addEventListener('focusin', finish, { signal })
    finishOpening = finish
  }

  // Only the surfaces already here when the list lands get a delay. Neither a sorted render, a
  // filter, a chip, an Undo nor an internal refresh can replay it; a list that mounts later (a
  // segment shown after a swipe) is a genuine landing and opens once, like a Collection's page.
  watch(
    root,
    (el) => {
      finishOpening?.()
      clearPending()
      if (el) {
        noteRoot(el)
        startOpening(el)
      }
    },
    { immediate: true, flush: 'post' },
  )

  // These hooks share UiListMotion's clock. Only the group controls room, opacity and completion.
  function enterRow(row: Element) {
    const parent = row.parentElement
    // Rows already there when the list landed get the opening stagger only; a genuine addition later does enter.
    if (!parent || !seenRoots.has(parent) || initialRows.has(row)) return
    if (canAnimate(parent)) row.setAttribute('data-entry-motion', 'enter')
  }

  function leaveRow(row: Element) {
    row.setAttribute('inert', '')
    if (row.parentElement && canAnimate(row.parentElement)) row.setAttribute('data-entry-motion', 'leave')
  }

  function clearRow(row: Element) {
    row.removeAttribute('data-entry-motion')
    row.removeAttribute('inert')
  }

  function stopMotion() {
    finishOpening?.()
    clearPending()
    root.value?.querySelectorAll('[data-entry-motion]').forEach(row => row.removeAttribute('data-entry-motion'))
  }

  function listen() {
    document.addEventListener('visibilitychange', stopMotion)
  }
  function detach() {
    document.removeEventListener('visibilitychange', stopMotion)
    stopMotion()
  }

  onMounted(listen)
  onActivated(listen)
  onDeactivated(detach)
  onBeforeUnmount(detach)

  return { enterRow, leaveRow, clearRow }
}
