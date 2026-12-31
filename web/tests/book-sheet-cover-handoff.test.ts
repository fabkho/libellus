// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCoverHandoff } from '../app/components/book/bookSheetCoverHandoff'

const ART = 'https://is1-ssl.mzstatic.com/image/thumb/handoff/600x900bb.jpg'
const BLANK = 'https://is1-ssl.mzstatic.com/image/thumb/handoff/240x360bb.jpg'
const FALLBACK = 'https://is1-ssl.mzstatic.com/image/thumb/handoff/120x180bb.jpg'
const ART_C = 'https://is1-ssl.mzstatic.com/image/thumb/other/600x900bb.jpg'

type Deferred = { promise: Promise<void>; resolve: () => void; reject: () => void }
function deferred(): Deferred {
  let resolve!: () => void
  let reject!: () => void
  const promise = new Promise<void>((ok, no) => {
    resolve = ok
    reject = no
  })
  return { promise, resolve, reject }
}

function image(src: string, spec: { width?: number; height?: number; classes?: string; decode?: Promise<void> } = {}): HTMLImageElement {
  const element = document.createElement('img')
  Object.defineProperty(element, 'complete', { configurable: true, value: true })
  Object.defineProperty(element, 'naturalWidth', { configurable: true, value: spec.width ?? 200 })
  Object.defineProperty(element, 'naturalHeight', { configurable: true, value: spec.height ?? 400 })
  element.setAttribute('src', src)
  if (spec.classes) element.className = spec.classes
  if (spec.decode) {
    const decoding = spec.decode
    element.decode = () => decoding
  }
  return element
}

const originalRaf = globalThis.requestAnimationFrame
const originalCancel = globalThis.cancelAnimationFrame
const mounted: { app: ReturnType<typeof createApp>; host: HTMLElement }[] = []

afterEach(() => {
  for (const { app, host } of mounted.splice(0)) {
    app.unmount()
    host.remove()
  }
  globalThis.requestAnimationFrame = originalRaf
  globalThis.cancelAnimationFrame = originalCancel
  document.body.innerHTML = ''
})

function frames() {
  let id = 0
  const queue = new Map<number, FrameRequestCallback>()
  globalThis.requestAnimationFrame = (callback) => {
    const next = ++id
    queue.set(next, callback)
    return next
  }
  globalThis.cancelAnimationFrame = (frame) => {
    queue.delete(frame)
  }
  async function flush(all = false) {
    const limit = all ? 12 : 1
    for (let i = 0; i < limit && queue.size; i++) {
      const batch = [...queue.entries()]
      queue.clear()
      for (const [, callback] of batch) callback(performance.now())
      await Promise.resolve()
      await nextTick()
    }
  }
  return { flush }
}

async function mountHandoff() {
  const root = ref<HTMLElement | null>(null)
  const source = ref<string | null>(`book-b\0${ART}`)
  const fallback = ref(false)
  const active = ref(true)
  const onReady = vi.fn()
  const app = createApp(defineComponent({
    setup() {
      useCoverHandoff({
        root,
        source: () => source.value,
        fallback: () => fallback.value,
        active: () => active.value,
        onReady,
      })
      return () => h('div', { ref: root })
    },
  }))
  const host = document.createElement('div')
  document.body.append(host)
  app.mount(host)
  mounted.push({ app, host })
  await nextTick()
  const box = root.value
  if (!box) throw new Error('expected the hero root')
  const cover = document.createElement('div')
  cover.setAttribute('data-cover', '')
  box.append(cover)
  const setImage = (element: HTMLImageElement) => {
    cover.replaceChildren(element)
    return element
  }
  return { source, fallback, active, onReady, box, cover, setImage }
}

describe('book sheet cover handoff', () => {
  it('keeps the handoff through a blank primary and a delayed fallback, and ignores a forced-opacity undecoded image', async () => {
    const raf = frames()
    const state = await mountHandoff()

    // The blank 1 x 1 stand-in loads first; even marked loaded it is rejected.
    const blank = state.setImage(image(BLANK, { width: 1, height: 1, classes: 'opacity-100' }))
    expect(blank.complete).toBe(true)
    await nextTick()
    await raf.flush(true)
    expect(state.onReady).not.toHaveBeenCalled()

    // A non-blank image that only has a forced opacity (still UiCover's opacity-0) is not ready either.
    const forced = state.setImage(image(FALLBACK, { width: 200, height: 400, classes: 'opacity-0' }))
    forced.style.opacity = '1'
    await nextTick()
    await raf.flush(true)
    expect(state.onReady).not.toHaveBeenCalled()

    // The real fallback arrives and is decoded; its decode is still pending while the copy must stay.
    const decoding = deferred()
    const fallback = state.setImage(image(FALLBACK, { width: 200, height: 400, classes: 'opacity-100', decode: decoding.promise }))
    expect(fallback.getAttribute('src')).toBe(FALLBACK)
    await nextTick()
    await raf.flush()
    expect(state.onReady).not.toHaveBeenCalled()

    decoding.resolve()
    await decoding.promise
    await nextTick()
    await raf.flush(true)
    expect(state.onReady).toHaveBeenCalledTimes(1)
  })

  it('ignores a stale fallback decode after the request changed', async () => {
    const raf = frames()
    const state = await mountHandoff()
    const staleDecode = deferred()
    state.setImage(image(FALLBACK, { width: 200, height: 400, classes: 'opacity-100', decode: staleDecode.promise }))
    await nextTick()
    await raf.flush()
    expect(state.onReady).not.toHaveBeenCalled()

    state.source.value = `book-c\0${ART_C}`
    await nextTick()
    staleDecode.resolve()
    await staleDecode.promise
    await nextTick()
    await raf.flush(true)
    expect(state.onReady).not.toHaveBeenCalled()

    const nextDecode = deferred()
    state.setImage(image(ART_C, { width: 300, height: 600, classes: 'opacity-100', decode: nextDecode.promise }))
    await nextTick()
    await raf.flush()
    nextDecode.resolve()
    await nextDecode.promise
    await nextTick()
    await raf.flush(true)
    expect(state.onReady).toHaveBeenCalledTimes(1)
  })

  it('releases when the cloth fallback has painted on the next frame', async () => {
    const raf = frames()
    const state = await mountHandoff()
    state.fallback.value = true
    state.source.value = null
    await nextTick()
    await raf.flush(true)
    expect(state.onReady).toHaveBeenCalledTimes(1)
  })
})
