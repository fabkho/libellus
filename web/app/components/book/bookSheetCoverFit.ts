import { computed, ref, watch, type CSSProperties, type Ref } from 'vue'
import { isBlankCover } from '#layers/ui/app/utils/cloth'
import { artworkOf } from '~/utils/cover'

export const DEFAULT_COVER_RATIO = 2 / 3
const CACHE_LIMIT = 128
const ratios = new Map<string, number>()
const HANDOFF = '[data-cover-handoff]'

function ratioOf(image: HTMLImageElement): number | null {
  const { naturalWidth, naturalHeight } = image
  if (!naturalWidth || !naturalHeight) return null
  if (isBlankCover(naturalWidth, naturalHeight)) return null
  const ratio = naturalWidth / naturalHeight
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

function remembered(key: string | null | undefined): number | null {
  return key ? ratios.get(key) ?? null : null
}

/** The requested artwork URL inside a `identity\0url` key (null when the key names no cover). */
export function requestedCoverUrl(source: string | null | undefined): string | null {
  if (!source) return null
  const at = source.lastIndexOf('\0')
  const url = at >= 0 ? source.slice(at + 1) : source
  return url || null
}

function looksLikeUrl(value: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(value)
}

/** Whether `image` is a foreground cover candidate for the current request: another artwork, a synthetic blank or a held handoff copy is never measured. */
export function candidateMatchesSource(source: string | null | undefined, image: HTMLImageElement): boolean {
  const request = requestedCoverUrl(source)
  if (!request) return false
  const candidate = image.currentSrc || image.src || ''
  if (!candidate) return !looksLikeUrl(request)
  if (!looksLikeUrl(request)) return true
  try {
    return artworkOf(candidate) === artworkOf(request)
  } catch {
    return candidate === request
  }
}

function isForegroundImage(image: HTMLImageElement): boolean {
  if (image.classList.contains('halo') || image.classList.contains('backing')) return false
  return !image.closest(HANDOFF)
}

/** The foreground cover images in `root`, in DOM order, never the halo, the whole-cover backing or a handoff copy. */
export function foregroundCoverImages(root: ParentNode | null | undefined): HTMLImageElement[] {
  if (!root) return []
  const scoped = [...root.querySelectorAll<HTMLImageElement>('[data-cover] img')]
  const pool = scoped.length ? scoped : [...root.querySelectorAll<HTMLImageElement>('img')]
  return pool.filter(isForegroundImage)
}

/** The one foreground cover image whose dimensions belong to the current request. */
export function foregroundCoverImage(root: ParentNode | null | undefined): HTMLImageElement | null {
  return foregroundCoverImages(root)[0] ?? null
}

/**
 * Whether UiCover has accepted and decoded the current foreground candidate: non-blank, matching this request's artwork,
 * complete, and marked loaded by the base (its own class, not merely a forced `opacity: 1`).
 */
export function coverCandidateReady(source: string | null | undefined, image: HTMLImageElement): boolean {
  if (!source || !isForegroundImage(image)) return false
  if (!candidateMatchesSource(source, image)) return false
  if (!image.complete) return false
  if (!ratioOf(image)) return false
  return image.classList.contains('opacity-100') && !image.classList.contains('opacity-0')
}

/**
 * Keeps the measured shape for the next view of the same cover (a pager peek
 * handing over to the active body, a reused row), so the frame starts at the
 * artwork's ratio instead of settling into it after the image loads. Only an
 * image that actually carried a URL is remembered, never a synthetic test img.
 */
function remember(key: string | null | undefined, image: HTMLImageElement, ratio: number): void {
  if (!key || !(image.currentSrc || image.src)) return
  ratios.delete(key)
  ratios.set(key, ratio)
  if (ratios.size > CACHE_LIMIT) {
    const oldest = ratios.keys().next().value
    if (oldest !== undefined) ratios.delete(oldest)
  }
}

/**
 * Reads the live cover image's intrinsic ratio so its frame can keep the reserved height and take the artwork's width.
 * Only a complete, non-blank foreground candidate matching the requested artwork is measured; when the cover is the
 * Placeholder cloth (`source` null) the fit resets to the default 2:3.
 */
export function useCoverFit(
  source: () => string | null,
  root: Ref<HTMLElement | null>,
  property = '--book-sheet-cover-ratio',
  initial?: () => number | null,
) {
  const seed = initial?.()
  const seedKey = source()
  const seeded = typeof seed === 'number' && Number.isFinite(seed) && seed > 0 ? seed : null
  const seedFor = (key: string | null): number | null => (key && key === seedKey ? seeded : null)
  const ratio = ref(remembered(source()) ?? seedFor(source()) ?? DEFAULT_COVER_RATIO)

  function read() {
    const key = source()
    const element = root.value
    if (!element || !key) return
    for (const image of foregroundCoverImages(element)) {
      if (!image.complete || !candidateMatchesSource(key, image)) continue
      const value = ratioOf(image)
      if (!value) continue
      ratio.value = value
      remember(key, image, value)
      return
    }
  }

  function onCoverLoad(event: Event) {
    const target = event.target
    if (!(target instanceof HTMLImageElement)) return
    if (!isForegroundImage(target)) return
    const element = root.value
    if (element && !element.contains(target)) return
    const key = source()
    if (!key || !candidateMatchesSource(key, target)) return
    const value = ratioOf(target)
    if (!value) return
    ratio.value = value
    remember(key, target, value)
  }

  watch(source, (key) => {
    ratio.value = remembered(key) ?? seedFor(key) ?? DEFAULT_COVER_RATIO
    read()
  }, { flush: 'post' })
  watch(root, read, { flush: 'post', immediate: true })

  return {
    coverFitStyle: computed<CSSProperties>(() => ({ [property]: `${ratio.value}` })),
    onCoverLoad,
  }
}

/** The Book sheet hero's cover fit (`--book-sheet-cover-ratio`). */
export function useSheetCoverFit(source: () => string | null, root: Ref<HTMLElement | null>, initial?: () => number | null) {
  return useCoverFit(source, root, '--book-sheet-cover-ratio', initial)
}
