// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import {
  createShelfBookFlight,
  usesShelfFlightMotion,
  type ShelfBookFlightController,
  type ShelfFlightAnimation,
  type ShelfFlightEnv,
  type ShelfFlightUiState,
  type ShelfVolumeData,
  type SheetMotionContext,
  type SheetMotionElements,
} from '../app/composables/useShelfBookFlight'
import {
  SHELF_FADE_MS,
  SHELF_FADE_TRAVEL_PX,
  SHELF_OPEN_MS,
  SHELF_RETURN_MS,
  SHELF_RETURN_SCROLL_MS,
  shelfFaceTurn,
  shelfFlightFrame,
  type ShelfRowSelectionMeasure,
} from '../app/utils/shelfBookFlight'
import {
  createShelfRowBridge,
  createShelfRowHandle,
  type ShelfRowBookHandle,
  type ShelfRowInvalidation,
  type ShelfRowSelection,
} from '../app/utils/shelfRowBridge'
import { forgetPreviews, previewOf } from '../app/utils/bookPreview'
import { friendMemberShelfBookSheet } from '../app/data/memberShelf'
import { LAYER_FLIGHT_OFFSET, LAYER_PANEL_BASE, LAYER_SCRIM_BASE, LAYER_STEP, layerFlightZ, layerSurfaceZ } from '../app/utils/readerLayer'
import type { BookOpen } from '../app/utils/bookSheet'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

/**
 * M2 measured flight: deterministic motion-on tests for the Book sheet's shelf flight controller (open 600 ms handoff, reverse 170 ms scrolled body then 480 ms return, Back mid-open from the current rendered pose, cancel/invalidation/image error/edition/viewport/reduced-motion downgrades, repeat opens, cleanup in finally, 2D fallback and handle release order), plus source contracts for DetailSheet, DetailBody and the composable. No pixel or screenshot claim.
 */

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const BOOK = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const VIEW = { width: 390, height: 844 }
const TARGET = { left: 113, top: 240, width: 164, height: 246 }
const ROW_QUAD: [[number, number], [number, number], [number, number], [number, number]] = [
  [80, 825],
  [230, 800],
  [224, 600],
  [78, 615],
]
const ROW_RECT = { left: 78, top: 600, width: 152, height: 225 }

function measureOf(overrides: Partial<ShelfRowSelectionMeasure> = {}): ShelfRowSelectionMeasure {
  const corners = {
    front: ROW_QUAD,
    back: ROW_QUAD,
    spine: ROW_QUAD,
    fore: ROW_QUAD,
    head: ROW_QUAD,
    tail: ROW_QUAD,
  }
  return {
    bookId: BOOK,
    face: 'front',
    rect: ROW_RECT,
    clip: { left: 0, top: 0, width: VIEW.width, height: VIEW.height },
    corners,
    pose: {
      position: [0.858, 0.092, -0.063],
      quaternion: [0, 0, 0, 1],
      thickness: 0.01516,
      height: 0.18432,
      depth: 0.1235,
    },
    camera: {
      fov: 30,
      aspect: VIEW.width / VIEW.height,
      position: [0.858, 0.15, 1.2],
      quaternion: [0, 0, 0, 1],
      viewOffset: null,
    },
    canvas: {
      rect: { left: 0, top: 0, width: VIEW.width, height: VIEW.height },
      cssWidth: VIEW.width,
      cssHeight: VIEW.height,
      pixelRatio: 2,
    },
    time: 1234,
    ...overrides,
  }
}

const VOLUME_DATA: ShelfVolumeData = {
  title: 'A Book',
  author: 'A. Writer',
  authors: ['A. Writer'],
  description: 'A description of the Book.',
  isbn13: '9781234567897',
  isbnLabel: 'ISBN 9781234567897',
  coverSrc: '/cover/book/front.jpg',
  coverSrcset: null,
  cloth: 'var(--color-cloth2)',
}

const webRead = (path: string) => readFileSync(join(web, path), 'utf8')

type MockWindow = {
  innerWidth: number
  innerHeight: number
  reduced: boolean
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
  matchMedia: ReturnType<typeof vi.fn>
  emit: (type: string) => void
  setReduced: (value: boolean) => void
  count: (type: string) => number
  mediaCount: () => number
}

function makeWindow(): MockWindow {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const media = new Set<(event: { matches: boolean }) => void>()
  const win: MockWindow = {
    innerWidth: VIEW.width,
    innerHeight: VIEW.height,
    reduced: false,
    addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
      listeners.get(type)?.delete(fn)
    }),
    matchMedia: vi.fn(() => ({
      get matches() {
        return win.reduced
      },
      addEventListener: (_type: string, fn: (event: { matches: boolean }) => void) => {
        media.add(fn)
      },
      removeEventListener: (_type: string, fn: (event: { matches: boolean }) => void) => {
        media.delete(fn)
      },
    })),
    emit(type: string) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ type })
    },
    setReduced(value: boolean) {
      win.reduced = value
      if (value) for (const fn of [...media]) fn({ matches: true })
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0
    },
    mediaCount() {
      return media.size
    },
  }
  return win
}

function rectDom(rect: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    x: rect.left,
    y: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => ({}),
  } as DOMRect
}

type Clock = {
  now: number
  step: (ms: number) => void
  pending: () => number
  cancels: number
}

function makeEnv(win: MockWindow, body: HTMLElement) {
  let now = 0
  let nextId = 1
  const queue = new Map<number, (time: number) => void>()
  let cancels = 0
  const clock: Clock = {
    get now() {
      return now
    },
    set now(value) {
      now = value
    },
    step(ms) {
      now += ms
      const current = [...queue.entries()]
      queue.clear()
      for (const [, callback] of current) callback(now)
    },
    pending: () => queue.size,
    get cancels() {
      return cancels
    },
  }
  const timerQueue = new Map<number, { callback: () => void; ms: number }>()
  let nextTimer = 1
  const timerDurations: number[] = []
  const animations: { element: HTMLElement; frames: Keyframe[]; options: KeyframeAnimationOptions; cancelled: boolean }[] = []
  const movers = new Set<() => boolean>()
  let moversDisposed = 0
  const env: Partial<ShelfFlightEnv> = {
    window: win as unknown as Window,
    document,
    now: () => now,
    raf: (callback) => {
      const id = nextId++
      queue.set(id, callback)
      return id
    },
    cancelRaf: (id) => {
      if (queue.delete(id)) cancels++
    },
    animate: (element, frames, options): ShelfFlightAnimation => {
      const record = { element, frames, options, cancelled: false }
      animations.push(record)
      return {
        cancel: () => {
          record.cancelled = true
        },
        finished: Promise.resolve(),
      }
    },
    setTimeout: (callback, ms) => {
      const id = nextTimer++
      timerDurations.push(ms)
      timerQueue.set(id, { callback, ms })
      return id
    },
    clearTimeout: (id) => {
      timerQueue.delete(id)
    },
    nextTick: async () => undefined,
    afterLayout: async () => undefined,
    addMover: (moving) => {
      movers.add(moving)
      return () => {
        if (movers.delete(moving)) moversDisposed++
      }
    },
    easing: () => 'linear',
    reducedMotion: () => win.reduced,
    viewport: () => ({ width: win.innerWidth, height: win.innerHeight }),
  }
  return {
    env,
    clock,
    animations,
    timerDurations,
    timers: timerQueue,
    movers,
    get moversDisposed() {
      return moversDisposed
    },
    flushTimers() {
      const current = [...timerQueue.entries()]
      timerQueue.clear()
      for (const [, timer] of current) timer.callback()
    },
    body,
  }
}

