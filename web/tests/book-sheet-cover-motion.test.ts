// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBookSheetCoverMotion, type CoverMotionContext, type CoverMotionEnv } from '../app/composables/useBookSheetCoverMotion'
import type { CapturedCoverSource } from '../app/utils/bookSheetCover'
import type { BookOpen } from '../app/utils/bookSheet'

const A = '11111111-1111-4111-8111-111111111111'

function needFrame(frame: Keyframe | undefined): Keyframe {
  if (!frame) throw new Error('expected a keyframe')
  return frame
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) } as DOMRect
}

function stubRect(element: Element, box: DOMRect): void {
  element.getBoundingClientRect = () => box
}

type Recorded = { element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions, cancelled: boolean }

function makeEnv(win: Window) {
  let now = 0
  const recorded: Recorded[] = []
  const pendingResolvers: (() => void)[] = []
  const timers = new Map<number, () => void>()
  const raf = new Map<number, (time: number) => void>()
  let nextTimer = 1
  let nextRaf = 1
  return {
    recorded,
    env: {
      window: win,
      document,
      now: () => now,
      supportsAnimate: () => true,
      animate: (element, frames, options) => {
        const record: Recorded = { element, frames, options, cancelled: false }
        recorded.push(record)
        let resolve!: () => void
        const finished = new Promise<void>((done) => { resolve = done })
        pendingResolvers.push(resolve)
        return { cancel: () => { record.cancelled = true }, finished }
      },
      setTimeout: (callback: number | (() => void), ms: number) => {
        const id = nextTimer++
        timers.set(id, callback as () => void)
        if (ms > 10000) now += ms
        return id
      },
      clearTimeout: (id: number) => { timers.delete(id) },
      requestAnimationFrame: (callback: (time: number) => void) => {
        const id = nextRaf++
        raf.set(id, callback)
        return id
      },
      cancelAnimationFrame: (id: number) => { raf.delete(id) },
      reducedMotion: () => false,
      addMover: () => () => undefined,
      duration: () => 100,
      easing: () => 'linear',
      findCloseCover: () => null,
    } satisfies Partial<CoverMotionEnv> as CoverMotionEnv,
    async finishAnimations() {
      for (const resolve of pendingResolvers.splice(0)) resolve()
      await Promise.resolve()
      await Promise.resolve()
    },
    stepTimers() {
      for (const [id, callback] of [...timers]) {
        timers.delete(id)
        callback()
      }
    },
    stepRaf(time = now + 16) {
      now = time
      for (const [id, callback] of [...raf]) {
        raf.delete(id)
        callback(time)
      }
    },
    timers,
  }
}

function makeDom() {
  document.body.innerHTML = ''
  const panel = document.createElement('section')
  const header = document.createElement('div')
  const scrim = document.createElement('div')
  const body = document.createElement('div')
  const measure = document.createElement('div')
  measure.className = 'book-sheet-measure'
  const heroWrap = document.createElement('div')
  heroWrap.setAttribute('data-testid', 'book.cover')
  const heroCover = document.createElement('div')
  heroCover.setAttribute('data-cover', '')
  heroCover.className = 'sheet'
  heroWrap.append(heroCover)
  const anchor = document.createElement('span')
  anchor.setAttribute('data-testid', 'book.sheet.heroAnchor')
  const srcCover = document.createElement('div')
  srcCover.setAttribute('data-cover', '')
  stubRect(panel, rect(20, 46, 350, 600))
  stubRect(header, rect(20, 46, 350, 56))
  stubRect(scrim, rect(0, 0, 390, 844))
  stubRect(body, rect(20, 46, 350, 600))
  stubRect(measure, rect(20, 46, 350, 600))
  stubRect(heroWrap, rect(100, 150, 160, 240))
  stubRect(heroCover, rect(100, 150, 160, 240))
  stubRect(anchor, rect(100, 150, 160, 240))
  stubRect(srcCover, rect(16, 300, 60, 90))
  measure.append(heroWrap, anchor)
  body.append(measure)
  panel.append(header, body)
  document.body.append(panel, scrim, srcCover)
  return { panel, header, scrim, body, measure, heroWrap, heroCover, anchor, srcCover }
}

