/**
 * Pure ordering/copy/keyboard helpers for the isolated `ImageSetOrder.vue` component (F2).
 *
 * No store, Book, router, i18n, network or file-write coupling: the component takes words and
 * notices by prop, emits the ordered model, and I2 wires locale keys from
 * `IMAGE_SET_ORDER_MESSAGE_KEYS` into `i18n/locales/{en,de}.json`.
 */
import { compareRasterPaths } from '@libellus/reader-engine/raster'

export interface ImageSetOrderItem {
  /** Opaque per-image handle from the image-set input (never derived from the name). */
  readonly handle: string
  /** Local filename hint for preview/order only; never sent or persisted by this component. */
  readonly name: string
  /** Optional local thumbnail URL; the parent owns any object URL lifetime. */
  readonly thumbnailUrl?: string
  readonly width?: number
  readonly height?: number
}

export interface ImageSetOrderModel {
  readonly handles: readonly string[]
  readonly items: readonly ImageSetOrderItem[]
}

export interface ImageSetOrderNotice {
  /** Stable message key, e.g. `comics.imageSet.error.stripTooLarge`. */
  readonly key: string
  /** Already-localized text from I2; overrides the word map when provided. */
  readonly text?: string
  readonly tone?: 'error' | 'limit'
}

/** Locale key constants for I2 to declare in en/de locale files (this task edits no locale file). */
export const IMAGE_SET_ORDER_MESSAGE_KEYS = {
  label: 'comics.imageSet.label',
  hint: 'comics.imageSet.hint',
  keyboardHint: 'comics.imageSet.keyboardHint',
  natural: 'comics.imageSet.natural',
  reverse: 'comics.imageSet.reverse',
  moveUp: 'comics.imageSet.moveUp',
  moveDown: 'comics.imageSet.moveDown',
  count: 'comics.imageSet.count',
  empty: 'comics.imageSet.empty',
  announce: 'comics.imageSet.announce',
  errorEmpty: 'comics.imageSet.error.empty',
  errorDuplicate: 'comics.imageSet.error.duplicate',
  errorUnsafeName: 'comics.imageSet.error.unsafeName',
  errorUnsupported: 'comics.imageSet.error.unsupported',
  errorCorrupt: 'comics.imageSet.error.corrupt',
  errorTooLarge: 'comics.imageSet.error.tooLarge',
  errorStripTooLarge: 'comics.imageSet.error.stripTooLarge',
  errorTooMany: 'comics.imageSet.error.tooMany',
  errorTotalTooLarge: 'comics.imageSet.error.totalTooLarge',
  errorUnavailable: 'comics.imageSet.error.unavailable',
  errorCanceled: 'comics.imageSet.error.canceled',
} as const

/** Stable C1 error code -> notice key mapping for I2 (no parser details/names cross the UI). */
export const IMAGE_SET_ERROR_NOTICE_KEYS: Readonly<Record<string, string>> = {
  unsupported: IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnsupported,
  corrupt: IMAGE_SET_ORDER_MESSAGE_KEYS.errorCorrupt,
  too_large: IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooLarge,
  canceled: IMAGE_SET_ORDER_MESSAGE_KEYS.errorCanceled,
  unavailable: IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnavailable,
  conflict: IMAGE_SET_ORDER_MESSAGE_KEYS.errorDuplicate,
}

export interface ImageSetOrderWords {
  label: string
  hint: string
  keyboardHint: string
  natural: string
  reverse: string
  moveUp: string
  moveDown: string
  count: string
  empty: string
  announce: string
  errors: Readonly<Record<string, string>>
}

export const DEFAULT_IMAGE_SET_ORDER_WORDS: ImageSetOrderWords = {
  label: 'Image order',
  hint: 'Check the page order before adding this volume.',
  keyboardHint: 'Use Alt and the arrow keys to move the focused page.',
  natural: 'Natural order',
  reverse: 'Reverse order',
  moveUp: 'Move page {page} up',
  moveDown: 'Move page {page} down',
  count: '{count} pages',
  empty: 'No images selected',
  announce: 'Page {page} moved to position {position} of {count}',
  errors: {
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorEmpty]: 'Choose at least one image.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorDuplicate]: 'Two images have the same name. Rename or remove one.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnsafeName]: 'A file name contains an unsupported path. Rename it without folders or special characters.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnsupported]: 'Only static JPEG, PNG and WebP images are supported.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorCorrupt]: 'An image is damaged or truncated.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooLarge]: 'The volume exceeds the image size limit.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorStripTooLarge]: 'A single strip is too large. Split it into shorter images locally and import again.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooMany]: 'The volume has too many images.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorTotalTooLarge]: 'The volume is larger than the supported size.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnavailable]: 'The images are not available on this device.',
    [IMAGE_SET_ORDER_MESSAGE_KEYS.errorCanceled]: 'The import was canceled.',
  },
}