async function flushMicro(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

type HarnessOptions = {
  reduced?: boolean
  handle?: boolean
  measure?: ShelfRowSelectionMeasure | null
  origin?: BookOpen['origin']
  coverSrc?: string | null
  noAnchor?: boolean
  bookId?: string | null
  /** `hold` for every call, or a predicate by 1-based call number (the open hold is 1; the reverse reacquire is 2+). */
  hold?: boolean | ((call: number) => boolean)
  /** Model the catalogue read still pending at enter: bookId/volumeData come from the seeded preview only. */
  cold?: boolean
  flightZ?: () => number
  env?: Partial<ShelfFlightEnv>
}

function makeHarness(options: HarnessOptions = {}) {
  const win = makeWindow()
  if (options.reduced) win.reduced = true
  document.body.innerHTML = ''
  const body = document.createElement('div')
  body.setAttribute('data-sheet-body', '')
  let scrollTop = 0
  Object.defineProperty(body, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = Math.max(0, Number.isFinite(value) ? value : 0)
    },
  })
  const panel = document.createElement('div')
  const scrim = document.createElement('div')
  const anchor = document.createElement('div')
  anchor.setAttribute('data-testid', 'book.sheet.heroAnchor')
  anchor.getBoundingClientRect = () => rectDom({ ...TARGET, top: TARGET.top + scrollTop })
  const heroCover = document.createElement('div')
  heroCover.setAttribute('data-testid', 'book.cover')
  const liveVolume = document.createElement('div')
  liveVolume.setAttribute('data-testid', 'book.volume')
  liveVolume.setAttribute('data-face', 'front')
  liveVolume.style.setProperty('--volume-turn', '0deg')
  liveVolume.style.setProperty('--volume-tilt', '0deg')
  heroCover.append(liveVolume)
  if (options.noAnchor) body.append(heroCover)
  else body.append(anchor, heroCover)
  document.body.append(body, panel, scrim)

  const envBundle = makeEnv(win, body)
  Object.assign(envBundle.env, options.env ?? {})

  const measureRef: { value: ShelfRowSelectionMeasure | null } = {
    value: options.measure === undefined ? measureOf() : options.measure,
  }
  const calls: string[] = []
  const events: string[] = []
  const listeners = new Set<(reason: ShelfRowInvalidation) => void>()
  const selection: ShelfRowSelection = {
    id: BOOK,
    book: { id: BOOK, title: 'A Book', author: 'A. Writer', additionalAuthors: [], coverUrl: '/cover/cold.jpg' },
    trigger: 'pointer',
    origin: 'canvas',
    measure: () => {
      calls.push('measure')
      return measureRef.value
    },
    hold: () => {
      calls.push('hold')
      const call = calls.filter((name) => name === 'hold').length
      return typeof options.hold === 'function' ? options.hold(call) : (options.hold ?? true)
    },
    release: () => {
      calls.push('release')
      events.push('release')
    },
    onInvalidate: (listener) => {
      calls.push('subscribe')
      listeners.add(listener)
      return () => {
        calls.push('unsubscribe')
        listeners.delete(listener)
      }
    },
  }
  const handle: ShelfRowBookHandle = createShelfRowHandle(selection, {
    origin: 'profile-row',
    provenance: 'own',
    targets: { [BOOK]: `/book/${BOOK}` },
  })

  const state = {
    request: {
      id: 'req-1',
      key: BOOK,
      href: `/book/${BOOK}`,
      origin: options.origin ?? 'profile-row',
      trigger: null,
      shelf: options.handle === false ? undefined : handle,
    } as BookOpen,
    open: true,
    bookLoaded: false,
    bookId: options.bookId === undefined ? BOOK : options.bookId,
    volumeData: { ...VOLUME_DATA, coverSrc: options.coverSrc === undefined ? VOLUME_DATA.coverSrc : options.coverSrc } as ShelfVolumeData,
  }
  const states: ShelfFlightUiState[] = []
  const controller: ShelfBookFlightController = createShelfBookFlight({
    request: () => state.request,
    open: () => state.open,
    // Cold model of DetailBody: until the Book read answers, a seeded preview holds the hero identity/copy.
    bookId: () => (options.cold && !state.bookLoaded ? (previewOf(state.request.key) ? state.request.key : null) : state.bookId),
    volumeData: () => {
      if (!options.cold || state.bookLoaded) return state.volumeData
      const preview = previewOf(state.request.key)
      if (!preview) return null
      return {
        title: preview.title,
        author: preview.authors[0] ?? null,
        authors: preview.authors,
        coverSrc: preview.coverUrl,
        cloth: 'var(--color-cloth2)',
      } as ShelfVolumeData
    },
    heroAnchor: () => (options.noAnchor ? null : anchor),
    heroCover: () => heroCover,
    liveVolume: () => liveVolume,
    flightZ: options.flightZ,
    onChange: (next) => states.push(next),
    env: envBundle.env,
  })

  const elements: SheetMotionElements = { panel, scrim, header: document.createElement('div'), body }
  const makeCtx = (phase: 'enter' | 'leave') => {
    const abort = new AbortController()
    let doneCalls = 0
    const ctx: SheetMotionContext = {
      phase,
      elements,
      signal: abort.signal,
      done: () => {
        doneCalls++
        events.push(phase === 'enter' ? 'enter-done' : 'leave-done')
      },
      complete: new Promise<void>(() => undefined),
    }
    return {
      ctx,
      abort: () => abort.abort(),
      get doneCalls() {
        return doneCalls
      },
    }
  }

  return {
    ...envBundle,
    get moversDisposed() {
      return envBundle.moversDisposed
    },
    win,
    body,
    panel,
    scrim,
    anchor,
    heroCover,
    liveVolume,
    handle,
    selection,
    listeners,
    calls,
    measureRef,
    state,
    states,
    events,
    controller,
    elements,
    makeCtx,
    fireInvalidation(reason: ShelfRowInvalidation) {
      for (const listener of [...listeners]) listener(reason)
    },
    cloneLayers: () => document.querySelectorAll('[data-testid="book.sheet.flight"]'),
    clone: () => document.querySelector<HTMLElement>('[data-flight-clone]'),
    cloneVolume: () => document.querySelector<HTMLElement>('[data-flight-volume]'),
  }
}

