// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { heroCoverAnchor, type ReaderHeroViewport } from '../app/utils/readerAnchor'

/**
 * The reader's hero anchor (L1 nested): the opening/closing flight measures the
 * real `[data-cover]` cover + loaded image on the Book page or inside the Book
 * sheet, and falls back to the reader's own fade when the face is flipped, the
 * cover is hidden/3D-only, or it is outside the visible scrollport/viewport.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const VIEWPORT: ReaderHeroViewport = { left: 0, top: 0, right: 390, bottom: 844 }

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function stubRect(element: Element, box: DOMRect) {
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => box, configurable: true })
}

function makeHero(options: { cover?: DOMRect; image?: Partial<HTMLImageElement>; wrapper?: string; sheetBody?: DOMRect | null } = {}) {
  let host: HTMLElement = document.createElement('section')
  document.body.append(host)
  let body: HTMLElement | null = null
  if (options.sheetBody !== null) {
    body = document.createElement('div')
    body.setAttribute('data-sheet-body', '')
    body.style.overflowY = 'auto'
    stubRect(body, options.sheetBody ?? rect(0, 0, 390, 844))
    document.body.append(body)
    body.append(host)
  }
  if (options.wrapper) {
    const wrap = document.createElement('div')
    wrap.innerHTML = options.wrapper
    host.append(wrap)
    const inner = wrap.firstElementChild as HTMLElement
    host = inner
  }
  const flip = document.createElement('div')
  flip.setAttribute('data-flipped', '')
  flip.hidden = true
  host.append(flip)
  const cover = document.createElement('div')
  cover.setAttribute('data-cover', '')
  stubRect(cover, options.cover ?? rect(100, 80, 180, 270))
  const img = document.createElement('img')
  img.src = 'https://covers.test/hero.jpg'
  Object.defineProperty(img, 'complete', { value: options.image?.complete ?? true, configurable: true })
  Object.defineProperty(img, 'naturalWidth', { value: options.image?.naturalWidth ?? 600, configurable: true })
  cover.append(img)
  host.append(cover)
  return { host, cover, img, body, cleanup: () => body?.remove() ?? host.remove() }
}

describe('heroCoverAnchor', () => {
  it('measures the live front cover and loaded image in the viewport or sheet scrollport', () => {
    const { host, cover, img, cleanup } = makeHero()
    const anchor = heroCoverAnchor(host, VIEWPORT)
    expect(anchor).not.toBeNull()
    expect(need(anchor).el).toBe(cover)
    expect(need(anchor).img).toBe(img)
    expect(need(anchor).src).toContain('hero.jpg')
    expect(need(anchor).box).toEqual({ left: 100, top: 80, width: 180, height: 270 })
    cleanup()
  })

  it('returns null without a hero, a cover, a loaded image or a usable rect', () => {
    expect(heroCoverAnchor(null, VIEWPORT)).toBeNull()
    const empty = document.createElement('section')
    expect(heroCoverAnchor(empty, VIEWPORT)).toBeNull()

    const missing = makeHero()
    missing.img.remove()
    expect(heroCoverAnchor(missing.host, VIEWPORT)).toBeNull()
    missing.cleanup()

    const loading = makeHero({ image: { complete: false } })
    expect(heroCoverAnchor(loading.host, VIEWPORT)).toBeNull()
    loading.cleanup()

    const broken = makeHero({ image: { naturalWidth: 0 } })
    expect(heroCoverAnchor(broken.host, VIEWPORT)).toBeNull()
    broken.cleanup()

    const zero = makeHero({ cover: rect(0, 0, 0, 0) })
    expect(heroCoverAnchor(zero.host, VIEWPORT)).toBeNull()
    zero.cleanup()
  })

  it('falls back to the fade for the back face, clones, hidden or 3D-only covers', () => {
    const flipped = makeHero()
    need(flipped.cover.parentElement).setAttribute('data-flipped', '')
    expect(heroCoverAnchor(flipped.host, VIEWPORT)).toBeNull()
    flipped.cleanup()

    const hiddenFlight = makeHero()
    hiddenFlight.cover.setAttribute('data-flight-hidden', '')
    expect(heroCoverAnchor(hiddenFlight.host, VIEWPORT)).toBeNull()
    hiddenFlight.cleanup()

    const deadCopy = makeHero()
    const was = document.createElement('div')
    was.setAttribute('data-edition-was', '')
    was.append(deadCopy.cover)
    expect(heroCoverAnchor(was, VIEWPORT)).toBeNull()
    deadCopy.cleanup()

    const only3d = makeHero()
    only3d.cover.setAttribute('data-cover-3d', '')
    expect(heroCoverAnchor(only3d.host, VIEWPORT)).toBeNull()
    only3d.cleanup()

    const styleHidden = makeHero()
    styleHidden.cover.style.visibility = 'hidden'
    expect(heroCoverAnchor(styleHidden.host, VIEWPORT)).toBeNull()
    styleHidden.cleanup()
  })

  it('falls back when the cover is outside the sheet scrollport or viewport', () => {
    // Sheet body scrolled past the hero: cover above the body's visible box.
    const above = makeHero({ cover: rect(100, -400, 180, 270), sheetBody: rect(0, 60, 390, 784) })
    expect(heroCoverAnchor(above.host, VIEWPORT)).toBeNull()
    above.cleanup()

    // Body scrolled down: hero left above the clipped scrollport.
    const scrolled = makeHero({ cover: rect(100, -100, 180, 270), sheetBody: rect(0, 120, 390, 724) })
    expect(heroCoverAnchor(scrolled.host, VIEWPORT)).toBeNull()
    scrolled.cleanup()

    // Still partly visible with its centre inside: flight is allowed.
    const visible = makeHero({ cover: rect(100, 150, 180, 270), sheetBody: rect(0, 120, 390, 724) })
    expect(heroCoverAnchor(visible.host, VIEWPORT)).not.toBeNull()
    visible.cleanup()

    // Below the viewport.
    const below = makeHero({ cover: rect(100, 900, 180, 270) })
    expect(heroCoverAnchor(below.host, VIEWPORT)).toBeNull()
    below.cleanup()
  })

  it('Reader measures flat after stillCovers and always passes the live hero, never a clone', () => {
    const reader = read('components/reader/Reader.vue')
    expect(reader).toContain('import { heroCoverAnchor } from \'~/utils/readerAnchor\'')
    expect(reader).toMatch(/function heroImage\(\) \{[\s\S]*?stillCovers\(\)[\s\S]*?heroCoverAnchor\(props\.hero\)/)
    expect(reader).not.toContain("querySelector<HTMLElement>('[data-cover]')")
    expect(reader).not.toContain('rectOf(sheet)')

    const host = read('components/book/DetailReader.vue')
    expect(host).toContain(':hero="hero"')
    expect(host).toContain('hero?: HTMLElement | null')
    // The real hero section arrives from the body/sheet, not a copied/flight element.
    expect(host).not.toContain('heroWas')
    expect(host).not.toContain('cloneNode')
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
