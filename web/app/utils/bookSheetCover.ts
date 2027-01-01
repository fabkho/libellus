/**
 * Cover-origin morph capture for the Book sheet (docs/MOTION.md, Book sheet
 * grows out of its cover), reusing the page-flight snapshot copy and FLIP
 * arithmetic. The tap captures the live cover's rect, radius and dead copy
 * before the sheet mounts; the enter/leave hooks measure the hero against it.
 */
import { isBlankCover } from '#layers/ui/app/utils/cloth'
import { boxOf, lerpBox, transformFrom, type Box } from '~/utils/flight'
import { coverCopy } from '~/utils/snapshot'

export type CapturedCoverSource = {
  /** The live origin cover, hidden while its copy is in the air (null once detached). */
  element: HTMLElement | null
  /** Its box on screen at capture time. */
  rect: Box
  /** Its corner radius at capture time. */
  radius: string
  /** The loaded artwork's shape, so the incoming hero starts at the origin's frame before its own image loads. */
  ratio?: number | null
  /** A still copy of its sheet (`[data-cover]`), for the flight layer. */
  copy: HTMLElement
  /** The Book page key of the cover's identified wrapper/link at capture time. */
  key?: string
  /** The cover instance id of its rendered wrapper at capture time. */
  flightId?: string
}

/** The ratio of the origin's already-loaded artwork (null while it is loading, a blank stand-in or the cloth). */
function loadedRatioOf(element: HTMLElement): number | null {
  const image = element.querySelector<HTMLImageElement>('img:not(.halo):not(.backing)')
  if (!image?.complete) return null
  const { naturalWidth, naturalHeight } = image
  if (!naturalWidth || !naturalHeight || isBlankCover(naturalWidth, naturalHeight)) return null
  const ratio = naturalWidth / naturalHeight
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

const finiteBox = (box: Box): Box | null => {
  const { left, top, width, height } = box
  if (![left, top, width, height].every((value) => Number.isFinite(value))) return null
  if (width <= 0 || height <= 0) return null
  return box
}

/** Capture a live cover sheet for a later morph; null when it has no box to fly from. */
export function captureCoverSource(element: HTMLElement | null | undefined): CapturedCoverSource | null {
  if (!element || !element.isConnected) return null
  let rect: Box | null
  try {
    rect = finiteBox(boxOf(element.getBoundingClientRect()))
  } catch {
    rect = null
  }
  if (!rect) return null
  let radius: string
  try {
    radius = getComputedStyle(element).borderRadius || '0px'
  } catch {
    radius = '0px'
  }
  try {
    const key = element.closest('[data-book-cover-key]')?.getAttribute('data-book-cover-key') ?? undefined
    const flightId = element.closest('[data-book-flight-id]')?.getAttribute('data-book-flight-id') ?? undefined
    return {
      element,
      rect,
      radius,
      ratio: loadedRatioOf(element),
      copy: coverCopy(element),
      ...(key ? { key } : {}),
      ...(flightId ? { flightId } : {}),
    }
  } catch {
    return null
  }
}

/** Box of a live element, or null when missing, detached or without size. */
export function measureBox(element: Element | null | undefined): Box | null {
  if (!element || !element.isConnected) return null
  try {
    return finiteBox(boxOf(element.getBoundingClientRect()))
  } catch {
    return null
  }
}

/** The interpolated transform drawing `from` over `to` at progress `t` (0–1). */
export function morphTransform(from: Box, to: Box, t: number): string {
  return transformFrom(lerpBox(from, to, t), to)
}

/** Clip-path for the panel growing out of a box in screen coordinates. */
export function coverClipPath(panel: Box, cover: Box, radius: string): string {
  const top = Math.max(0, cover.top - panel.top)
  const left = Math.max(0, cover.left - panel.left)
  const right = Math.max(0, panel.left + panel.width - (cover.left + cover.width))
  const bottom = Math.max(0, panel.top + panel.height - (cover.top + cover.height))
  const width = Math.max(0, panel.width - left - right)
  const height = Math.max(0, panel.height - top - bottom)
  const r = Number.parseFloat(radius) || 12
  const clamped = Math.min(r, width / 2, height / 2)
  return `inset(${round(top)}px ${round(right)}px ${round(bottom)}px ${round(left)}px round ${round(clamped)}px)`
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}