async function openThreeD(h: ReturnType<typeof makeHarness>) {
  const enter = h.makeCtx('enter')
  const promise = h.controller.enter(enter.ctx)
  await flushMicro()
  // The clone is mounted at the measured row pose before the first clock frame.
  expect(h.cloneLayers()).toHaveLength(1)
  h.clock.step(SHELF_OPEN_MS / 2)
  expect(h.clone()).not.toBeNull()
  h.clock.step(SHELF_OPEN_MS / 2)
  await promise
  return enter
}

afterEach(() => {
  document.body.innerHTML = ''
  forgetPreviews()
  vi.restoreAllMocks()
})

describe('measured flight open and handoff', () => {
  it('opens through one inert clone on the 600 ms clock, then hands off to the live volume and releases the source first', async () => {
    const h = makeHarness()
    const enter = h.makeCtx('enter')
    const promise = h.controller.enter(enter.ctx)
    // While the anchor is measured, the final-layout sheet and scrim stay hidden (no rest-frame flash).
    expect(h.panel.style.visibility).toBe('hidden')
    expect(h.scrim.style.opacity).toBe('0')
    await flushMicro()

    expect(h.controller.mode()).toBe('3d')
    expect(h.states.at(-1)).toEqual({ mode: '3d', volume: { face: 'front' } })
    const layer = must(h.cloneLayers()[0])
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.hasAttribute('inert')).toBe(true)
    expect(layer.style.pointerEvents).toBe('none')
    expect(layer.hasAttribute('data-moving')).toBe(true)
    expect(layer.querySelectorAll('button,a,[tabindex],[id]')).toHaveLength(0)
    expect(layer.querySelector('[data-flight-volume]')).not.toBeNull()
    // No second cover: the hero wrapper is hidden while the clone is in the air.
    expect(h.heroCover.style.visibility).toBe('hidden')
    expect(h.clone()).not.toBeNull()

    const start = shelfFlightFrame(measureOf(), 'front', TARGET, 0)
    expect(h.clone()?.style.transform).toBe(start?.css)
    expect(h.clone()?.style.left).toBe(`${TARGET.left}px`)
    expect(h.clone()?.style.top).toBe(`${TARGET.top}px`)
    expect(h.clone()?.style.width).toBe(`${TARGET.width}px`)
    expect(h.clone()?.style.height).toBe(`${TARGET.height}px`)
    expect(h.cloneVolume()?.style.getPropertyValue('--volume-turn')).toBe('0deg')

    // Mid-open (~300 ms): the clone pose, panel rise and scrim share one clock.
    h.clock.step(300)
    const half = shelfFlightFrame(measureOf(), 'front', TARGET, 0.5)
    expect(h.clone()?.style.transform).toBe(half?.css)
    expect(h.panel.style.transform).toBe('translateY(50%)')
    expect(h.scrim.style.opacity).toBe('0.5')
    expect(h.cloneLayers()).toHaveLength(1)

    h.events.length = 0
    h.clock.step(300)
    await promise

    expect(h.controller.phase()).toBe('open')
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.heroCover.style.visibility).toBe('')
    expect(h.panel.style.transform).toBe('')
    expect(h.scrim.style.opacity).toBe('')
    expect(h.panel.style.transition).toBe('')
    expect(h.clock.pending()).toBe(0)
    expect(enter.doneCalls).toBe(1)
    // Release precedes the base enter completion (background lists unfreeze after the handoff).
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    const doneIndex = h.events.indexOf('enter-done')
    const releaseIndex = h.events.indexOf('release')
    expect(doneIndex).toBeGreaterThan(-1)
    expect(releaseIndex).toBeGreaterThan(-1)
    expect(releaseIndex).toBeLessThan(doneIndex)
    // The source was released once before late frames; a late step does nothing.
    h.clock.step(1000)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect([...h.movers].some((moving) => moving())).toBe(false)
  })

  it('bumps into the 2D fade and never creates a clone when reduced motion, no handle or unusable geometry applies', async () => {
    const reduced = makeHarness({ reduced: true })
    const enterReduced = reduced.makeCtx('enter')
    const reducedPromise = reduced.controller.enter(enterReduced.ctx)
    await flushMicro()
    reduced.flushTimers()
    await reducedPromise
    expect(reduced.cloneLayers()).toHaveLength(0)
    expect(reduced.heroCover.style.visibility).toBe('')
    expect(reduced.panel.style.visibility).toBe('')
    expect(reduced.states.every((state) => state.volume === null)).toBe(true)
    expect(reduced.animations.length).toBeGreaterThanOrEqual(2)
    expect(reduced.animations.every((anim) => anim.options.duration === SHELF_FADE_MS)).toBe(true)
    expect(reduced.animations.find((anim) => anim.element === reduced.panel)?.frames[0]?.transform).toBe(`translateY(${SHELF_FADE_TRAVEL_PX}px)`)
    expect(reduced.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(enterReduced.doneCalls).toBe(1)
    expect(reduced.animations.every((anim) => anim.cancelled)).toBe(true)

    const noHandle = makeHarness({ handle: false, origin: 'profile-row' })
    const enterNoHandle = noHandle.makeCtx('enter')
    const noHandlePromise = noHandle.controller.enter(enterNoHandle.ctx)
    await flushMicro()
    noHandle.flushTimers()
    await noHandlePromise
    expect(noHandle.cloneLayers()).toHaveLength(0)
    expect(noHandle.measureRef.value).not.toBeNull()
    expect(noHandle.calls.filter((call) => call === 'release')).toHaveLength(0)
    expect(noHandle.controller.mode()).toBe('2d')

    const offscreen = makeHarness({
      measure: measureOf({ clip: { left: 0, top: 0, width: 10, height: 10 } }),
    })
    const enterOff = offscreen.makeCtx('enter')
    const offPromise = offscreen.controller.enter(enterOff.ctx)
    await flushMicro()
    offscreen.flushTimers()
    await offPromise
    expect(offscreen.cloneLayers()).toHaveLength(0)
    expect(offscreen.states.every((state) => state.volume === null)).toBe(true)
    expect(offscreen.calls.filter((call) => call === 'release')).toHaveLength(1)

    const noAnchor = makeHarness({ noAnchor: true })
    const enterAnchor = noAnchor.makeCtx('enter')
    const anchorPromise = noAnchor.controller.enter(enterAnchor.ctx)
    await flushMicro()
    noAnchor.flushTimers()
    await anchorPromise
    expect(noAnchor.cloneLayers()).toHaveLength(0)
    expect(noAnchor.controller.mode()).toBe('2d')
    expect(noAnchor.calls.filter((call) => call === 'release')).toHaveLength(1)
  })

  it('leaves a standard 2D origin without motion hooks and never checks a shelf handle there', () => {
    expect(usesShelfFlightMotion({ id: '1', key: BOOK, href: `/book/${BOOK}`, origin: 'standard' })).toBe(false)
    expect(usesShelfFlightMotion({ id: '1', key: BOOK, href: `/book/${BOOK}`, origin: 'profile-row' })).toBe(true)
    expect(usesShelfFlightMotion({ id: '1', key: BOOK, href: `/book/${BOOK}`, origin: 'member-row' })).toBe(true)
  })
})

