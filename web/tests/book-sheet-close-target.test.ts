// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLOSE_TARGET_MIN_VISIBLE_PX,
  bookSheetOriginContext,
  closeReasonBlocksMorph,
  findBookSheetCloseTarget,
  findBookSheetCoverOnPage,
  mergeCloseReason,
  validateBookSheetCover,
} from '../app/utils/bookSheetCloseTarget'
import { coverCopy } from '../app/utils/snapshot'
import type { BookOpen } from '../app/utils/bookSheet'
import type { CapturedCoverSource } from '../app/utils/bookSheetCover'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const ORIGIN = bookSheetOriginContext('/library', false)
const SEARCH_ORIGIN = bookSheetOriginContext('/library', true)

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) } as DOMRect
}

function stubRect(element: Element, box: DOMRect): void {
  element.getBoundingClientRect = () => box
}

function makeCover(options: {
  key?: string
  flightId?: string
  box?: [number, number, number, number]
  href?: string
  parent?: Element
} = {}): { root: HTMLElement; cover: HTMLElement } {
  const root = document.createElement('div')
  if (options.key !== undefined) root.setAttribute('data-book-cover-key', options.key)
  if (options.flightId !== undefined) root.setAttribute('data-book-flight-id', options.flightId)
  const cover = document.createElement('div')
  cover.setAttribute('data-cover', '')
  const [left, top, width, height] = options.box ?? [20, 120, 60, 90]
  stubRect(cover, rect(left, top, width, height))
  root.append(cover)
  if (options.href) {
    const anchor = document.createElement('a')
    anchor.setAttribute('href', options.href)
    stubRect(anchor, rect(left, top, width, height))
    anchor.append(root)
    ;(options.parent ?? document.body).append(anchor)
    return { root: anchor, cover }
  }
  ;(options.parent ?? document.body).append(root)
  return { root, cover }
}

function capture(element: HTMLElement | null, key = A, flightId?: string, box: [number, number, number, number] = [20, 120, 60, 90]): CapturedCoverSource {
  return {
    element,
    rect: { left: box[0], top: box[1], width: box[2], height: box[3] },
    radius: '8px',
    copy: document.createElement('div'),
    ...(key ? { key } : {}),
    ...(flightId ? { flightId } : {}),
  }
}

function request(overrides: Partial<BookOpen> & Pick<BookOpen, 'key'>): BookOpen {
  return {
    id: 'req-1',
    href: `/book/${overrides.key}`,
    origin: 'standard',
    originContext: ORIGIN,
    ...overrides,
  }
}

afterEach(() => {
  document.body.innerHTML = ''
  delete (document as Document & { elementsFromPoint?: unknown }).elementsFromPoint
})

describe('Book sheet close reason and origin context helpers', () => {
  it('marks navigation/tab/context closes as leaf and preserves the first blocking reason', () => {
    for (const reason of ['navigation', 'tab', 'context', 'logout', 'edition-changed', 'target-changed', 'search']) {
      expect(closeReasonBlocksMorph(reason)).toBe(true)
    }
    for (const reason of ['ui', 'back', 'escape', 'scrim', 'swipe', 'removed', undefined]) {
      expect(closeReasonBlocksMorph(reason)).toBe(false)
    }
    expect(mergeCloseReason('navigation', 'ui')).toBe('navigation')
    expect(mergeCloseReason('ui', 'context')).toBe('context')
    expect(mergeCloseReason(undefined, 'ui')).toBe('ui')
  })

  it('encodes route and Search open state as the origin context', () => {
    expect(bookSheetOriginContext('/library', false)).toBe('/library|page')
    expect(bookSheetOriginContext('/book/a', true)).toBe('/book/a|search')
    expect(bookSheetOriginContext('/library', true, { query: 'Dune', answered: 'Dune', phase: 'done', own: [], others: [{ key: A }] })).toMatch(/^\/library\|search:/)
  })
})

