/**
 * The owner's choice for opening a Book: the new detail sheet or the old Book page.
 * A device setting like Glass and the reading cards (outside the `libellus.` prefix that
 * signing out clears), read only for the instance owner; everyone else stays on the rollout.
 */
export const BOOK_PRESENTATION_MODES = ['sheet', 'page'] as const

export type BookPresentationMode = (typeof BOOK_PRESENTATION_MODES)[number]

export const BOOK_PRESENTATION_KEY = 'libellus-book-presentation'
export const BOOK_PRESENTATION_DEFAULT: BookPresentationMode = 'sheet'

export type BookPresentationStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function isBookPresentationMode(value: unknown): value is BookPresentationMode {
  return typeof value === 'string' && (BOOK_PRESENTATION_MODES as readonly string[]).includes(value)
}

/** Anything unknown or stored by the retired dev switch reads as the default sheet. */
export function parseBookPresentation(raw: string | null | undefined): BookPresentationMode {
  return raw === 'page' ? 'page' : BOOK_PRESENTATION_DEFAULT
}

export function readBookPresentation(storage: BookPresentationStorage): BookPresentationMode {
  try {
    return parseBookPresentation(storage.getItem(BOOK_PRESENTATION_KEY))
  } catch {
    // Storage can be unavailable (private mode); the default sheet applies for this visit.
    return BOOK_PRESENTATION_DEFAULT
  }
}

/** The default clears the key, so Reset and a fresh device carry no stored choice. */
export function writeBookPresentation(storage: BookPresentationStorage, mode: BookPresentationMode): void {
  try {
    if (mode === BOOK_PRESENTATION_DEFAULT) storage.removeItem(BOOK_PRESENTATION_KEY)
    else storage.setItem(BOOK_PRESENTATION_KEY, mode)
  } catch {
    // Keep the in-memory choice for this visit.
  }
}

/** Only the owner may choose the old page; a non-owner's device value is ignored. */
export function bookPresentationMode(stored: BookPresentationMode | null | undefined, owner: boolean): BookPresentationMode {
  return owner && stored === 'page' ? 'page' : BOOK_PRESENTATION_DEFAULT
}