describe('return, Back mid-open and downgrades', () => {
  it('returns a scrolled sheet body only over 170 ms under an input guard, then reverses to the actual row over 480 ms', async () => {
    const h = makeHarness()
    await openThreeD(h)
    h.body.scrollTop = 420
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    // The body-only return runs first with the body guarded.
    expect(h.body.style.pointerEvents).toBe('none')
    expect(h.body.hasAttribute('data-flight-guard')).toBe(true)
    expect(h.cloneLayers()).toHaveLength(0)
    h.clock.step(SHELF_RETURN_SCROLL_MS)
    await flushMicro()
    expect(h.body.scrollTop).toBe(0)
    expect(h.body.style.pointerEvents).toBe('')
    expect(h.body.hasAttribute('data-flight-guard')).toBe(false)
    // Then the actual-row reverse starts from the live hero at the resting target.
    expect(h.cloneLayers()).toHaveLength(1)
    expect(h.heroCover.style.visibility).toBe('hidden')
    const reverseStart = shelfFlightFrame(measureOf(), 'front', TARGET, 1)
    expect(h.clone()?.style.transform).toBe(reverseStart?.css === 'none' ? '' : reverseStart?.css)
    h.clock.step(SHELF_RETURN_MS / 2)
    const middle = shelfFlightFrame(measureOf(), 'front', TARGET, 0.5)
    expect(h.clone()?.style.transform).toBe(middle?.css)
    expect(h.panel.style.transform).toBe('translateY(50%)')
    expect(h.scrim.style.opacity).toBe('0.5')
    h.clock.step(SHELF_RETURN_MS / 2)
    await leavePromise
    expect(leave.doneCalls).toBe(1)
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.heroCover.style.visibility).toBe('')
    expect(h.body.scrollTop).toBe(0)
    expect(h.clock.pending()).toBe(0)
    expect(h.movers.size).toBe(0)
    expect(h.win.count('resize')).toBe(0)
    expect(h.win.count('orientationchange')).toBe(0)
    expect(h.win.mediaCount()).toBe(0)
    expect(h.listeners.size).toBe(0)
    // One release per hold: the open handoff, then the reverse hold released on landing.
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(1)
  })

  it('skips the scrolled body phase when the sheet body is already at the hero', async () => {
    const h = makeHarness()
    await openThreeD(h)
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    expect(h.body.style.pointerEvents).toBe('')
    expect(h.cloneLayers()).toHaveLength(1)
    h.clock.step(SHELF_RETURN_MS)
    await leavePromise
    expect(leave.doneCalls).toBe(1)
    expect(h.clock.pending()).toBe(0)
    expect(h.cloneLayers()).toHaveLength(0)
  })

  it('reverses from the current rendered pose when Back interrupts an opening', async () => {
    const h = makeHarness()
    const enter = h.makeCtx('enter')
    const enterPromise = h.controller.enter(enter.ctx)
    await flushMicro()
    h.clock.step(300)
    expect(h.controller.phase()).toBe('opening')
    const poseAtBack = shelfFlightFrame(measureOf(), 'front', TARGET, 0.5)
    expect(h.clone()?.style.transform).toBe(poseAtBack?.css)
    const cloneLayer = must(h.cloneLayers()[0])
    // Back mid-open: the enter transition is cancelled from its current rendered pose.
    h.state.open = false
    enter.abort()
    await enterPromise
    expect(enter.doneCalls).toBe(0)
    expect(h.cloneLayers()).toHaveLength(1)
    expect(h.cloneLayers()[0]).toBe(cloneLayer)
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    expect(h.cloneLayers()).toHaveLength(1)
    expect(h.heroCover.style.visibility).toBe('hidden')
    h.clock.step(SHELF_RETURN_MS / 2)
    const quarter = shelfFlightFrame(measureOf(), 'front', TARGET, 0.25)
    expect(h.clone()?.style.transform).toBe(quarter?.css)
    h.clock.step(SHELF_RETURN_MS / 2)
    await leavePromise
    expect(leave.doneCalls).toBe(1)
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.heroCover.style.visibility).toBe('')
    expect(h.clock.pending()).toBe(0)
  })

  it('settles the live face/tilt into the return pose and lands on the row face quad', async () => {
    const h = makeHarness({ measure: measureOf({ face: 'back' }) })
    // The row was measured showing its back face; the live hero starts there too.
    h.liveVolume.setAttribute('data-face', 'back')
    h.liveVolume.style.setProperty('--volume-turn', '180deg')
    await openThreeD(h)
    expect(h.states.at(-1)).toEqual({ mode: '3d', volume: { face: 'back' } })
    // The user tilted the live volume, then closes.
    h.liveVolume.style.setProperty('--volume-turn', '140deg')
    h.liveVolume.style.setProperty('--volume-tilt', '6deg')
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    expect(h.cloneVolume()?.style.getPropertyValue('--volume-turn')).toBe('140deg')
    expect(h.cloneVolume()?.style.getPropertyValue('--volume-tilt')).toBe('6deg')
    h.clock.step(SHELF_RETURN_MS / 2)
    expect(h.cloneVolume()?.style.getPropertyValue('--volume-turn')).toBe('160deg')
    expect(h.cloneVolume()?.style.getPropertyValue('--volume-tilt')).toBe('3deg')
    h.clock.step(SHELF_RETURN_MS / 2)
    await leavePromise
    expect(h.cloneLayers()).toHaveLength(0)
    expect(shelfFaceTurn('back')).toBe(180)
  })

  it('downgrades to the 2D fade when the source is missing or changed at close, cancelling with no flight', async () => {
    const causes: [string, (h: ReturnType<typeof makeHarness>) => void][] = [
      ['missing', (h) => (h.measureRef.value = null)],
      ['changed book', (h) => (h.measureRef.value = measureOf({ bookId: OTHER }))],
      ['clipped', (h) => (h.measureRef.value = measureOf({ clip: { left: 0, top: 0, width: 8, height: 8 } }))],
    ]
    for (const [name, mutation] of causes) {
      const h = makeHarness()
      await openThreeD(h)
      // A live reading only comes back after the handoff released the source.
      mutation(h)
      h.state.open = false
      const leave = h.makeCtx('leave')
      const leavePromise = h.controller.leave(leave.ctx)
      await flushMicro()
      expect(h.cloneLayers(), name).toHaveLength(0)
      h.flushTimers()
      await leavePromise
      expect(leave.doneCalls, name).toBe(1)
      expect(h.animations.some((anim) => anim.element === h.panel && anim.options.duration === SHELF_FADE_MS), name).toBe(true)
      // Open handoff released once; the reacquired reverse hold was released once before the 2D fade.
      expect(h.calls.filter((call) => call === 'release'), name).toHaveLength(2)
      expect(h.calls.filter((call) => call === 'hold'), name).toHaveLength(1)
      expect(h.cloneLayers(), name).toHaveLength(0)
      expect(h.listeners.size, name).toBe(0)
      expect(h.win.count('resize'), name).toBe(0)
    }
  })

  it('aborts mid-open on an edition swap, image error, invalidation, viewport or motion change and reveals the 2D hero', async () => {
    const causes: { name: string; start: (h: ReturnType<typeof makeHarness>) => void; reason: string }[] = [
      { name: 'edition', reason: 'edition-changed', start: (h) => h.controller.abort('edition-changed') },
      {
        name: 'image',
        reason: 'image-error',
        start: (h) => {
          const img = must(h.clone()?.querySelector('img'))
          img.dispatchEvent(new Event('error'))
        },
      },
      { name: 'invalidation', reason: 'context-lost', start: (h) => h.fireInvalidation('context-lost') },
      { name: 'viewport', reason: 'resize', start: (h) => h.win.emit('resize') },
      { name: 'motion', reason: 'motion-change', start: (h) => h.win.setReduced(true) },
    ]
    for (const cause of causes) {
      const h = makeHarness()
      const enter = h.makeCtx('enter')
      const promise = h.controller.enter(enter.ctx)
      await flushMicro()
      h.clock.step(300)
      expect(h.cloneLayers()).toHaveLength(1)
      cause.start(h)
      await flushMicro()
      await flushMicro()
      h.flushTimers()
      await promise
      expect(h.controller.mode(), cause.name).toBe('2d')
      expect(h.cloneLayers(), cause.name).toHaveLength(0)
      expect(h.states.at(-1)?.volume, cause.name).toBeNull()
      expect(h.heroCover.style.visibility, cause.name).toBe('')
      expect(enter.doneCalls, cause.name).toBe(1)
      expect(h.calls.filter((call) => call === 'release'), cause.name).toHaveLength(1)
      expect(h.win.count('resize'), cause.name).toBe(0)
      expect(h.win.mediaCount(), cause.name).toBe(0)
      expect(h.clock.pending(), cause.name).toBe(0)
      // A later close is a plain 2D fade, never a flight to stale coordinates.
      h.state.open = false
      const leave = h.makeCtx('leave')
      const leavePromise = h.controller.leave(leave.ctx)
      await flushMicro()
      h.flushTimers()
      await leavePromise
      expect(h.cloneLayers(), cause.name).toHaveLength(0)
      expect(h.calls.filter((call) => call === 'release').length, cause.name).toBe(1)
      expect(h.movers.size, cause.name).toBe(0)
    }
  })

  it('downgrades an open 3D sheet to the 2D hero on invalidation, resize or reduced motion change', async () => {
    for (const trigger of ['invalidate', 'resize', 'reduced', 'image'] as const) {
      const h = makeHarness()
      const liveImg = document.createElement('img')
      h.liveVolume.append(liveImg)
      await openThreeD(h)
      expect(h.controller.mode()).toBe('3d')
      if (trigger === 'invalidate') h.fireInvalidation('context-lost')
      else if (trigger === 'resize') h.win.emit('resize')
      else if (trigger === 'reduced') h.win.setReduced(true)
      else liveImg.dispatchEvent(new Event('error'))
      await flushMicro()
      expect(h.controller.mode(), trigger).toBe('2d')
      expect(h.states.at(-1)?.volume, trigger).toBeNull()
      expect(h.cloneLayers(), trigger).toHaveLength(0)
      expect(h.win.count('resize'), trigger).toBe(0)
      expect(h.calls.filter((call) => call === 'release'), trigger).toHaveLength(1)
      // Closing now fades in 2D.
      h.state.open = false
      const leave = h.makeCtx('leave')
      const leavePromise = h.controller.leave(leave.ctx)
      await flushMicro()
      h.flushTimers()
      await leavePromise
      expect(h.cloneLayers(), trigger).toHaveLength(0)
      expect(h.calls.filter((call) => call === 'release').length, trigger).toBe(1)
      expect(h.movers.size, trigger).toBe(0)
    }
  })

  it('cleans every transient resource in finally on dispose and repeats a fresh flight on the next open', async () => {
    const h = makeHarness()
    const first = h.makeCtx('enter')
    const firstPromise = h.controller.enter(first.ctx)
    await flushMicro()
    h.clock.step(200)
    h.controller.dispose()
    await firstPromise
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.clock.pending()).toBe(0)
    expect(h.clock.cancels).toBeGreaterThan(0)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.moversDisposed).toBe(1)
    expect(h.win.count('resize')).toBe(0)
    expect(h.win.mediaCount()).toBe(0)
    expect(h.listeners.size).toBe(0)
    expect(h.heroCover.style.visibility).toBe('')

    // Repeating an open on a fresh controller/request works and leaves nothing behind again.
    const repeat = makeHarness()
    await openThreeD(repeat)
    expect(repeat.cloneLayers()).toHaveLength(0)
    expect(repeat.calls.filter((call) => call === 'release')).toHaveLength(1)
    repeat.state.open = false
    const leave = repeat.makeCtx('leave')
    const leavePromise = repeat.controller.leave(leave.ctx)
    await flushMicro()
    repeat.clock.step(SHELF_RETURN_MS)
    await leavePromise
    expect(repeat.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(repeat.calls.filter((call) => call === 'hold')).toHaveLength(1)
    expect(repeat.movers.size).toBe(0)
    expect(repeat.win.count('resize')).toBe(0)
    expect(repeat.win.mediaCount()).toBe(0)
    expect(repeat.body.style.pointerEvents).toBe('')
    expect(repeat.cloneLayers()).toHaveLength(0)
    expect(repeat.controller.dispose).toBeTypeOf('function')
    repeat.controller.dispose()
    expect(repeat.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(repeat.moversDisposed).toBe(1)
  })

  it('aborts a leave in progress when the sheet is cancelled and leaves no listeners or clones', async () => {
    const h = makeHarness()
    await openThreeD(h)
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    h.clock.step(SHELF_RETURN_MS / 2)
    leave.abort()
    await leavePromise
    expect(leave.doneCalls).toBe(0)
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.clock.pending()).toBe(0)
    expect(h.win.count('resize')).toBe(0)
    expect(h.listeners.size).toBe(0)
    expect(h.movers.size).toBe(0)
    // Open handoff release plus the reverse hold released on the cancelled leave.
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(1)
  })

  it('reacquires the Regal hold for the reverse, keeping the row hidden until landing, and releases it once', async () => {
    const h = makeHarness()
    await openThreeD(h)
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(0)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    // The reverse holds the same row generation before the clone starts; only the open release happened so far.
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(1)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.cloneLayers()).toHaveLength(1)
    expect(h.heroCover.style.visibility).toBe('hidden')
    h.clock.step(SHELF_RETURN_MS / 2)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    h.clock.step(SHELF_RETURN_MS / 2)
    await leavePromise
    // Landing releases the reverse hold exactly once; cleanup/dispose never releases it again.
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(2)
    h.controller.dispose()
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(h.listeners.size).toBe(0)
  })

  it('fades to the visible 2D sheet/row when the reverse hold cannot be reacquired', async () => {
    const h = makeHarness({ hold: false })
    await openThreeD(h)
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(0)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    // Reacquisition failed: no clone ever starts, no release for a hold that does not exist.
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(1)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.cloneLayers()).toHaveLength(0)
    h.flushTimers()
    await leavePromise
    expect(leave.doneCalls).toBe(1)
    expect(h.animations.some((anim) => anim.element === h.panel && anim.options.duration === SHELF_FADE_MS)).toBe(true)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.listeners.size).toBe(0)
    expect(h.movers.size).toBe(0)
  })

  it('rejects a stale reacquired source (changed row generation) and fades 2D after releasing the return hold once', async () => {
    const h = makeHarness()
    await openThreeD(h)
    // Same Book id, but the row is no longer the generation measured at open (its world pose changed).
    h.measureRef.value = measureOf({ pose: { ...measureOf().pose, position: [1.2, 0.1, -0.2] } })
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    expect(h.cloneLayers()).toHaveLength(0)
    h.flushTimers()
    await leavePromise
    expect(leave.doneCalls).toBe(1)
    expect(h.animations.some((anim) => anim.element === h.panel && anim.options.duration === SHELF_FADE_MS)).toBe(true)
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(1)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(h.listeners.size).toBe(0)
    expect(h.movers.size).toBe(0)
  })

  it('aborts an in-flight reverse when its held source invalidates and fades safely', async () => {
    const h = makeHarness()
    await openThreeD(h)
    h.state.open = false
    const leave = h.makeCtx('leave')
    const leavePromise = h.controller.leave(leave.ctx)
    await flushMicro()
    expect(h.cloneLayers()).toHaveLength(1)
    // The best-effort open listener plus the return hold's own invalidation subscription.
    expect(h.listeners.size).toBe(2)
    h.clock.step(SHELF_RETURN_MS / 2)
    // Regal reports an invalidation on the reacquired hold during the return: release once and downgrade.
    h.fireInvalidation('removed')
    await flushMicro()
    expect(h.cloneLayers()).toHaveLength(0)
    h.flushTimers()
    await leavePromise
    expect(leave.doneCalls).toBe(1)
    expect(h.animations.some((anim) => anim.element === h.panel && anim.options.duration === SHELF_FADE_MS)).toBe(true)
    expect(h.calls.filter((call) => call === 'hold')).toHaveLength(1)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(2)
    expect(h.listeners.size).toBe(0)
    expect(h.movers.size).toBe(0)
  })
})

