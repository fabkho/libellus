/**
 * Book sheet close-target detection (docs/MOTION.md): which live cover the
 * sheet may morph back to. Exact tapped instance first, then a nearest valid
 * same-key cover only while origin context is unchanged; else null (leaf).
 * Pure DOM rules, driven by Vitest in jsdom (tests/book-sheet-close-target.test.ts).
 */
import type { Box } from './flight'
import type { BookOpen } from './bookSheet'

/** The least visible part of a cover on each axis for a close morph (px). */
export const CLOSE_TARGET_MIN_VISIBLE_PX = 24
/** The least share of a cover's area that must be visible inside viewport/clips. */
export const CLOSE_TARGET_MIN_VISIBLE_RATIO = 0.5

const CLOSE_LAYER_SELECTOR = [
  '[data-flight-layer]',
  '.shelf-flight-layer',
  '.book-cover-flight-layer',
  '[data-flight-hidden]',
  '[data-book-sheet-hidden]',
  '[data-cover-handoff]',
  '.book-cover-flight',
  '.flight-cover',
  '.flight-held',
  '[data-testid="book.sheet"]',
  '[data-testid="book.sheet.scrim"]',
  '[data-testid="book.sheet.pager"]',
  '[data-testid="book.sheet.coverFlightLayer"]',
  '.book-sheet-peek',
  '.book-sheet-pager',
  '.book-sheet-bottom-fade',
  '[data-testid="book.sheet.bottomFade"]',
].join(', ')

const HIT_IGNORE_SELECTOR = [
  '[data-testid="book.sheet"]',
  '[data-testid="book.sheet.scrim"]',
  '[data-testid="book.sheet.pager"]',
  '[data-testid="book.sheet.coverFlightLayer"]',
  '.book-sheet-pager',
  '.book-sheet-bottom-fade',
  '[data-testid="book.sheet.bottomFade"]',
  '.book-sheet-peek',
  '.book-cover-flight-layer',
  '.shelf-flight-layer',
  '[data-flight-layer]',
].join(', ')

const SEARCH_OVERLAY = '[data-testid="search.overlay"]'

const LEAF_CLOSE_REASONS = new Set(['navigation', 'tab', 'context', 'logout', 'edition-changed', 'target-changed', 'search'])

/** Close reasons that must take the standard leaf slide-down, never a morph. */
export function closeReasonBlocksMorph(reason: string | null | undefined): boolean {
  return Boolean(reason && LEAF_CLOSE_REASONS.has(reason))
}

/** Keeps the first blocking close reason over a later user dismissal (and vice versa). */
export function mergeCloseReason(current: string | undefined, incoming: string | undefined): string | undefined {
  if (!incoming) return current
  if (closeReasonBlocksMorph(current)) return current
  if (closeReasonBlocksMorph(incoming)) return incoming
  return incoming
}

/** The Search store state that defines the open overlay's query/results context. */
export type BookSheetSearchState = {
  query?: string
  answered?: string
  phase?: string
  fromLibrary?: boolean
  own?: readonly { key: string }[]
  others?: readonly { key: string }[]
}

/** A stable signature of Search's query and shown results, so a late list change invalidates the origin. */
export function bookSheetSearchSignature(search: BookSheetSearchState | null | undefined): string {
  if (!search) return ''
  const keys = (items: readonly { key: string }[] | undefined) => (items ?? []).map((item) => item.key).join(',')
  return [search.query?.trim() ?? '', keys(search.own), keys(search.others)].join('~')
}

/** The origin page context captured at activation: route + Search open/query/results state. */
export function bookSheetOriginContext(
  fullPath: string,
  searchOpen: boolean,
  searchState?: BookSheetSearchState | null,
): string {
  if (!searchOpen) return `${fullPath}|page`
  const signature = bookSheetSearchSignature(searchState)
  return signature ? `${fullPath}|search:${encodeURIComponent(signature)}` : `${fullPath}|search`
}

/** Whether an origin context means the Book was opened over the open Search overlay. */
export function isSearchOriginContext(context: string | null | undefined): boolean {
  if (typeof context !== 'string') return false
  const tail = context.slice(context.lastIndexOf('|') + 1)
  return tail === 'search' || tail.startsWith('search:')
}

export type BookSheetCloseTarget = {
  trigger: HTMLElement
  cover: HTMLElement
  /** The full cover box measured at close time. */
  box?: Box
}

export type CoverValidationOptions = {
  document?: Document | null
  window?: Window | null
  /** The origin context means Search is the underlying layer (only its result covers are valid). */
  searchOrigin?: boolean
}

