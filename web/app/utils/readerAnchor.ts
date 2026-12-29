/**
 * The reader's opening and closing flight measures the real hero cover on the
 * Book page or inside the Book sheet: the live `[data-cover]` element and its
 * loaded image, never a clone. If that cover is unavailable — missing, flipped
 * to the back face, held hidden for another flight, 3D-only (no DOM cover), or
 * outside the visible scrollport/viewport (the sheet body scrolled past the
 * hero) — the reader falls back to its own fade. `stillCovers()` is called by
 * the reader just before this measurement so a leaning cover is flat first.
 */
import type { Box } from '~/utils/flight'

export interface ReaderHeroAnchor {
  /** The live cover element (`[data-cover]`) the flight starts and ends at. */
  el: HTMLElement
  img: HTMLImageElement
  src: string
  box: Box
}

export interface ReaderHeroViewport {
  left: number
  top: number
  right: number
  bottom: number
}

function viewportOf(): ReaderHeroViewport {
  if (typeof window === 'undefined') return { left: 0, top: 0, right: 0, bottom: 0 }
  return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
}

function intersect(a: ReaderHeroViewport, b: ReaderHeroViewport): ReaderHeroViewport {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  }
}

function clips(style: CSSStyleDeclaration): boolean {
  const x = style.overflowX || ''
  const y = style.overflowY || ''
  const clipping = (value: string) => value === 'auto' || value === 'scroll' || value === 'hidden' || value === 'clip'
  return clipping(x) || clipping(y)
}

/**
 * Measures the hero cover anchor, or null when the reader must use its fade.
 * `hero` is the live hero section (not a copy); `bounds` is the visible
 * viewport (defaults to `window`).
 */
export function heroCoverAnchor(
  hero: HTMLElement | null,
  bounds: ReaderHeroViewport = viewportOf(),
): ReaderHeroAnchor | null {
  if (!hero) return null
  const cover = hero.querySelector<HTMLElement>('[data-cover]')
  if (!cover) return null
  // Back face showing (flip cover): the front cover is turned away, so no hero flight.
  if (cover.closest('[data-flipped]')) return null
  // Held hidden for another flight (page/shelf flight source) or a copy that is not the real hero.
  if (cover.closest('[data-flight-hidden], [data-edition-was]')) return null
  // 3D-only hero: no plain DOM cover to fly from.
  if (cover.closest('[data-cover-3d], [data-3d-only]')) return null
  const coverStyle = typeof getComputedStyle === 'function' ? getComputedStyle(cover) : null
  if (coverStyle && (coverStyle.display === 'none' || coverStyle.visibility === 'hidden' || coverStyle.opacity === '0')) return null
  const rect = cover.getBoundingClientRect()
  if (!(rect.width > 0 && rect.height > 0)) return null
  const img = cover.querySelector<HTMLImageElement>('img')
  if (!img || !img.complete || !(img.naturalWidth > 0)) return null
  const src = img.currentSrc || img.src
  if (!src) return null

  // Visible region: viewport ∩ clipping/scrollport ancestors (the sheet body scrolled past the hero).
  let visible: ReaderHeroViewport = { ...bounds }
  for (let el: HTMLElement | null = cover.parentElement; el; el = el.parentElement) {
    if (el.matches('[data-sheet-body]') || clips(getComputedStyle(el))) {
      const box = el.getBoundingClientRect()
      visible = intersect(visible, { left: box.left, top: box.top, right: box.right, bottom: box.bottom })
    }
  }
  if (visible.right <= visible.left || visible.bottom <= visible.top) return null
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  if (cx < visible.left || cx > visible.right || cy < visible.top || cy > visible.bottom) return null

  return {
    el: cover,
    img,
    src,
    box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
  }
}