describe('cold verified row handoff', () => {
  it('seeds a verified friend row preview/identity through the R2 bridge so a delayed Book read still flies 3D', async () => {
    const h = makeHarness({ handle: false, cold: true })
    h.selection.book = { ...h.selection.book, title: 'A Cold Book', author: 'A. Writer', coverUrl: '/cover/cold.jpg' }
    const sheet = friendMemberShelfBookSheet([
      {
        book: { id: BOOK, title: 'A Cold Book', authors: ['A. Writer'], year: 2024, coverUrl: '/cover/cold.jpg', coverThumbhash: null, coverColors: null, coverKey: null, coverWidths: null, manual: false, unverified: false },
        endedOn: '2026-02-02',
        rating: null,
        review: null,
        spoilers: false,
        folded: false,
        sessionId: 's1',
        likes: 0,
        liked: false,
      } as never,
    ])
    let resolveOpening: ((result: 'opened') => void) | null = null
    const opening = new Promise<'opened'>((resolve) => {
      resolveOpening = resolve
    })
    const host = {
      canOpen: () => true,
      openBook: (_to: unknown, context: { origin?: BookOpen['origin']; trigger?: HTMLElement | null; shelf?: ShelfRowBookHandle }) => {
        h.state.request = { ...h.state.request, origin: context.origin ?? 'member-row', shelf: context.shelf, trigger: context.trigger ?? null }
        return opening
      },
    }
    const bridge = createShelfRowBridge({ sheet: () => sheet, controller: () => host })
    expect(bridge.selection(h.selection)).toBe(true)
    expect(bridge.held()).not.toBeNull()
    expect(h.state.request.shelf).toBe(bridge.held())
    // The verified row's own fields seeded the sheet's first frame before the Book read answered.
    expect(previewOf(BOOK)).toMatchObject({ title: 'A Cold Book', authors: ['A. Writer'], coverUrl: '/cover/cold.jpg', identity: BOOK })
    expect(h.state.bookLoaded).toBe(false)
    const enter = h.makeCtx('enter')
    const promise = h.controller.enter(enter.ctx)
    await flushMicro()
    // Still cold: the preview's title/cover/identity drive the measured 3D flight.
    expect(h.state.bookLoaded).toBe(false)
    expect(h.controller.mode()).toBe('3d')
    expect(h.cloneLayers()).toHaveLength(1)
    h.clock.step(SHELF_OPEN_MS)
    await promise
    expect(h.controller.phase()).toBe('open')
    expect(h.heroCover.style.visibility).toBe('')
    // The delayed read now arrives; the open hero stays and the bridge keeps its handle until close.
    h.state.bookLoaded = true
    resolveOpening?.('opened')
    await flushMicro()
    expect(bridge.held()).not.toBeNull()
    bridge.release()
    h.controller.dispose()
    expect(previewOf(BOOK)).not.toBeNull()
  })

  it('stays 2D when the verified row has no title to seed even the preview', async () => {
    const h = makeHarness({ handle: false, cold: true })
    h.selection.book = { ...h.selection.book, title: undefined, author: undefined }
    const sheet = friendMemberShelfBookSheet([
      {
        book: { id: BOOK, title: '', authors: [], year: null, coverUrl: null, coverThumbhash: null, coverColors: null, coverKey: null, coverWidths: null, manual: false, unverified: false },
        endedOn: null,
        rating: null,
        review: null,
        spoilers: false,
        folded: false,
        sessionId: null,
        likes: 0,
        liked: false,
      } as never,
    ])
    const host = {
      canOpen: () => true,
      openBook: () => Promise.resolve('opened' as const),
    }
    const bridge = createShelfRowBridge({ sheet: () => sheet, controller: () => host })
    expect(bridge.selection(h.selection)).toBe(true)
    expect(previewOf(BOOK)).toBeNull()
    const enter = h.makeCtx('enter')
    const promise = h.controller.enter(enter.ctx)
    await flushMicro()
    h.flushTimers()
    await promise
    expect(h.controller.mode()).toBe('2d')
    expect(h.cloneLayers()).toHaveLength(0)
    bridge.release()
    h.controller.dispose()
  })
})