export type BookSheetPageCoverOptions = CoverValidationOptions & {
  /** Reference point for nearest selection (a captured cover rect, trigger or pointer-like box). */
  reference?: Element | Box | null
  /** Origin context; a `|search` context limits candidates to the Search overlay. */
  originContext?: string
  /** Flight ids that should win when still alive. */
  preferredFlightIds?: readonly (string | undefined | null)[]
}

export type BookSheetCloseEnv = {
  document?: Document | null
  window?: Window | null
  originContext?: () => string | undefined
  reducedMotion?: () => boolean
}

type VisibleRect = { left: number; top: number; right: number; bottom: number; width: number; height: number }

function docOf(env: { document?: Document | null }, element?: Element | null): Document | null {
  return env.document ?? element?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
}

function styleOf(element: Element, doc: Document): CSSStyleDeclaration | null {
  try {
    const view = doc.defaultView
    return view?.getComputedStyle ? view.getComputedStyle(element) : typeof getComputedStyle === 'function' ? getComputedStyle(element) : null
  } catch {
    return null
  }
}

function finiteRectOf(element: Element): (Box & { right: number; bottom: number }) | null {
  let rect: DOMRect
  try {
    rect = element.getBoundingClientRect()
  } catch {
    return null
  }
  const left = Number(rect.left)
  const top = Number(rect.top)
  const width = Number(rect.width)
  const height = Number(rect.height)
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null
  const right = Number.isFinite(Number(rect.right)) ? Number(rect.right) : left + width
  const bottom = Number.isFinite(Number(rect.bottom)) ? Number(rect.bottom) : top + height
  if (![right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return null
  return { left, top, width, height, right, bottom }
}

export function pathOfHref(href: string | null | undefined): string | null {
  if (!href) return null
  try {
    return new URL(href, 'http://app.test').pathname
  } catch {
    return null
  }
}

function keyMatchesCover(cover: Element, key: string): boolean {
  const keyed = cover.closest('[data-book-cover-key]')
  if (keyed) {
    if (keyed.getAttribute('data-book-cover-key') !== key) return false
    const anchor = cover.closest('a[href]')
    if (anchor) {
      const path = pathOfHref(anchor.getAttribute('href'))
      if (path && path.startsWith('/book/') && path !== `/book/${key}`) return false
    }
    return true
  }
  const anchor = cover.closest('a[href]')
  if (!anchor) return false
  return pathOfHref(anchor.getAttribute('href')) === `/book/${key}`
}

function inAllowedLayer(cover: Element, searchOrigin: boolean): boolean {
  if (cover.closest(CLOSE_LAYER_SELECTOR)) return false
  const overlay = cover.closest(SEARCH_OVERLAY)
  if (searchOrigin) {
    if (!overlay) return false
    const dialog = cover.closest('[role="dialog"]')
    if (dialog && dialog !== overlay && !overlay.contains(dialog)) return false
    return true
  }
  // A page-origin close may never morph to a cover inside Search; another sheet may be
  // the parent origin (e.g. a friend's Want to read sheet), while other dialogs are excluded.
  if (overlay) return false
  const dialog = cover.closest('[role="dialog"]')
  return !dialog || dialog.matches('section.sheet')
}

function isVisibleInTree(element: Element, doc: Document): boolean {
  if (typeof (element as Element & { checkVisibility?: (options?: Record<string, boolean>) => boolean }).checkVisibility === 'function') {
    try {
      const visible = (element as Element & { checkVisibility: (options?: Record<string, boolean>) => boolean }).checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
        contentVisibilityAuto: true,
      })
      if (!visible) return false
    } catch {
      // ignore unsupported option sets; the computed-style walk below is authoritative
    }
  }
  if (doc.documentElement?.hasAttribute('inert')) return false
  for (let node: Element | null = element; node && node !== doc.documentElement; node = node.parentElement) {
    if (node.hasAttribute('hidden')) return false
    if (node.hasAttribute('inert')) {
      const bodyLevel = node === doc.body || node.parentElement === doc.body
      if (!bodyLevel) return false
    }
    const style = styleOf(node, doc)
    if (!style) continue
    if (style.display === 'none') return false
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return false
    if (style.contentVisibility === 'hidden') return false
    const opacity = style.opacity === '' ? 1 : Number.parseFloat(style.opacity)
    if (Number.isFinite(opacity) && opacity <= 0) return false
  }
  return true
}

function clipsOverflow(value: string | undefined): boolean {
  return value === 'auto' || value === 'scroll' || value === 'hidden' || value === 'clip' || value === 'overlay'
}

