// @vitest-environment jsdom
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { candidateMatchesSource, coverCandidateReady, DEFAULT_COVER_RATIO, foregroundCoverImages, useCoverFit, useSheetCoverFit } from '../app/components/book/bookSheetCoverFit'

type ImageSpec = { width?: number; height?: number; complete?: boolean; src?: string; classes?: string }

function cover(spec: ImageSpec = {}) {
  const image = document.createElement('img')
  Object.defineProperty(image, 'complete', { configurable: true, value: spec.complete ?? true })
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: spec.width ?? 300 })
  Object.defineProperty(image, 'naturalHeight', { configurable: true, value: spec.height ?? 400 })
  if (spec.classes) image.className = spec.classes
  if (spec.src !== undefined) image.setAttribute('src', spec.src)
  return image
}

function coverBox(...images: HTMLImageElement[]) {
  const box = document.createElement('div')
  box.setAttribute('data-cover', '')
  box.append(...images)
  return box
}

function setup(root: HTMLElement | null, sourceValue = 'book-a\0cover-a', property?: string) {
  const source = ref<string | null>(sourceValue)
  const rootRef = ref<HTMLElement | null>(root)
  const scope = effectScope()
  scopes.push(scope)
  const fit = scope.run(() => (property ? useCoverFit(() => source.value, rootRef, property) : useSheetCoverFit(() => source.value, rootRef)))
  if (!fit) throw new Error('expected cover fit')
  return { fit, source, rootRef }
}

const scopes: { stop(): void }[] = []

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  document.body.innerHTML = ''
})

const TALL_A = 'https://is1-ssl.mzstatic.com/image/thumb/art-a/600x900bb.jpg'
const TALL_B = 'https://is1-ssl.mzstatic.com/image/thumb/art-b/600x900bb.jpg'