describe('close-target cover validation', () => {
  it('accepts a fully visible keyed cover and returns its measured box', () => {
    const { cover } = makeCover({ key: A, flightId: 'f1' })
    expect(validateBookSheetCover(cover, A)).toEqual({ left: 20, top: 120, width: 60, height: 90 })
  })

  it('rejects disconnected, hidden, transparent, zero-size, offscreen and inert covers', () => {
    const detached = document.createElement('div')
    detached.setAttribute('data-cover', '')
    stubRect(detached, rect(20, 120, 60, 90))
    expect(validateBookSheetCover(detached, A)).toBeNull()

    for (const apply of [
      (el: HTMLElement) => { el.style.display = 'none' },
      (el: HTMLElement) => { el.style.visibility = 'hidden' },
      (el: HTMLElement) => { el.style.opacity = '0' },
      (el: HTMLElement) => { stubRect(el, rect(20, 120, 0, 90)) },
      (el: HTMLElement) => { stubRect(el, rect(-120, 120, 60, 90)) },
      (el: HTMLElement) => { el.setAttribute('hidden', '') },
    ]) {
      document.body.innerHTML = ''
      const { cover } = makeCover({ key: A })
      apply(cover)
      expect(validateBookSheetCover(cover, A)).toBeNull()
    }

    document.body.innerHTML = ''
    const pageRoot = document.createElement('div')
    document.body.append(pageRoot)
    const inertCard = document.createElement('div')
    inertCard.setAttribute('inert', '')
    pageRoot.append(inertCard)
    const { cover: inertCover } = makeCover({ key: A, parent: inertCard })
    expect(validateBookSheetCover(inertCover, A)).toBeNull()

    // An ancestor's opacity/visibility/display also hides it.
    for (const apply of [
      (el: HTMLElement) => { el.style.opacity = '0' },
      (el: HTMLElement) => { el.style.visibility = 'hidden' },
      (el: HTMLElement) => { el.style.display = 'none' },
    ]) {
      document.body.innerHTML = ''
      const wrapper = document.createElement('div')
      document.body.append(wrapper)
      const { cover } = makeCover({ key: A, parent: wrapper })
      apply(wrapper)
      expect(validateBookSheetCover(cover, A)).toBeNull()
    }
  })

  it('allows body-level modal inert (the page is intentionally inert under the sheet)', () => {
    const page = document.createElement('div')
    page.id = '__nuxt'
    page.setAttribute('inert', '')
    document.body.append(page)
    const { cover } = makeCover({ key: A, parent: page })
    expect(validateBookSheetCover(cover, A)).not.toBeNull()
  })

  it('applies the 24px and 50% visibility threshold inside scrollers and overflow clips', () => {
    const scroller = document.createElement('div')
    scroller.style.overflowX = 'auto'
    stubRect(scroller, rect(0, 0, 100, 300))
    document.body.append(scroller)
    // 60 wide cover at x=80: only 20 px visible (< 24 px and < 50%).
    const clipped = makeCover({ key: A, box: [80, 120, 60, 90], parent: scroller }).cover
    expect(validateBookSheetCover(clipped, A)).toBeNull()
    // 60 wide cover at x=50: 50 px visible (>= 24 and >= 50%).
    const mostly = makeCover({ key: A, box: [50, 120, 60, 90], parent: scroller }).cover
    expect(validateBookSheetCover(mostly, A)).not.toBeNull()

    document.body.innerHTML = ''
    const clip = document.createElement('div')
    clip.style.overflowY = 'clip'
    stubRect(clip, rect(0, 140, 300, 40))
    document.body.append(clip)
    const vertical = makeCover({ key: A, box: [20, 120, 60, 90], parent: clip }).cover
    // Only 40 of 90 px tall is visible (< 50%).
    expect(validateBookSheetCover(vertical, A)).toBeNull()
    expect(CLOSE_TARGET_MIN_VISIBLE_PX).toBe(24)
  })

  it('rejects covers inside sheet, pager, peek, flight, handoff and hidden layers', () => {
    for (const selector of [
      { tag: 'section', attrs: { 'data-testid': 'book.sheet' } },
      { tag: 'div', attrs: { 'data-testid': 'book.sheet.pager' } },
      { tag: 'div', attrs: { class: 'book-sheet-peek' } },
      { tag: 'div', attrs: { class: 'book-cover-flight-layer' } },
      { tag: 'div', attrs: { class: 'shelf-flight-layer' } },
      { tag: 'div', attrs: { 'data-flight-layer': '' } },
      { tag: 'div', attrs: { 'data-cover-handoff': '' } },
      { tag: 'div', attrs: { 'data-book-sheet-hidden': '' } },
    ]) {
      document.body.innerHTML = ''
      const layer = document.createElement(selector.tag)
      for (const [name, value] of Object.entries(selector.attrs)) layer.setAttribute(name, value)
      document.body.append(layer)
      const { cover } = makeCover({ key: A, parent: layer })
      expect(validateBookSheetCover(cover, A)).toBeNull()
    }
  })

  it('rejects covers occluded by another element but ignores the closing sheet layers', () => {
    const { cover } = makeCover({ key: A })
    const overlay = document.createElement('div')
    document.body.append(overlay)
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [overlay, cover],
    })
    expect(validateBookSheetCover(cover, A)).toBeNull()

    const sheet = document.createElement('section')
    sheet.setAttribute('data-testid', 'book.sheet')
    document.body.append(sheet)
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [sheet, cover],
    })
    expect(validateBookSheetCover(cover, A)).not.toBeNull()
  })

  it('requires the cover key to agree with attributes or the anchor path', () => {
    const wrongKey = makeCover({ key: B }).cover
    expect(validateBookSheetCover(wrongKey, A)).toBeNull()

    document.body.innerHTML = ''
    const viaHref = makeCover({ href: `/book/${A}?with=${B}` })
    expect(validateBookSheetCover(viaHref.cover, A)).not.toBeNull()
    expect(validateBookSheetCover(viaHref.cover, B)).toBeNull()

    document.body.innerHTML = ''
    const conflicting = makeCover({ key: A, href: `/book/${B}` })
    expect(validateBookSheetCover(conflicting.cover, A)).toBeNull()

    document.body.innerHTML = ''
    const bare = document.createElement('div')
    bare.setAttribute('data-cover', '')
    stubRect(bare, rect(20, 120, 60, 90))
    document.body.append(bare)
    expect(validateBookSheetCover(bare, A)).toBeNull()
  })

  it('counts an inset clip-path shape toward the visible area threshold', () => {
    const clip = document.createElement('div')
    clip.style.clipPath = 'inset(0px 22px 38px 0px)'
    stubRect(clip, rect(0, 0, 65, 95))
    document.body.append(clip)
    const clipped = makeCover({ key: A, box: [0, 0, 65, 95], parent: clip }).cover
    // 43 x 57 of 65 x 95 is ~40% visible, below the 50% threshold.
    expect(validateBookSheetCover(clipped, A)).toBeNull()

    document.body.innerHTML = ''
    const lightClip = document.createElement('div')
    lightClip.style.clipPath = 'inset(0px 10px 10px 0px)'
    stubRect(lightClip, rect(0, 0, 65, 95))
    document.body.append(lightClip)
    const visible = makeCover({ key: A, box: [0, 0, 65, 95], parent: lightClip }).cover
    expect(validateBookSheetCover(visible, A)).not.toBeNull()
  })

  it('hit-tests through body-level modal inert (the open sheet makes the page inert) and restores it', () => {
    const page = document.createElement('div')
    page.setAttribute('inert', '')
    document.body.append(page)
    const { cover } = makeCover({ key: A, parent: page })
    const overlay = document.createElement('div')
    page.append(overlay)
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => {
        // Real browsers omit inert subtrees from hit testing until the attribute is lifted.
        if (page.hasAttribute('inert')) return [document.body]
        return [overlay, cover]
      },
    })
    expect(validateBookSheetCover(cover, A)).toBeNull()
    expect(page.hasAttribute('inert')).toBe(true)
  })

  it('allows a parent sheet as the origin but rejects other dialogs', () => {
    const sheet = document.createElement('section')
    sheet.className = 'sheet'
    sheet.setAttribute('role', 'dialog')
    document.body.append(sheet)
    const { cover } = makeCover({ key: A, parent: sheet })
    expect(validateBookSheetCover(cover, A)).not.toBeNull()

    document.body.innerHTML = ''
    const other = document.createElement('div')
    other.setAttribute('role', 'dialog')
    document.body.append(other)
    const { cover: otherCover } = makeCover({ key: A, parent: other })
    expect(validateBookSheetCover(otherCover, A)).toBeNull()
  })

  it('allows Search result covers only while Search is the underlying origin and still open', () => {
    const overlay = document.createElement('section')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('data-testid', 'search.overlay')
    document.body.append(overlay)
    const { cover } = makeCover({ key: A, parent: overlay })
    expect(validateBookSheetCover(cover, A, { searchOrigin: true })).not.toBeNull()
    expect(validateBookSheetCover(cover, A, { searchOrigin: false })).toBeNull()

    overlay.style.display = 'none'
    expect(validateBookSheetCover(cover, A, { searchOrigin: true })).toBeNull()
  })
})

