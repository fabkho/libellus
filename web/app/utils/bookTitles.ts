/**
 * The Book titles setting (Settings → Customization): Serif, the
 * design's own, or Sans. The rule is framework-free so Vitest pins it in plain
 * Node and a native port copies it line for line.
 *
 * The choice is a setting of this device, like the theme and glass: it lives
 * in local storage, never in Supabase, and deliberately outside the `libellus.`
 * prefix that signing out clears (data/localData.ts), so the way in keeps it.
 *
 * Serif is the default and is represented by absence: no stored key and no
 * `data-book-titles` attribute on <html>. Only the validated non-default
 * `sans` is stored and marked; the CSS that `data-book-titles="sans"` switches
 * on is in assets/css/main.css.
 */

export const BOOK_TITLE_FONTS = ['serif', 'sans'] as const
export type BookTitleFont = (typeof BOOK_TITLE_FONTS)[number]

/** The local-storage key. Not under `libellus.`: sign-out keeps it. */
export const BOOK_TITLES_KEY = 'libellus-book-titles'

/** The attribute on <html> the CSS switches on; present only for `sans`. */
export const BOOK_TITLES_ATTRIBUTE = 'data-book-titles'

/** The slice of Storage the setting needs; `window.localStorage` fits. */
export type BookTitlesStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

/** What a stored string means: only a known font is kept, anything else is the design's serif. */
export function parseBookTitleFont(raw: string | null | undefined): BookTitleFont {
  return BOOK_TITLE_FONTS.find((font) => font === raw) ?? 'serif'
}

export function readBookTitleFont(storage: BookTitlesStorage): BookTitleFont {
  try {
    return parseBookTitleFont(storage.getItem(BOOK_TITLES_KEY))
  } catch {
    // Storage can be unavailable (private mode, blocked): the design's serif.
    return 'serif'
  }
}

/** Stores only the validated non-default `sans`; serif (and anything unknown) clears the key. */
export function writeBookTitleFont(storage: BookTitlesStorage, font: BookTitleFont): void {
  try {
    const validated = parseBookTitleFont(font)
    if (validated === 'sans') storage.setItem(BOOK_TITLES_KEY, validated)
    else storage.removeItem(BOOK_TITLES_KEY)
  } catch {
    // Not persisted, but the setting still holds for this visit.
  }
}

/** The slice of Document the setting touches. */
export type BookTitlesDocument = {
  documentElement: { setAttribute: (name: string, value: string) => void; removeAttribute: (name: string) => void }
}

/** Puts a font on the page: `data-book-titles="sans"` for sans, nothing for the design's own serif. */
export function applyBookTitleFont(doc: BookTitlesDocument, font: BookTitleFont): void {
  if (parseBookTitleFont(font) === 'sans') doc.documentElement.setAttribute(BOOK_TITLES_ATTRIBUTE, 'sans')
  else doc.documentElement.removeAttribute(BOOK_TITLES_ATTRIBUTE)
}

/**
 * The script appended to the inline theme boot in <head> (nuxt.config.ts), so a
 * stored Sans setting is on the page before the first paint: no flash of serif
 * Book titles while the app boots. It runs before any module loads, so it is a
 * plain ES5 string that repeats the key check in plain JS; tests/bookTitles.test.ts
 * runs it against the same cases as the functions above. It never throws when
 * storage is unavailable.
 */
export function bookTitlesBootScript(): string {
  return `(function(){try{if(localStorage.getItem(${JSON.stringify(BOOK_TITLES_KEY)})==="sans")document.documentElement.setAttribute(${JSON.stringify(BOOK_TITLES_ATTRIBUTE)},"sans")}catch(e){}})()`
}