/** Fill named `{blank}` placeholders without any i18n runtime. */
export function formatImageSetOrderWords(
  template: string,
  params: Readonly<Record<string, string | number>> = {},
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveImageSetOrderWords(overrides?: Partial<ImageSetOrderWords>): ImageSetOrderWords {
  if (!overrides) return DEFAULT_IMAGE_SET_ORDER_WORDS
  return {
    ...DEFAULT_IMAGE_SET_ORDER_WORDS,
    ...overrides,
    errors: { ...DEFAULT_IMAGE_SET_ORDER_WORDS.errors, ...(overrides.errors ?? {}) },
  }
}

export function resolveImageSetOrderNotice(
  notice: ImageSetOrderNotice | null | undefined,
  words: ImageSetOrderWords,
): string {
  if (!notice) return ''
  if (typeof notice.text === 'string' && notice.text.length > 0) return notice.text
  return words.errors[notice.key] ?? ''
}

function copyItems(items: readonly ImageSetOrderItem[]): ImageSetOrderItem[] {
  return items.map((item) => ({ ...item }))
}

/** Natural deterministic order via R1 path comparison (Unicode code points, numeric runs). */
export function naturalImageSetOrder(items: readonly ImageSetOrderItem[]): ImageSetOrderItem[] {
  return copyItems(items)
    .map((item, index) => ({ item, index }))
    .sort((left, right) => compareRasterPaths(left.item.name, right.item.name) || left.index - right.index)
    .map((entry) => entry.item)
}

/** Reverse the currently displayed order. */
export function reverseImageSetOrder(items: readonly ImageSetOrderItem[]): ImageSetOrderItem[] {
  return copyItems(items).reverse()
}

/** Initial model order: natural by default, or the incoming caller order. */
export function normalizeImageSetOrder(
  items: readonly ImageSetOrderItem[],
  mode: 'natural' | 'incoming' = 'natural',
): ImageSetOrderItem[] {
  if (mode === 'incoming') return copyItems(items)
  return naturalImageSetOrder(items)
}

/** Move one item by an offset; returns a new array (or the same array for boundary/no-op moves). */
export function moveImageSetOrderItem(
  items: readonly ImageSetOrderItem[],
  handle: string,
  delta: number,
): ImageSetOrderItem[] {
  const from = items.findIndex((item) => item.handle === handle)
  if (from < 0 || !Number.isFinite(delta)) return items as ImageSetOrderItem[]
  const step = Math.trunc(delta)
  if (step === 0) return items as ImageSetOrderItem[]
  const to = Math.min(items.length - 1, Math.max(0, from + step))
  if (to === from) return items as ImageSetOrderItem[]
  const next = copyItems(items)
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}

/** Move one item to an explicit zero-based position (clamped). */
export function moveImageSetOrderItemTo(
  items: readonly ImageSetOrderItem[],
  handle: string,
  position: number,
): ImageSetOrderItem[] {
  const from = items.findIndex((item) => item.handle === handle)
  if (from < 0 || !Number.isFinite(position)) return items as ImageSetOrderItem[]
  const to = Math.min(items.length - 1, Math.max(0, Math.trunc(position)))
  if (to === from) return items as ImageSetOrderItem[]
  const next = copyItems(items)
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}

export function toImageSetOrderModel(items: readonly ImageSetOrderItem[]): ImageSetOrderModel {
  return { handles: items.map((item) => item.handle), items: copyItems(items) }
}

export interface ImageSetOrderKeyEvent {
  readonly key: string
  readonly altKey?: boolean
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly shiftKey?: boolean
  readonly target?: {
    readonly tagName?: string
    readonly isContentEditable?: boolean
  } | null
}

export interface ImageSetOrderKeyResult {
  readonly items: readonly ImageSetOrderItem[]
  readonly moved: boolean
  readonly focusHandle: string
  readonly focusMove: 'up' | 'down'
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'])

export function isImageSetOrderEditableTarget(
  target: ImageSetOrderKeyEvent['target'],
): boolean {
  if (!target) return false
  if (target.isContentEditable) return true
  return typeof target.tagName === 'string' && EDITABLE_TAGS.has(target.tagName.toUpperCase())
}

/**
 * Keyboard reorder: Alt+ArrowUp/Down moves the focused row one step; Alt+Home/End moves it to the
 * first/last position. Plain text controls and browser/OS modifier combinations are left alone.
 */
export function handleImageSetOrderKey(
  event: ImageSetOrderKeyEvent,
  items: readonly ImageSetOrderItem[],
  focusedHandle: string | null,
): ImageSetOrderKeyResult | null {
  if (!focusedHandle || !items.length) return null
  if (!event.altKey || event.ctrlKey || event.metaKey) return null
  if (isImageSetOrderEditableTarget(event.target)) return null
  const index = items.findIndex((item) => item.handle === focusedHandle)
  if (index < 0) return null
  let targetIndex: number | null = null
  switch (event.key) {
    case 'ArrowUp':
      targetIndex = Math.max(0, index - 1)
      break
    case 'ArrowDown':
      targetIndex = Math.min(items.length - 1, index + 1)
      break
    case 'Home':
      targetIndex = 0
      break
    case 'End':
      targetIndex = items.length - 1
      break
    default:
      return null
  }
  const next = moveImageSetOrderItemTo(items, focusedHandle, targetIndex)
  return {
    items: next,
    moved: next !== items,
    focusHandle: focusedHandle,
    focusMove: event.key === 'ArrowUp' || event.key === 'Home' ? 'up' : 'down',
  }
}

/** Defensive item validation for preview input (duplicates/empty names are reported, never thrown). */
export function validateImageSetOrderItems(items: readonly ImageSetOrderItem[]): {
  readonly ok: boolean
  readonly notice: ImageSetOrderNotice | null
} {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, notice: { key: IMAGE_SET_ORDER_MESSAGE_KEYS.errorEmpty, tone: 'error' } }
  }
  const handles = new Set<string>()
  const names = new Set<string>()
  for (const item of items) {
    if (!item || typeof item.handle !== 'string' || item.handle.length === 0) {
      return { ok: false, notice: { key: IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnavailable, tone: 'error' } }
    }
    if (handles.has(item.handle) || names.has(item.name)) {
      return { ok: false, notice: { key: IMAGE_SET_ORDER_MESSAGE_KEYS.errorDuplicate, tone: 'error' } }
    }
    handles.add(item.handle)
    names.add(item.name)
  }
  return { ok: true, notice: null }
}