describe('close-target resolution', () => {
  it('prefers the exact captured cover instance over another same-key copy', () => {
    const first = makeCover({ key: A, flightId: 'first', box: [20, 120, 60, 90] })
    const second = makeCover({ key: A, flightId: 'second', box: [200, 400, 60, 90] })
    const target = findBookSheetCloseTarget(
      request({ key: A, cover: capture(second.cover, A, 'second', [200, 400, 60, 90]) }),
      { document, originContext: () => ORIGIN },
    )
    expect(target?.cover).toBe(second.cover)
    expect(target?.trigger).toBe(second.root)
    expect(first.cover).not.toBe(target?.cover)
  })

  it('uses the nearest valid same-key copy only when the exact node is gone and the context is unchanged', () => {
    const far = makeCover({ key: A, flightId: 'far', box: [20, 60, 60, 90] })
    const near = makeCover({ key: A, flightId: 'near', box: [200, 520, 60, 90] })
    const gone = document.createElement('div')
    gone.setAttribute('data-cover', '')
    stubRect(gone, rect(210, 530, 60, 90))
    const req = request({ key: A, cover: capture(gone, A, 'gone', [210, 530, 60, 90]) })
    // Reference is the captured rect, so the second copy (nearest to where the tapped one was) wins, not DOM order.
    const target = findBookSheetCloseTarget(req, { document, originContext: () => ORIGIN })
    expect(target?.cover).toBe(near.cover)
    expect(target?.cover).not.toBe(far.cover)

    // Changed origin context: leaf.
    expect(findBookSheetCloseTarget(req, { document, originContext: () => bookSheetOriginContext('/library', true) })).toBeNull()
  })

  it('prefers a live flight id and is deterministic for duplicates', () => {
    const first = makeCover({ key: A, flightId: 'first', box: [20, 100, 60, 90] })
    const second = makeCover({ key: A, flightId: 'second', box: [20, 300, 60, 90] })
    const target = findBookSheetCoverOnPage(A, {
      document,
      preferredFlightIds: ['second'],
      reference: { left: 0, top: 0, width: 100, height: 100 },
    })
    expect(target?.cover).toBe(second.cover)
    expect(target?.cover).not.toBe(first.cover)
  })

  it('returns null for navigation/tab/context reasons, reduced motion and mismatched context', () => {
    const { cover } = makeCover({ key: A, flightId: 'f1' })
    const base = request({ key: A, cover: capture(cover, A, 'f1') })
    for (const reason of ['navigation', 'tab', 'context']) {
      expect(findBookSheetCloseTarget({ ...base, closeReason: reason }, { document, originContext: () => ORIGIN })).toBeNull()
    }
    expect(findBookSheetCloseTarget(base, { document, originContext: () => ORIGIN, reducedMotion: () => true })).toBeNull()
    expect(findBookSheetCloseTarget({ ...base, originContext: SEARCH_ORIGIN }, { document, originContext: () => ORIGIN })).toBeNull()
  })

  it('leaves when the exact captured node is still connected but hidden, even with another copy', () => {
    const tapped = makeCover({ key: A, flightId: 'tapped' })
    makeCover({ key: A, flightId: 'other', box: [250, 500, 60, 90] })
    tapped.cover.style.visibility = 'hidden'
    const target = findBookSheetCloseTarget(
      request({ key: A, cover: capture(tapped.cover, A, 'tapped') }),
      { document, originContext: () => ORIGIN },
    )
    expect(target).toBeNull()
  })

  it('supports programmatic opens with a valid same-key cover only when origin context is present', () => {
    makeCover({ key: A, flightId: 'cover' })
    expect(findBookSheetCloseTarget(request({ key: A }), { document, originContext: () => ORIGIN })?.cover).not.toBeNull()
    expect(findBookSheetCloseTarget(request({ key: A, originContext: undefined }), { document, originContext: () => ORIGIN })).toBeNull()
  })

  it('targets paged Book B, never the originally tapped Book A, and leaves when B is absent or offscreen', () => {
    const a = makeCover({ key: A, box: [20, 100, 60, 90] })
    const b = makeCover({ key: B, box: [200, 300, 60, 90] })
    // Paged request: A cover cleared, B captured for return.
    const paged = findBookSheetCloseTarget(
      request({ key: B, returnCover: capture(b.cover, B, undefined, [200, 300, 60, 90]), trigger: a.root }),
      { document, originContext: () => ORIGIN },
    )
    expect(paged?.cover).toBe(b.cover)

    document.body.innerHTML = ''
    makeCover({ key: A })
    expect(findBookSheetCloseTarget(request({ key: B }), { document, originContext: () => ORIGIN })).toBeNull()

    document.body.innerHTML = ''
    makeCover({ key: B, box: [20, 900, 60, 90] })
    expect(findBookSheetCloseTarget(request({ key: B }), { document, originContext: () => ORIGIN })).toBeNull()
  })

  it('rejects an edition-replaced old cover and targets only the new key', () => {
    const old = makeCover({ key: A, flightId: 'old' })
    const newer = makeCover({ key: B, flightId: 'new', box: [200, 300, 60, 90] })
    // Stale captured A cover must never satisfy a B request.
    expect(
      findBookSheetCloseTarget(request({ key: B, cover: capture(old.cover, A, 'old') }), { document, originContext: () => ORIGIN }),
    ).toBeNull()
    // Replace clears the cover; find the new key's valid cover.
    expect(findBookSheetCloseTarget(request({ key: B }), { document, originContext: () => ORIGIN })?.cover).toBe(newer.cover)
  })

  it('invalidates a Search origin when the query or shown results change even if the cover node stays', () => {
    const overlay = document.createElement('section')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('data-testid', 'search.overlay')
    document.body.append(overlay)
    const result = makeCover({ key: A, flightId: 'result', parent: overlay })
    const before = bookSheetOriginContext('/library', true, {
      query: 'Piranesi',
      answered: 'Piranesi',
      phase: 'done',
      own: [],
      others: [{ key: A }],
    })
    const reordered = bookSheetOriginContext('/library', true, {
      query: 'Piranesi',
      answered: 'Piranesi',
      phase: 'done',
      own: [],
      others: [{ key: B }, { key: A }],
    })
    expect(before).not.toBe(reordered)
    const req = request({ key: A, originContext: before, cover: capture(result.cover, A, 'result') })
    expect(findBookSheetCloseTarget(req, { document, originContext: () => before })?.cover).toBe(result.cover)
    expect(findBookSheetCloseTarget(req, { document, originContext: () => reordered })).toBeNull()
  })

  it('allows a Search result cover only for a Search origin, and leaves once Search changes or closes', () => {
    const overlay = document.createElement('section')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('data-testid', 'search.overlay')
    document.body.append(overlay)
    const result = makeCover({ key: A, flightId: 'result', parent: overlay })
    const searchReq = request({
      key: A,
      originContext: SEARCH_ORIGIN,
      cover: capture(result.cover, A, 'result'),
    })
    expect(findBookSheetCloseTarget(searchReq, { document, originContext: () => SEARCH_ORIGIN })?.cover).toBe(result.cover)
    // Search closed/changed: context differs.
    expect(findBookSheetCloseTarget(searchReq, { document, originContext: () => ORIGIN })).toBeNull()
    // A page-origin open may not morph to a Search cover.
    const pageReq = request({ key: A, originContext: ORIGIN, cover: capture(result.cover, A, 'result') })
    expect(findBookSheetCloseTarget(pageReq, { document, originContext: () => ORIGIN })).toBeNull()
    // Search overlay hidden after closing: leaf.
    overlay.style.display = 'none'
    expect(findBookSheetCloseTarget({ ...searchReq, cover: undefined }, { document, originContext: () => SEARCH_ORIGIN })).toBeNull()
  })
})

describe('cover copy scrubbing for close-target identity', () => {
  it('strips data-book-cover-key and data-book-flight-id from dead copies', () => {
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-book-cover-key', A)
    wrapper.setAttribute('data-book-flight-id', 'f1')
    const cover = document.createElement('div')
    cover.setAttribute('data-cover', '')
    cover.setAttribute('data-book-cover-key', A)
    cover.setAttribute('data-book-flight-id', 'f2')
    wrapper.append(cover)
    const copy = coverCopy(cover)
    expect(copy.hasAttribute('data-book-cover-key')).toBe(false)
    expect(copy.hasAttribute('data-book-flight-id')).toBe(false)
  })
})