describe('Navigation abort and ordered flight layer rank', () => {
  it('aborts an open flight and an in-progress reverse on navigation, leaving a 2D fade instead of a stale-row flight', async () => {
    for (const stage of ['open', 'reverse'] as const) {
      const h = makeHarness()
      await openThreeD(h)
      h.body.scrollTop = 420
      let leave: ReturnType<typeof h.makeCtx> | null = null
      let leavePromise: Promise<void> | null = null
      if (stage === 'reverse') {
        h.state.open = false
        leave = h.makeCtx('leave')
        leavePromise = h.controller.leave(leave.ctx)
        await flushMicro()
        h.clock.step(SHELF_RETURN_SCROLL_MS)
        await flushMicro()
        expect(h.cloneLayers(), stage).toHaveLength(1)
        h.clock.step(SHELF_RETURN_MS / 2)
      }
      h.controller.abort('navigation')
      await flushMicro()
      await flushMicro()
      expect(h.controller.mode(), stage).toBe('2d')
      h.flushTimers()
      if (leavePromise) await leavePromise
      expect(h.cloneLayers(), stage).toHaveLength(0)
      expect(must(h.states.at(-1)).volume, stage).toBeNull()
      expect(h.calls.filter((call) => call === 'release'), stage).toHaveLength(stage === 'open' ? 1 : 2)
      expect(h.listeners.size, stage).toBe(0)
      expect(h.win.count('resize'), stage).toBe(0)
      expect(h.win.mediaCount(), stage).toBe(0)
      if (stage === 'open') {
        h.state.open = false
        const ctx = h.makeCtx('leave')
        const promise = h.controller.leave(ctx.ctx)
        await flushMicro()
        h.flushTimers()
        await promise
        expect(ctx.doneCalls).toBe(1)
        expect(h.cloneLayers()).toHaveLength(0)
        expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
      } else {
        expect(must(leave).doneCalls).toBe(1)
      }
      expect(h.animations.some((anim) => anim.element === h.panel && anim.options.duration === SHELF_FADE_MS), stage).toBe(true)
      expect(h.movers.size, stage).toBe(0)
      h.controller.dispose()
    }
  })

  it('downgrades a navigation abort while Back has interrupted the opening, discarding the clone before the 2D close', async () => {
    const h = makeHarness()
    const enter = h.makeCtx('enter')
    const enterPromise = h.controller.enter(enter.ctx)
    await flushMicro()
    h.clock.step(300)
    expect(h.cloneLayers()).toHaveLength(1)
    h.state.open = false
    enter.abort()
    await enterPromise
    expect(h.controller.phase()).toBe('interrupted')
    h.controller.abort('navigation')
    await flushMicro()
    await flushMicro()
    expect(h.controller.mode()).toBe('2d')
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.listeners.size).toBe(0)
    expect(h.clock.pending()).toBe(0)
    const leave = h.makeCtx('leave')
    const promise = h.controller.leave(leave.ctx)
    await flushMicro()
    h.flushTimers()
    await promise
    expect(leave.doneCalls).toBe(1)
    expect(h.cloneLayers()).toHaveLength(0)
    expect(h.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(h.win.count('resize')).toBe(0)
    expect(h.win.mediaCount()).toBe(0)
    expect(h.animations.some((anim) => anim.element === h.panel && anim.options.duration === SHELF_FADE_MS)).toBe(true)
    h.controller.dispose()
  })

  it('ranks the clone layer from the host level, above the panel and below the next layer scrim', async () => {
    const h = makeHarness({ flightZ: () => layerFlightZ(2) })
    const enter = h.makeCtx('enter')
    const promise = h.controller.enter(enter.ctx)
    await flushMicro()
    const layer = h.cloneLayers()[0] as HTMLElement
    const rank = Number(layer.style.zIndex)
    expect(rank).toBe(layerFlightZ(2))
    expect(rank).toBe(layerSurfaceZ(2) + LAYER_FLIGHT_OFFSET)
    expect(rank).toBe(LAYER_PANEL_BASE + 2 * LAYER_STEP + LAYER_FLIGHT_OFFSET)
    expect(rank).toBeLessThan(LAYER_SCRIM_BASE + 3 * LAYER_STEP)
    h.clock.step(SHELF_OPEN_MS)
    await promise
    h.controller.dispose()

    const base = makeHarness()
    const baseEnter = base.makeCtx('enter')
    const basePromise = base.controller.enter(baseEnter.ctx)
    await flushMicro()
    expect((base.cloneLayers()[0] as HTMLElement).style.zIndex).toBe(String(layerFlightZ(0)))
    base.clock.step(SHELF_OPEN_MS)
    await basePromise
    base.controller.dispose()
  })
})

