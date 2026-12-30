import { computed, ref, watch } from 'vue'
import { durationToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import {
  BOOK_SETTLE_DEFAULT,
  BOOK_SETTLE_DURATION,
  BOOK_SETTLE_MODES,
  BOOK_SETTLE_STORAGE_KEY,
  BOOK_SHEET_EXPAND_PX,
  isBookSettleMode,
  type BookSettleMode,
} from '~/utils/bookSheetSettle'

/**
 * Dev-only choice of the Book sheet's settle bounce on return from the
 * expanded page to the inset sheet. The choice is shared between the Home
 * toggle and DetailSheet; production keeps the default.
 */
const mode = ref<BookSettleMode>(BOOK_SETTLE_DEFAULT)
let loaded = false

function loadMode(): void {
  if (loaded || !import.meta.client || !import.meta.dev) return
  loaded = true
  try {
    const saved = localStorage.getItem(BOOK_SETTLE_STORAGE_KEY)
    if (isBookSettleMode(saved)) mode.value = saved
  } catch {
    // Storage can be unavailable (private mode); the toggle still works for the session.
  }
}

export function useBookSettle() {
  loadMode()
  const options = computed(() => BOOK_SETTLE_MODES)

  function setMode(next: BookSettleMode): void {
    if (!import.meta.dev || !isBookSettleMode(next)) return
    mode.value = next
    if (!import.meta.client) return
    try {
      localStorage.setItem(BOOK_SETTLE_STORAGE_KEY, next)
    } catch {
      // Session-only fallback.
    }
  }

  return { mode, options, setMode }
}

export interface BookSheetSettleOptions {
  /** The moving UiSheet panel (constant full-viewport box in the morph guard). */
  panel: () => HTMLElement | null
  /** The sheet's single `[data-sheet-body]` scroller. */
  body: () => HTMLElement | null
  /** Only listen while the sheet is open. */
  active: () => boolean
  /** The current choice; read when the return reaches the top. */
  mode: () => BookSettleMode
}

/**
 * Marks the panel when its body scrolls up from the expanded page into the
 * sheet: `data-book-sheet-settle="<mode>"` lets a short, paint-only transform
 * animation drop the sheet past its rest top and settle back, while the
 * scroll timeline keeps owning `clip-path` (and the squircle corners).
 *
 * It only fires after the body had reached the expanded range (the same 64 px
 * as the scroll timeline), at the top, once per return. A new scroll away, a
 * touch/pointer/wheel on the sheet, closing or Reduce Motion clears it at once,
 * so the panel never fights a drag or the user scrolling forward again.
 */
export function useBookSheetSettle(options: BookSheetSettleOptions): void {
  watch(
    [options.panel, options.body, options.active],
    ([panel, body, active], _before, onCleanup) => {
      if (!active || !panel || !body) return
      if (prefersReducedMotion()) return

      let wasExpanded = body.scrollTop >= BOOK_SHEET_EXPAND_PX
      let timer: ReturnType<typeof setTimeout> | undefined

      const clearSettle = () => {
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
        panel.removeAttribute('data-book-sheet-settle')
      }

      const trigger = () => {
        clearSettle()
        const chosen = options.mode()
        panel.setAttribute('data-book-sheet-settle', chosen)
        timer = setTimeout(() => {
          timer = undefined
          panel.removeAttribute('data-book-sheet-settle')
        }, durationToken(BOOK_SETTLE_DURATION[chosen]) + 80)
      }

      const onScroll = () => {
        const top = body.scrollTop
        if (top >= BOOK_SHEET_EXPAND_PX) {
          wasExpanded = true
          if (timer !== undefined) clearSettle()
          return
        }
        if (top > 1) {
          if (timer !== undefined) clearSettle()
          return
        }
        if (wasExpanded) {
          wasExpanded = false
          trigger()
        }
      }

      const cancel = () => {
        if (timer !== undefined || panel.hasAttribute('data-book-sheet-settle')) clearSettle()
      }

      body.addEventListener('scroll', onScroll, { passive: true })
      panel.addEventListener('pointerdown', cancel, { capture: true, passive: true })
      panel.addEventListener('touchstart', cancel, { capture: true, passive: true })
      panel.addEventListener('wheel', cancel, { capture: true, passive: true })

      onCleanup(() => {
        clearSettle()
        body.removeEventListener('scroll', onScroll)
        panel.removeEventListener('pointerdown', cancel, { capture: true })
        panel.removeEventListener('touchstart', cancel, { capture: true })
        panel.removeEventListener('wheel', cancel, { capture: true })
      })
    },
    { immediate: true, flush: 'post' },
  )
}