function viewportOf(doc: Document, win: Window | null): { width: number; height: number } {
  const width = win?.innerWidth || doc.documentElement?.clientWidth || 390
  const height = win?.innerHeight || doc.documentElement?.clientHeight || 844
  return { width, height }
}

function insetClipRect(clipPath: string, box: { left: number; top: number; width: number; height: number; right: number; bottom: number }): { left: number; top: number; right: number; bottom: number } | null {
  const value = clipPath.trim()
  if (!value || value === 'none') return box
  const match = /^inset\(([\s\S]+)\)$/i.exec(value)
  if (!match) return null
  let inner = (match[1] ?? '').trim()
  const round = inner.search(/\bround\b/i)
  if (round >= 0) inner = inner.slice(0, round).trim()
  const tokens = inner.split(/\s+/).filter(Boolean)
  if (tokens.length < 1 || tokens.length > 4) return null
  const resolve = (token: string, basis: number): number | null => {
    if (token === '0') return 0
    const px = /^(-?\d*\.?\d+)px$/i.exec(token)
    if (px) return Number.parseFloat(px[1] ?? '')
    const percent = /^(-?\d*\.?\d+)%$/i.exec(token)
    if (percent) return (basis * Number.parseFloat(percent[1] ?? '')) / 100
    return null
  }
  const topToken = tokens[0] ?? '0'
  const rightToken = tokens[1] ?? topToken
  const bottomToken = tokens[2] ?? topToken
  const leftToken = tokens[3] ?? rightToken
  const top = resolve(topToken, box.height)
  const right = resolve(rightToken, box.width)
  const bottom = resolve(bottomToken, box.height)
  const left = resolve(leftToken, box.width)
  if (top === null || right === null || bottom === null || left === null) return null
  const clipped = {
    left: box.left + left,
    top: box.top + top,
    right: box.right - right,
    bottom: box.bottom - bottom,
  }
  if (![clipped.left, clipped.top, clipped.right, clipped.bottom].every(Number.isFinite)) return null
  if (clipped.right <= clipped.left || clipped.bottom <= clipped.top) return null
  return clipped
}

function visibleRectOf(cover: Element, box: Box & { right: number; bottom: number }, doc: Document, win: Window | null): VisibleRect | null {
  const viewport = viewportOf(doc, win)
  let left = Math.max(box.left, 0)
  let top = Math.max(box.top, 0)
  let right = Math.min(box.right, viewport.width)
  let bottom = Math.min(box.bottom, viewport.height)
  if (right <= left || bottom <= top) return null
  const coverStyle = styleOf(cover, doc)
  if (coverStyle?.clipPath && coverStyle.clipPath !== 'none') {
    const clipped = insetClipRect(coverStyle.clipPath, box)
    if (!clipped) return null
    left = Math.max(left, clipped.left)
    right = Math.min(right, clipped.right)
    top = Math.max(top, clipped.top)
    bottom = Math.min(bottom, clipped.bottom)
    if (right <= left || bottom <= top) return null
  }
  for (let node = cover.parentElement; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
    const style = styleOf(node, doc)
    if (!style) continue
    const contain = style.contain ?? ''
    const paintClip = /\b(paint|strict|content)\b/.test(contain)
    const clipPath = Boolean(style.clipPath) && style.clipPath !== 'none'
    const clipX = clipsOverflow(style.overflowX) || paintClip
    const clipY = clipsOverflow(style.overflowY) || paintClip
    if (!clipX && !clipY && !clipPath) continue
    const ancestor = finiteRectOf(node)
    if (!ancestor) continue
    if (clipX) {
      left = Math.max(left, ancestor.left)
      right = Math.min(right, ancestor.right)
    }
    if (clipY) {
      top = Math.max(top, ancestor.top)
      bottom = Math.min(bottom, ancestor.bottom)
    }
    if (clipPath) {
      const clipped = insetClipRect(style.clipPath, ancestor)
      if (!clipped) return null
      left = Math.max(left, clipped.left)
      right = Math.min(right, clipped.right)
      top = Math.max(top, clipped.top)
      bottom = Math.min(bottom, clipped.bottom)
    }
    if (right <= left || bottom <= top) return null
  }
  const width = right - left
  const height = bottom - top
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return { left, top, right, bottom, width, height }
}