describe('M2 wiring source contracts', () => {
  const sheet = read('components/book/DetailSheet.vue')
  const body = read('components/book/DetailBody.vue')
  const flight = read('composables/useShelfBookFlight.ts')
  const volume = read('components/book/DetailVolume.vue')
  const host = read('composables/useBookDetail.ts')

  it('DetailSheet wires the conditional motion hooks, the volume hero and the 2D fallback without competing owners', () => {
    expect(sheet).toContain('useShelfBookFlight(')
    expect(sheet).toContain('usesShelfFlightMotion(current.value)')
    expect(sheet).toContain(':enter="shelfMotion ? onSheetEnter : undefined"')
    expect(sheet).toContain(':leave="shelfMotion ? onSheetLeave : undefined"')
    expect(sheet).toContain(':volume="volumeHero"')
    expect(sheet).toContain('@volume-face="onVolumeFace"')
    expect(sheet).toContain("abortFlight('edition-changed')")
    expect(sheet).toContain("abortFlight('target-changed')")
    expect(sheet).toContain('settleFlight()')
    expect(sheet).toContain('onBeforeUnmount(() => disposeFlight())')
    expect(sheet).toContain('.shelf-flight-layer')
    expect(sheet).toContain('flightZ: () => layerFlightZ(Math.max(0, ownDepth.value - 1))')
    expect(sheet).not.toContain('z-index: 55')
    expect(sheet).toContain('abortBookFlightOnNavigation(useRouter(), abortFlight)')
    expect(sheet).toContain("abortFlight('logout')")
    expect(sheet).toContain('@keyframes book-sheet-expand')
    expect(sheet).toContain('animation-timeline: --book-sheet-scroll')
    expect(sheet).not.toMatch(/animation-duration:\s*\d|animation-delay/)
    expect(sheet).toContain('animation-duration: auto, var(--book-sheet-settle-duration);')
    expect(sheet).not.toMatch(/touchstart|touchmove|pointermove|wheel|scrollLeft/)
    expect(sheet).not.toMatch(/router\.(push|replace)|pushState|replaceState|useBackDismiss/)
    expect(sheet).not.toMatch(/from ['"][^'"]*(?:three|tresjs|regal)/i)
  })

  it('DetailBody renders the live DetailVolume only for the sheet volume switch, with the default cover untouched otherwise', () => {
    expect(body).toContain('import BookDetailVolume from')
    expect(body).toContain('volume?: ShelfVolumeHero | null')
    expect(body).toContain("volumeFace: [face: 'front' | 'back']")
    expect(body).toContain('<BookDetailVolume')
    expect(body).toContain("v-if=\"volume && frame === 'sheet'\"")
    expect(body).toContain(':face="volume.face"')
    expect(body).toContain('@update:face="emit(\'volumeFace\', $event)"')
    expect(squash(body)).toContain(squash('<slot name="cover" v-bind="coverSlotProps">'))
    expect(body).toContain('<UiFlipCover')
    expect(body).toContain('bookId,')
    expect(body).toContain('volumeData,')
    expect(body).toContain('coverImage(hero,')
    expect(body).toContain("t('book.backSummaryIsbn'")
  })

  it('the composable uses the frozen M1 kernel and R2 handle contract only, with no WebGL/Three/Regal/history writer', () => {
    expect(flight).toContain("from '~/utils/shelfBookFlight'")
    expect(flight).toContain('shelfFlightReadiness(')
    expect(flight).toContain('shelfFlightFrame(')
    expect(flight).not.toContain('shelfFaceTransform(')
    expect(flight).toContain('createShelfFlightLease(')
    expect(flight).toContain('shelfBookHandleOf(')
    expect(flight).toContain('shelfFallbackMotion(')
    expect(flight).toContain('SHELF_OPEN_MS')
    expect(flight).toContain('SHELF_RETURN_MS')
    expect(flight).toContain('SHELF_RETURN_SCROLL_MS')
    expect(flight).toContain('addMover(')
    expect(flight).toContain('cancelRaf')
    expect(flight).toContain('clearTimeout')
    expect(flight).toContain('removeEventListener')
    expect(flight).toContain('releasePointerCapture')
    expect(flight).toContain('run.animations')
    expect(flight).not.toMatch(/from ['"](?:three|tresjs|@tresjs)/)
    expect(flight).not.toMatch(/#layers\/regal/)
    expect(flight).not.toMatch(/from ['"]vue-router|useRouter|history\.|pushState|replaceState/)
    expect(flight).not.toMatch(/WebGLRenderingContext|getContext\(['"]webgl|\bnew WebGL/)
    expect(flight).not.toContain("createElement('canvas')")
    expect(flight).not.toContain('new Image')
    // No fork of the geometry kernel: projection and pose math lives in utils/shelfBookFlight.ts.
    expect(flight).not.toContain('solveShelfHomography')
    expect(flight).not.toContain('matrix3d(')
    expect(flight).not.toContain('Math.hypot')
    expect(flight).not.toContain('gaussian')
  })

  it('keeps the host/volume/regal kernels untouched and the existing splices intact', () => {
    expect(host).not.toContain('DetailVolume')
    expect(host).not.toContain('shelfBookFlight')
    expect(volume).not.toContain('useShelfBookFlight')
    expect(volume).not.toContain('DetailSheet')
    expect(volume).not.toContain('shelfRowBridge')
    expect(volume).not.toContain('history.')
    expect(read('utils/bookSheet.ts')).toContain("import type { ShelfRowBookHandle } from './shelfRowBridge'")
    expect(read('utils/bookSheet.ts')).toContain('shelf?: ShelfRowBookHandle')
    expect(webRead('tests/book-sheet-cover-light.test.ts')).toContain("const morphGuard = sheet.indexOf('@supports (animation-timeline: --book-sheet-scroll)')")
  })
})
