import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  applyBookTitleFont,
  parseBookTitleFont,
  readBookTitleFont,
  writeBookTitleFont,
  type BookTitleFont,
  type BookTitlesStorage,
} from '~/utils/bookTitles'

/**
 * The Book titles setting (utils/bookTitles.ts has the rule): Serif, the
 * design's own, or Sans. The device's stored choice is read and put on the page
 * at boot (bookTitlesBootScript puts it there before first paint); a change is
 * stored and shown at once, and reset restores the default serif and clears
 * both the key and the attribute.
 */

function browserStorage(): BookTitlesStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    // Storage can be unavailable (private mode, blocked): keep the default.
    return null
  }
}

export const useBookTitlesStore = defineStore('bookTitles', () => {
  const font = ref<BookTitleFont>('serif')

  function apply(value: BookTitleFont) {
    if (typeof document === 'undefined') return
    applyBookTitleFont(document, value)
  }

  /** Run once at boot: reads the stored choice and puts it on the page. */
  function start() {
    const storage = browserStorage()
    font.value = storage ? readBookTitleFont(storage) : 'serif'
    apply(font.value)
  }

  function set(next: BookTitleFont) {
    const value = parseBookTitleFont(next)
    font.value = value
    const storage = browserStorage()
    if (storage) writeBookTitleFont(storage, value)
    apply(value)
  }

  function reset() {
    set('serif')
  }
  start()

  return { font, start, set, reset }
})