function isOccluded(cover: Element, visible: VisibleRect, doc: Document): boolean {
  const elementsAtPoint = (doc as Document & { elementsFromPoint?: (x: number, y: number) => Element[] }).elementsFromPoint
  if (typeof elementsAtPoint !== 'function') return false
  const x = visible.left + visible.width / 2
  const y = visible.top + visible.height / 2
  let stack: Element[]
  // The open sheet makes the page and Search overlay body-level inert; browsers then
  // omit those subtrees from elementsFromPoint. Lift only body-level modal inert for the
  // synchronous hit test (nested inert covers were already rejected), then restore it.
  const lifted: { element: Element; value: string | null }[] = []
  for (const element of doc.querySelectorAll('[inert]')) {
    if (element !== doc.body && element.parentElement !== doc.body) continue
    lifted.push({ element, value: element.getAttribute('inert') })
    element.removeAttribute('inert')
  }
  try {
    stack = elementsAtPoint.call(doc, x, y)
  } catch {
    return false
  } finally {
    for (const { element, value } of lifted) element.setAttribute('inert', value ?? '')
  }
  if (!stack.length) return false
  const top = stack.find((element) => !element.closest(HIT_IGNORE_SELECTOR)) ?? null
  if (!top) return false
  if (top === doc.body || top === doc.documentElement) return false
  return !(top === cover || cover.contains(top) || top.contains(cover))
}

/**
 * Validates a live cover for keyed morphing and returns its full measured box,
 * or null when it must not be a close target (hidden, clipped, inert, occluded,
 * wrong key/layer, non-finite box or below the visibility threshold).
 */