describe('book sheet cover fit', () => {
  it('reads the first complete cover with intrinsic dimensions when mounted', async () => {
    const root = document.createElement('div')
    root.append(
      cover({ complete: false, width: 1200, height: 800 }),
      cover({ width: 0, height: 400 }),
      cover({ width: 300, height: 400 }),
      cover({ width: 1200, height: 800 }),
    )
    const { fit } = setup(root)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.75' })
  })

  it('adopts a loaded cover ratio and ignores non-image or invalid loads', async () => {
    const root = document.createElement('div')
    const image = cover({ complete: false, width: 0, height: 0 })
    root.append(image)
    const { fit } = setup(root)
    root.addEventListener('load', fit.onCoverLoad, true)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(2 / 3) })

    Object.defineProperty(image, 'complete', { configurable: true, value: true })
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 1200 })
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 800 })
    image.dispatchEvent(new Event('load'))
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '1.5' })

    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 0 })
    image.dispatchEvent(new Event('load'))
    const other = document.createElement('div')
    root.append(other)
    other.dispatchEvent(new Event('load', { bubbles: true }))
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '1.5' })
  })

  it('resets to the default on source changes and re-reads when the root changes', async () => {
    const root = document.createElement('div')
    root.append(cover({ width: 300, height: 400 }))
    const { fit, source, rootRef } = setup(root)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.75' })

    root.replaceChildren(cover({ width: 1200, height: 800 }))
    source.value = 'book-b\0cover-b'
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '1.5' })

    const replacement = document.createElement('div')
    replacement.append(cover({ width: 600, height: 600 }))
    rootRef.value = replacement
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '1' })

    replacement.replaceChildren()
    source.value = 'book-c\0cover-c'
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(2 / 3) })
  })

  it('takes a custom CSS property and remembers a measured URL cover for the next view', async () => {
    const sourceKey = `book-cache\0${TALL_A}`
    const root = document.createElement('div')
    const image = cover({ complete: false, width: 300, height: 600, src: TALL_A })
    root.append(image)
    const first = setup(root, sourceKey, '--book-cover-ratio')
    first.fit.onCoverLoad({ target: image } as unknown as Event)
    expect(first.fit.coverFitStyle.value).toEqual({ '--book-cover-ratio': '0.5' })

    const empty = document.createElement('div')
    empty.append(cover({ complete: false, width: 0, height: 0 }))
    const second = setup(empty, sourceKey, '--book-cover-ratio')
    await nextTick()
    expect(second.fit.coverFitStyle.value).toEqual({ '--book-cover-ratio': '0.5' })
  })

  it('measures only the foreground candidate, never the halo, backing or a blank stand-in', async () => {
    const root = document.createElement('div')
    const halo = cover({ width: 300, height: 600, classes: 'halo' })
    const backing = cover({ width: 300, height: 600, classes: 'backing' })
    const blank = cover({ width: 1, height: 1, src: TALL_A })
    const box = coverBox(halo, backing, blank)
    root.append(box)
    const sourceKey = `foreground\0${TALL_A}`
    const { fit } = setup(root, sourceKey)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })
    expect(foregroundCoverImages(root)).toEqual([blank])
    expect(candidateMatchesSource(sourceKey, blank)).toBe(true)
    expect(coverCandidateReady(sourceKey, blank)).toBe(false)

    const foreground = cover({ width: 300, height: 600, src: TALL_A })
    box.append(foreground)
    fit.onCoverLoad({ target: foreground } as unknown as Event)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.5' })
    expect(foregroundCoverImages(root)).toEqual([blank, foreground])
  })

  it('does not let a reused row carry the previous Book dimensions into a new source', async () => {
    const root = document.createElement('div')
    const image = cover({ width: 300, height: 600, src: TALL_A })
    root.append(coverBox(image))
    const { fit, source } = setup(root, `reuse-a\0${TALL_A}`)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.5' })

    // Same DOM root, the row now asks for another Book while the old image is still complete in place.
    source.value = `reuse-b\0${TALL_B}`
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })
    expect(candidateMatchesSource(source.value, image)).toBe(false)
    expect(fit.onCoverLoad({ target: image } as unknown as Event)).toBeUndefined()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })

    image.setAttribute('src', 'https://is1-ssl.mzstatic.com/image/thumb/art-b/240x360bb.jpg')
    fit.onCoverLoad({ target: image } as unknown as Event)
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.5' })
  })

  it('rejects blank candidates and a candidate of another artwork', async () => {
    const root = document.createElement('div')
    const blank = cover({ width: 1, height: 1, src: TALL_A })
    const box = coverBox(blank)
    root.append(box)
    const { fit, source } = setup(root, `blank-a\0${TALL_A}`)
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })

    fit.onCoverLoad({ target: blank } as unknown as Event)
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })

    const other = cover({ width: 300, height: 600, src: TALL_B })
    box.append(other)
    await nextTick()
    expect(fit.onCoverLoad({ target: other } as unknown as Event)).toBeUndefined()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })

    source.value = `blank-b\0${TALL_B}`
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.5' })
  })

  it('resets the fit to the default when the cloth fallback takes over', async () => {
    const root = document.createElement('div')
    const image = cover({ width: 300, height: 600, src: TALL_A })
    root.append(coverBox(image))
    const { fit, source } = setup(root, `fallback\0${TALL_A}`)
    fit.onCoverLoad({ target: image } as unknown as Event)
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.5' })

    source.value = null
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })
  })

  it('requires the base loaded class, not a forced computed opacity, before a candidate counts as ready', () => {
    const root = document.createElement('div')
    const image = cover({ width: 300, height: 600, src: TALL_A, classes: 'opacity-0' })
    image.style.opacity = '1'
    root.append(coverBox(image))
    const sourceKey = `forced-opacity\0${TALL_A}`
    expect(image.style.opacity).toBe('1')
    expect(coverCandidateReady(sourceKey, image)).toBe(false)
    image.classList.remove('opacity-0')
    image.classList.add('opacity-100')
    expect(coverCandidateReady(sourceKey, image)).toBe(true)
  })

  it('seeds the frame from the tapped artwork ratio only for that source, then measures the hero image', async () => {
    const ART_SEED = 'https://is1-ssl.mzstatic.com/image/thumb/art-seed/600x900bb.jpg'
    const ART_OTHER = 'https://is1-ssl.mzstatic.com/image/thumb/art-other/600x900bb.jpg'
    const root = document.createElement('div')
    const image = cover({ complete: false, width: 0, height: 0, src: ART_SEED })
    root.append(image)
    const seed = () => 0.5
    const source = ref<string | null>(`seed-hero\0${ART_SEED}`)
    const rootRef = ref<HTMLElement | null>(root)
    const scope = effectScope()
    scopes.push(scope)
    const fit = scope.run(() => useSheetCoverFit(() => source.value, rootRef, seed))
    if (!fit) throw new Error('expected cover fit')
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': '0.5' })

    Object.defineProperty(image, 'complete', { configurable: true, value: true })
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 300 })
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 450 })
    fit.onCoverLoad({ target: image } as unknown as Event)
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(2 / 3) })

    source.value = `seed-other\0${ART_OTHER}`
    await nextTick()
    expect(fit.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })

    const empty = ref<string | null>(null)
    const cloth = effectScope()
    scopes.push(cloth)
    const clothFit = cloth.run(() => useCoverFit(() => empty.value, rootRef, '--book-sheet-cover-ratio', seed))
    expect(clothFit?.coverFitStyle.value).toEqual({ '--book-sheet-cover-ratio': String(DEFAULT_COVER_RATIO) })
  })
})