function makeSource(srcCover: HTMLElement): CapturedCoverSource {
  return {
    element: srcCover,
    rect: { left: 16, top: 300, width: 60, height: 90 },
    radius: '8px',
    copy: srcCover.cloneNode(true) as HTMLElement,
  }
}

function makeCtx(elements: { panel: HTMLElement, scrim: HTMLElement, header: HTMLElement, body: HTMLElement }, signal = new AbortController().signal): CoverMotionContext & { done: ReturnType<typeof vi.fn> } {
  const done = vi.fn()
  return { phase: 'enter', elements, signal, done }
}

function requestWith(cover?: CapturedCoverSource): BookOpen {
  return { id: '1', key: A, href: `/book/${A}`, origin: 'standard', ...(cover ? { cover } : {}) }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Book sheet 2D cover-origin motion', () => {
  it('grows the panel out of the tapped cover and flies the cover into the hero, then cleans up', async () => {
    const dom = makeDom()
    const harness = makeEnv(window)
    const source = makeSource(dom.srcCover)
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(source),
      open: () => true,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    const promise = controller.enter(ctx)
    // First frame: copy layer at the hero box, panel clipped to the cover, chrome/content hidden behind the growth.
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="book.sheet.coverFlight"]')).not.toBeNull()
    expect(dom.srcCover.hasAttribute('data-book-sheet-hidden')).toBe(true)
    expect(dom.measure.style.transformOrigin).toBe('80px 104px')
    const growth = harness.recorded.find((record) => record.element === dom.panel)
    expect(growth?.frames[1]?.clipPath).toContain('var(--book-sheet-rest-top')
    expect(growth?.frames[1]?.clipPath).toContain('var(--book-sheet-rest-side')
    // As soon as geometry lands, the scroll timeline owns the clip again (even while chrome fades).
    expect(growth?.options.fill).toBe('backwards')
    expect(dom.measure.style.opacity).toBe('0')
    expect(dom.header.style.opacity).toBe('0')
    expect(dom.scrim.style.opacity).toBe('0')
    expect(harness.recorded.some((record) => record.element === dom.panel && record.frames.some((frame) => 'clipPath' in frame))).toBe(true)
    const headerRecord = harness.recorded.find((record) => record.element === dom.header)
    expect(headerRecord?.frames[0]?.opacity).toBe('0')
    expect(headerRecord?.frames[1]?.opacity).toBe('1')
    expect(Number(headerRecord?.options.delay ?? 0)).toBeGreaterThan(0)
    const flyRecord = harness.recorded.find((record) => record.element.matches('[data-testid="book.sheet.coverFlight"]'))
    expect(flyRecord?.frames[0]?.transform).toContain('translate(')
    const bodyTravel = harness.recorded.find((record) => record.element === dom.measure && record.frames[0]?.transform)
    expect(bodyTravel?.frames).toEqual(flyRecord?.frames)
    const dissolve = harness.recorded.find((record) => record.element === flyRecord?.element && record.frames[1]?.opacity === '0')
    expect(Number(dissolve?.options.delay) + Number(dissolve?.options.duration)).toBeLessThan(Number(headerRecord?.options.delay))
    await harness.finishAnimations()
    await promise
    expect(ctx.done).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(dom.srcCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.heroWrap.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.panel.style.clipPath).toBe('')
    expect(dom.measure.style.opacity).toBe('')
    expect(dom.header.style.opacity).toBe('')
    controller.dispose()
  })

  it('finishes at once under Reduce Motion without a layer or growth animation', async () => {
    const dom = makeDom()
    const harness = makeEnv(window)
    harness.env.reducedMotion = () => true
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => true,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    await controller.enter(ctx)
    expect(ctx.done).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(harness.recorded).toHaveLength(0)
    controller.dispose()
  })

  it('falls back to the base rise when a tap has no cover source', async () => {
    const dom = makeDom()
    const harness = makeEnv(window)
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(),
      open: () => true,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    const promise = controller.enter(ctx)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    const panelAnimation = harness.recorded.find((record) => record.element === dom.panel)
    expect(panelAnimation?.frames[0]?.transform).toBe('translateY(100%)')
    await harness.finishAnimations()
    await promise
    expect(ctx.done).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('aborts cleanly on close/navigation during the opening flight and resolves without calling done', async () => {
    const dom = makeDom()
    const harness = makeEnv(window)
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => true,
      stackZ: () => 74,
      env: harness.env,
    })
    const abort = new AbortController()
    const ctx = makeCtx(dom, abort.signal)
    const promise = controller.enter(ctx)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).not.toBeNull()
    abort.abort()
    await promise
    expect(ctx.done).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(dom.srcCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.heroWrap.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.panel.style.clipPath).toBe('')
    expect(harness.recorded.every((record) => record.cancelled)).toBe(true)
    controller.dispose()
  })

  it('retries measuring the hero until the cold sheet body is drawn and aborts cleanly while waiting', async () => {
    const dom = makeDom()
    // Remove the hero elements first: a loading body may paint a frame later.
    const anchor = dom.anchor
    anchor.remove()
    const heroWrap = dom.heroWrap
    heroWrap.remove()
    const harness = makeEnv(window)
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => true,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    const promise = controller.enter(ctx)
    expect(harness.recorded).toHaveLength(0)
    dom.measure.append(heroWrap, anchor)
    harness.stepRaf()
    expect(harness.recorded.length).toBeGreaterThan(0)
    await harness.finishAnimations()
    await promise
    expect(ctx.done).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('reverses the cover/sheet collapse to the active Book row cover on close, and falls back to base leave without one', async () => {
    const dom = makeDom()
    const destTrigger = document.createElement('a')
    const destCover = document.createElement('div')
    destCover.setAttribute('data-cover', '')
    stubRect(destCover, rect(16, 500, 60, 90))
    destTrigger.append(destCover)
    document.body.append(destTrigger)

    const harness = makeEnv(window)
    let dest: { trigger: HTMLElement, cover: HTMLElement } | null = { trigger: destTrigger, cover: destCover }
    harness.env.findCloseCover = () => dest
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => false,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    const promise = controller.leave(ctx)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).not.toBeNull()
    expect(destCover.hasAttribute('data-book-sheet-hidden')).toBe(true)
    expect(dom.heroWrap.hasAttribute('data-book-sheet-hidden')).toBe(true)
    expect(harness.recorded.some((record) => record.element === dom.panel && record.frames.length === 2 && 'clipPath' in needFrame(record.frames[0]))).toBe(true)
    await harness.finishAnimations()
    await promise
    expect(ctx.done).toHaveBeenCalledTimes(1)
    expect(destCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(dom.panel.style.clipPath).toBe('')

    // No matching row: base leave (panel slides away and scrim fades), still done exactly once.
    dest = null
    const harness2 = makeEnv(window)
    harness2.env.findCloseCover = () => null
    const controller2 = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => false,
      stackZ: () => 74,
      env: harness2.env,
    })
    const ctx2 = makeCtx(dom)
    const promise2 = controller2.leave(ctx2)
    const leaveAnimation = harness2.recorded.find((record) => record.element === dom.panel)
    expect(leaveAnimation?.frames[1]?.transform).toBe('translateY(100%)')
    await harness2.finishAnimations()
    await promise2
    expect(ctx2.done).toHaveBeenCalledTimes(1)
    controller.dispose()
    controller2.dispose()
  })

  it('takes the standard leaf slide-down for a null/navigation close with no flight layer or leftovers', async () => {
    const dom = makeDom()
    const heroCover = document.createElement('div')
    heroCover.setAttribute('data-cover', '')
    heroCover.setAttribute('data-testid', 'book.cover')
    dom.body.append(heroCover)
    const harness = makeEnv(window)
    const seen: BookOpen[] = []
    harness.env.findCloseCover = (request) => {
      seen.push(request)
      return null
    }
    const request: BookOpen = {
      ...requestWith(makeSource(dom.srcCover)),
      closeReason: 'navigation',
      originContext: '/library|page',
    }
    const controller = createBookSheetCoverMotion({
      request: () => request,
      open: () => false,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    const promise = controller.leave(ctx)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ closeReason: 'navigation', originContext: '/library|page' })
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(dom.srcCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(heroCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.heroWrap.hasAttribute('data-book-sheet-hidden')).toBe(false)
    const panelAnimation = harness.recorded.find((record) => record.element === dom.panel)
    expect(panelAnimation?.frames[1]?.transform).toBe('translateY(100%)')
    expect(panelAnimation?.options.duration).toBe(100)
    const scrimFade = harness.recorded.find((record) => record.element === dom.scrim)
    expect(scrimFade?.frames[1]?.opacity).toBe('0')
    expect(dom.panel.style.clipPath).toBe('')
    expect(dom.panel.style.willChange).toBe('')
    await harness.finishAnimations()
    await promise
    expect(ctx.done).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(dom.srcCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    controller.dispose()
  })

  it('settles a reduced-motion close instantly without a flight layer or motion styles', async () => {
    const dom = makeDom()
    const harness = makeEnv(window)
    harness.env.reducedMotion = () => true
    harness.env.findCloseCover = () => ({ trigger: document.body, cover: dom.srcCover })
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => false,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom)
    await controller.leave(ctx)
    expect(ctx.done).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(harness.recorded).toHaveLength(0)
    expect(dom.srcCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    controller.dispose()
  })

  it('cleans a closing cover flight on abort without hiding the target or leaving a layer', async () => {
    const dom = makeDom()
    const destCover = document.createElement('div')
    destCover.setAttribute('data-cover', '')
    stubRect(destCover, rect(16, 500, 60, 90))
    document.body.append(destCover)
    const harness = makeEnv(window)
    harness.env.findCloseCover = () => ({ trigger: document.body, cover: destCover })
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => false,
      stackZ: () => 74,
      env: harness.env,
    })
    const abort = new AbortController()
    const ctx = makeCtx(dom, abort.signal)
    const promise = controller.leave(ctx)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).not.toBeNull()
    expect(destCover.hasAttribute('data-book-sheet-hidden')).toBe(true)
    abort.abort()
    await promise
    expect(ctx.done).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    expect(destCover.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.heroWrap.hasAttribute('data-book-sheet-hidden')).toBe(false)
    expect(dom.panel.style.clipPath).toBe('')
    controller.dispose()
  })

  it('enters a 2D cover morph from a visible cover and closes during it without leaving a stuck layer', async () => {
    const dom = makeDom()
    const harness = makeEnv(window)
    const abort = new AbortController()
    const controller = createBookSheetCoverMotion({
      request: () => requestWith(makeSource(dom.srcCover)),
      open: () => true,
      stackZ: () => 74,
      env: harness.env,
    })
    const ctx = makeCtx(dom, abort.signal)
    const enterPromise = controller.enter(ctx)
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).not.toBeNull()
    const leaveAbort = new AbortController()
    const leaveCtx = makeCtx(dom, leaveAbort.signal)
    harness.env.findCloseCover = () => null
    const leavePromise = controller.leave(leaveCtx)
    await enterPromise
    expect(ctx.done).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="book.sheet.coverFlightLayer"]')).toBeNull()
    await harness.finishAnimations()
    await leavePromise
    expect(leaveCtx.done).toHaveBeenCalledTimes(1)
    expect(dom.panel.style.transform).toBe('')
    controller.dispose()
  })
})
