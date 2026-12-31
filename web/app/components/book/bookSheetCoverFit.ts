import { computed, ref, watch, type CSSProperties, type Ref } from 'vue'

const DEFAULT_RATIO = 2 / 3
const CACHE_LIMIT = 128
const ratios = new Map<string, number>()

function ratioOf(image: HTMLImageElement): number | null {
  const { naturalWidth, naturalHeight } = image
  if (!naturalWidth || !naturalHeight) return null
  const ratio = naturalWidth / naturalHeight
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

function remembered(key: string | null | undefined): number | null {
  return key ? ratios.get(key) ?? null : null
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

/** Reads the live cover image's intrinsic ratio so its frame can keep the reserved height and take the artwork's width. */
export function useCoverFit(source: () => string | null, root: Ref<HTMLElement | null>, property = '--book-sheet-cover-ratio') {
  const ratio = ref(remembered(source()) ?? DEFAULT_RATIO)

  function read() {
    const element = root.value
    if (!element) return
    for (const image of element.querySelectorAll('img')) {
      if (!image.complete) continue
      const value = ratioOf(image)
      if (!value) continue
      ratio.value = value
      remember(source(), image, value)
      return
    }
  }

  function onCoverLoad(event: Event) {
    const target = event.target
    if (!(target instanceof HTMLImageElement)) return
    const value = ratioOf(target)
    if (!value) return
    ratio.value = value
    remember(source(), target, value)
  }

  watch(source, (key) => {
    ratio.value = remembered(key) ?? DEFAULT_RATIO
    read()
  }, { flush: 'post' })
  watch(root, read, { flush: 'post', immediate: true })

  return {
    coverFitStyle: computed<CSSProperties>(() => ({ [property]: `${ratio.value}` })),
    onCoverLoad,
  }
}

/** The Book sheet hero's cover fit (`--book-sheet-cover-ratio`). */
export function useSheetCoverFit(source: () => string | null, root: Ref<HTMLElement | null>) {
  return useCoverFit(source, root)
}
