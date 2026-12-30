/**
 * The Book sheet's settle choices after a scroll back from the expanded page
 * into the inset sheet (components/book/DetailSheet.vue, composables/
 * useBookSheetSettle.ts, components/shell/DevBookSheetSettleToggle.vue). The
 * values are only switches and token names; the motion itself lives in CSS.
 */
export const BOOK_SETTLE_MODES = ['calm', 'soft', 'spring'] as const

export type BookSettleMode = (typeof BOOK_SETTLE_MODES)[number]

export const BOOK_SETTLE_STORAGE_KEY = 'libellus.dev-book-settle'

/** The default choice: a small overshoot and one quiet rebound. */
export const BOOK_SETTLE_DEFAULT: BookSettleMode = 'soft'

/** How far the hero scrolls before the sheet counts as the expanded page (`--spacing-xxxl`). */
export const BOOK_SHEET_EXPAND_PX = 64

/** Duration token per choice, shared with the CSS animation and its cleanup timer. */
export const BOOK_SETTLE_DURATION: Record<BookSettleMode, string> = {
  calm: 'sheet',
  soft: 'gentle',
  spring: 'unfold',
}

export function isBookSettleMode(value: unknown): value is BookSettleMode {
  return typeof value === 'string' && (BOOK_SETTLE_MODES as readonly string[]).includes(value)
}
