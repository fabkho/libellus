// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { captureCoverSource } from '../app/utils/bookSheetCover'

function rect(width = 60, height = 100): DOMRect {
  return { left: 10, top: 10, width, height, x: 10, y: 10, right: 10 + width, bottom: 10 + height, toJSON: () => ({}) } as DOMRect
}

function coverBox(images: HTMLImageElement[] = []): HTMLElement {
  const box = document.createElement('div')
  box.setAttribute('data-cover', '')
  box.getBoundingClientRect = () => rect()
  box.append(...images)
  document.body.append(box)
  return box
}

function image(spec: { width?: number; height?: number; complete?: boolean; classes?: string } = {}): HTMLImageElement {
  const element = document.createElement('img')
  Object.defineProperty(element, 'complete', { configurable: true, value: spec.complete ?? true })
  Object.defineProperty(element, 'naturalWidth', { configurable: true, value: spec.width ?? 300 })
  Object.defineProperty(element, 'naturalHeight', { configurable: true, value: spec.height ?? 600 })
  if (spec.classes) element.className = spec.classes
  return element
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('captureCoverSource ratio', () => {
  it('captures the loaded foreground artwork ratio for the cold hero frame', () => {
    const box = coverBox([image({ width: 300, height: 600 }), image({ width: 300, height: 450, classes: 'halo' })])
    const captured = captureCoverSource(box)
    expect(captured?.ratio).toBeCloseTo(0.5, 4)
    expect(captured?.copy).toBeTruthy()
  })

  it('ignores an unloaded, blank or missing foreground image', () => {
    const loading = captureCoverSource(coverBox([image({ complete: false })]))
    expect(loading?.ratio).toBeNull()
    const blank = captureCoverSource(coverBox([image({ width: 1, height: 1 })]))
    expect(blank?.ratio).toBeNull()
    const cloth = captureCoverSource(coverBox())
    expect(cloth?.ratio).toBeNull()
  })
})


describe('captureCoverSource identifiers and dead-copy scrubbing', () => {
  it('captures the nearest Book key and flight id and strips them from the copy', () => {
    const anchor = document.createElement('a')
    anchor.setAttribute('href', '/book/book-a')
    anchor.setAttribute('data-book-cover-key', 'book-a')
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-book-flight-id', 'flight-a')
    const box = coverBox()
    wrapper.append(box)
    anchor.append(wrapper)
    document.body.append(anchor)
    const captured = captureCoverSource(box)
    expect(captured?.key).toBe('book-a')
    expect(captured?.flightId).toBe('flight-a')
    expect(captured?.copy.hasAttribute('data-book-cover-key')).toBe(false)
    expect(captured?.copy.hasAttribute('data-book-flight-id')).toBe(false)
  })
})
