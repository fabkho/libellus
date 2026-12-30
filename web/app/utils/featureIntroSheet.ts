import { wrapTab } from '#layers/ui/app/utils/focusWrap'

/**
 * The parts of FeatureIntroSheet that do not need a component: the app behind the sheet is made inert, and its keys
 * close it or keep Tab inside the panel (the UI base's wrapTab). Kept here so Vitest pins them without a Vue renderer.
 */

/** Marks `#__nuxt` inert while a one-time introduction is open; returns the undo (identity when already inert / absent). */
export function inertApp(doc: Document): () => void {
  const app = doc.getElementById('__nuxt')
  if (!app || app.inert) return () => { /* noop */ }
  const wasInert = app.inert === true
  app.inert = true
  return () => {
    app.inert = wasInert
  }
}

/** The sheet's keydown: Escape closes it; Tab and Shift+Tab stay inside `roots`. Returns whether it handled the key. */
export function featureIntroKeydown(
  event: KeyboardEvent,
  close: () => void,
  roots: (HTMLElement | null | undefined)[],
): boolean {
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return true
  }
  if (event.key === 'Tab') return wrapTab(event, roots)
  return false
}
