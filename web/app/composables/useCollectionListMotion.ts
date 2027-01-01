import { onActivated, onBeforeUnmount, onDeactivated, onMounted, watch, type Ref } from 'vue'
import { durationToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'

/** Two fifths of `instant` per Book; the eighth and later Books land together. */
export function collectionEntryDelay(index: number, instant: number): number {
  return Math.min(Math.max(0, index), 7) * instant * 0.4
}

export function useCollectionListMotion(list: Readonly<Ref<HTMLOListElement | undefined>>, order: () => string) {
  let finishOpening: (() => void) | undefined

  function canAnimate(el: Element) {
    // UiListMotion marks the list detached on its first render, before it is in the page; the live
    // connection and visibility are the honest check for the opening and the later enter/leave hooks.
    return el.isConnected && !document.hidden && !prefersReducedMotion()
  }

  // Only the surfaces already here at mount get a delay. Neither a sorted render nor an Undo can replay it.
  onMounted(() => {
    const ol = list.value
    const host = ol?.parentElement
    if (!ol || !host || !canAnimate(ol)) return
    const surfaces = ol.querySelectorAll<HTMLElement>(':scope > li > .track > .surface')
    const last = surfaces[surfaces.length - 1]
    if (!last) return

    const instant = durationToken('instant')
    const standard = durationToken('standard')
    host.setAttribute('data-moving', '')
    surfaces.forEach((surface, index) => {
      surface.style.setProperty('--entry-delay', `${collectionEntryDelay(index, instant)}ms`)
      surface.setAttribute('data-entry-intro', '')
    })

    const listeners = new AbortController()
    const { signal } = listeners
    const finish = () => {
      listeners.abort()
      stopWatching()
      window.clearTimeout(timer)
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
    const timer = window.setTimeout(finish, collectionEntryDelay(surfaces.length - 1, instant) + standard + instant)
    last.addEventListener('animationend', onEnd, { signal })
    last.addEventListener('animationcancel', onEnd, { signal })
    ol.addEventListener('pointerdown', finish, { capture: true, signal })
    ol.addEventListener('focusin', finish, { signal })
    finishOpening = finish
  })

  // These hooks share UiListMotion's clock. Only the group controls room, opacity and completion.
  function enterRow(row: Element) {
    if (row.parentElement && canAnimate(row.parentElement)) row.setAttribute('data-entry-motion', 'enter')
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
    list.value?.querySelectorAll('[data-entry-motion]').forEach(row => row.removeAttribute('data-entry-motion'))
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