export function validateBookSheetCover(cover: Element | null | undefined, key: string, options: CoverValidationOptions = {}): Box | null {
  if (!cover || !key || typeof cover.getBoundingClientRect !== 'function') return null
  const doc = docOf(options, cover)
  if (!doc || !cover.isConnected) return null
  const win = options.window ?? doc.defaultView
  if (!inAllowedLayer(cover, Boolean(options.searchOrigin))) return null
  if (!keyMatchesCover(cover, key)) return null
  if (!isVisibleInTree(cover, doc)) return null
  const box = finiteRectOf(cover)
  if (!box) return null
  const visible = visibleRectOf(cover, box, doc, win)
  if (!visible) return null
  if (visible.width < CLOSE_TARGET_MIN_VISIBLE_PX || visible.height < CLOSE_TARGET_MIN_VISIBLE_PX) return null
  if ((visible.width * visible.height) / (box.width * box.height) < CLOSE_TARGET_MIN_VISIBLE_RATIO) return null
  if (isOccluded(cover, visible, doc)) return null
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

function flightIdOf(cover: Element): string | undefined {
  return cover.closest('[data-book-flight-id]')?.getAttribute('data-book-flight-id') ?? undefined
}

function triggerForCover(cover: HTMLElement, key: string): HTMLElement {
  const anchor = cover.closest<HTMLElement>('a[href]')
  if (anchor && pathOfHref(anchor.getAttribute('href')) === `/book/${key}`) return anchor
  const keyed = cover.closest<HTMLElement>('[data-book-cover-key]')
  if (keyed) return keyed
  return anchor ?? cover
}

function centerOfBox(box: Box): { x: number; y: number } {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

function referenceCenter(reference: Element | Box | null | undefined, doc: Document, win: Window | null): { x: number; y: number } {
  if (reference) {
    if ('getBoundingClientRect' in reference && typeof reference.getBoundingClientRect === 'function') {
      const box = finiteRectOf(reference as Element)
      if (box) return centerOfBox(box)
    } else if (typeof reference === 'object') {
      const box = reference as Box
      if ([box.left, box.top, box.width, box.height].every(Number.isFinite) && box.width > 0 && box.height > 0) return centerOfBox(box)
    }
  }
  const viewport = viewportOf(doc, win)
  return { x: viewport.width / 2, y: viewport.height / 2 }
}

function collectCandidates(key: string, doc: Document): HTMLElement[] {
  const seen = new Set<HTMLElement>()
  const covers: HTMLElement[] = []
  const add = (cover: HTMLElement | null) => {
    if (!cover || seen.has(cover)) return
    seen.add(cover)
    covers.push(cover)
  }
  for (const root of doc.querySelectorAll<HTMLElement>('[data-book-cover-key]')) {
    if (root.getAttribute('data-book-cover-key') !== key) continue
    if (root.matches('[data-cover]')) add(root)
    add(root.querySelector<HTMLElement>('[data-cover]'))
  }
  for (const anchor of doc.querySelectorAll<HTMLElement>('a[href]')) {
    if (pathOfHref(anchor.getAttribute('href')) !== `/book/${key}`) continue
    if (anchor.matches('[data-cover]')) add(anchor)
    add(anchor.querySelector<HTMLElement>('[data-cover]'))
  }
  return covers
}

/** Finds the best live cover of a Book key on the page for paging/focus/return (`paginate`, pager row lookup). */
export function findBookSheetCoverOnPage(key: string, options: BookSheetPageCoverOptions = {}): BookSheetCloseTarget | null {
  if (!key) return null
  const doc = options.document ?? (typeof document !== 'undefined' ? document : null)
  if (!doc) return null
  const win = options.window ?? doc.defaultView
  const searchOrigin = isSearchOriginContext(options.originContext) || Boolean(options.searchOrigin)
  const validation = { document: doc, window: win, searchOrigin }
  const preferred = new Set(options.preferredFlightIds?.filter((id): id is string => Boolean(id)) ?? [])
  const reference = referenceCenter(options.reference, doc, win)
  const valid: { cover: HTMLElement; box: Box; trigger: HTMLElement; preferred: boolean; distance: number }[] = []
  for (const cover of collectCandidates(key, doc)) {
    const box = validateBookSheetCover(cover, key, validation)
    if (!box) continue
    const center = centerOfBox(box)
    const distance = Math.hypot(center.x - reference.x, center.y - reference.y)
    valid.push({
      cover,
      box,
      trigger: triggerForCover(cover, key),
      preferred: preferred.has(flightIdOf(cover) ?? ''),
      distance,
    })
  }
  if (!valid.length) return null
  valid.sort((a, b) => {
    if (a.preferred !== b.preferred) return a.preferred ? -1 : 1
    if (a.distance !== b.distance) return a.distance - b.distance
    if (a.cover === b.cover) return 0
    return a.cover.compareDocumentPosition(b.cover) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  })
  const best = valid[0]
  if (!best) return null
  return { trigger: best.trigger, cover: best.cover, box: best.box }
}

/**
 * Resolves the close target for a Book sheet request, or null for the standard
 * leaf slide-down. Exact captured instance first; if that node is gone, a
 * nearest valid same-key copy only while the origin page context is unchanged.
 */
export function findBookSheetCloseTarget(
  request: Pick<BookOpen, 'key' | 'trigger' | 'cover' | 'returnCover' | 'originContext' | 'closeReason'>,
  env: BookSheetCloseEnv = {},
): BookSheetCloseTarget | null {
  if (!request?.key) return null
  if (closeReasonBlocksMorph(request.closeReason)) return null
  const doc = docOf(env, request.cover?.element ?? request.returnCover?.element ?? request.trigger ?? null)
  if (!doc) return null
  const win = env.window ?? doc.defaultView
  const reducedMotion = env.reducedMotion ?? (() => Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false))
  if (reducedMotion()) return null
  const hasOriginContext = typeof env.originContext === 'function'
  const currentContext = hasOriginContext ? env.originContext?.() : undefined
  if (request.originContext !== undefined && hasOriginContext && currentContext !== request.originContext) return null
  const contextUnchanged = request.originContext !== undefined && (!hasOriginContext || currentContext === request.originContext)
  const searchOrigin = isSearchOriginContext(request.originContext)
  const validation: CoverValidationOptions = { document: doc, window: win, searchOrigin }

  // 1. The exact tapped cover instance. If it is still connected but invalid
  // (hidden, clipped, inert, occluded), leaf rather than jumping to another copy.
  for (const captured of [request.cover, request.returnCover]) {
    if (!captured?.element) continue
    if (captured.key && captured.key !== request.key) return null
    if (!captured.element.isConnected) continue
    const box = validateBookSheetCover(captured.element, request.key, validation)
    if (!box) return null
    return { trigger: triggerForCover(captured.element, request.key), cover: captured.element, box }
  }

  // 2. Nearest valid same-key copy / trigger cover only while the origin page
  // context is present and unchanged (programmatic opens, replaced nodes, paging).
  if (!contextUnchanged) return null
  const trigger = request.trigger
  if (trigger?.isConnected) {
    const direct = trigger.matches('[data-cover]') ? trigger : trigger.querySelector<HTMLElement>('[data-cover]')
    if (direct) {
      const box = validateBookSheetCover(direct, request.key, validation)
      if (box) return { trigger, cover: direct, box }
    }
  }
  const reference = request.returnCover?.rect ?? request.cover?.rect ?? request.trigger ?? null
  return findBookSheetCoverOnPage(request.key, {
    document: doc,
    window: win,
    originContext: request.originContext,
    reference,
    preferredFlightIds: [request.cover?.flightId, request.returnCover?.flightId],
  })
}
