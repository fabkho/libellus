/**
 * Vue does not patch the DOM of a leaving `<Transition>` element, so `:inert="!open"` never reaches the palette while it fades.
 * Apply the state imperatively (from a `flush: 'sync'` watcher) while the node still exists.
 */
export function syncNotesGifLayer(el: Element | null | undefined, active: boolean) {
  if (!el) return
  if (active) {
    el.removeAttribute('inert')
    el.removeAttribute('aria-hidden')
  }
  else {
    el.setAttribute('inert', '')
    el.setAttribute('aria-hidden', 'true')
  }
}
