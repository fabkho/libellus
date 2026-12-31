// @vitest-environment jsdom
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { useCoverFit, useSheetCoverFit } from '../app/components/book/bookSheetCoverFit'

type ImageSpec = { width?: number; height?: number; complete?: boolean }

function cover(spec: ImageSpec = {}) {
  const image = document.createElement('img')
  Object.defineProperty(image, 'complete', { configurable: true, value: spec.complete ?? true })
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: spec.width ?? 300 })
  Object.defineProperty(image, 'naturalHeight', { configurable: true, value: spec.height ?? 400 })
  return image
}

function setup(root: HTMLElement | null, sourceValue = 'book-a\0cover-a', property?: string) {
  const source = ref(sourceValue)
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
    const sourceKey = 'book-cache\0https://example.test/tall.png'
    const root = document.createElement('div')
    const image = cover({ complete: false, width: 300, height: 600 })
    Object.defineProperty(image, 'src', { configurable: true, value: 'https://example.test/tall.png' })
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
})
