import { computed, ref, watch, type CSSProperties, type Ref } from 'vue'

const DEFAULT_RATIO = 2 / 3

function ratioOf(image: HTMLImageElement): number | null {
  const { naturalWidth, naturalHeight } = image
  if (!naturalWidth || !naturalHeight) return null
  const ratio = naturalWidth / naturalHeight
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

/** Reads the live cover image's intrinsic ratio so the sheet hero box can keep its height and take the artwork's width. */
export function useSheetCoverFit(source: () => string | null, root: Ref<HTMLElement | null>) {
  const ratio = ref(DEFAULT_RATIO)

  function read() {
    const element = root.value
    if (!element) return
    for (const image of element.querySelectorAll('img')) {
      if (!image.complete) continue
      const value = ratioOf(image)
      if (!value) continue
      ratio.value = value
      return
    }
  }

  function onCoverLoad(event: Event) {
    const target = event.target
    if (!(target instanceof HTMLImageElement)) return
    const value = ratioOf(target)
    if (value) ratio.value = value
  }

  watch(source, () => {
    ratio.value = DEFAULT_RATIO
    read()
  }, { flush: 'post' })
  watch(root, read, { flush: 'post', immediate: true })

  return {
    coverFitStyle: computed<CSSProperties>(() => ({ '--book-sheet-cover-ratio': `${ratio.value}` })),
    onCoverLoad,
  }
}
