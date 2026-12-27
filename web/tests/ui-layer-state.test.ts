import { describe, expect, it } from 'vitest'
import { clearStaleUiLayer, UI_LAYER_KEY, withoutUiLayer } from '../app/utils/uiLayerState'

/** Startup normalization of the shared modal base's stale `uiLayer` history marker (utils/uiLayerState.ts). */
describe('withoutUiLayer', () => {
  it('removes only uiLayer and keeps every router/history field without mutating frozen input', () => {
    const state = Object.freeze({
      back: '/library',
      current: '/book/abc',
      forward: null,
      position: 7,
      replaced: false,
      scroll: Object.freeze({ left: 0, top: 120 }),
      [UI_LAYER_KEY]: 1,
    })
    const result = withoutUiLayer(state)
    expect(result.changed).toBe(true)
    expect(result.state).toEqual({
      back: '/library',
      current: '/book/abc',
      forward: null,
      position: 7,
      replaced: false,
      scroll: { left: 0, top: 120 },
    })
    expect(result.state).not.toHaveProperty(UI_LAYER_KEY)
    expect(result.state?.scroll).toBe(state.scroll)
    // The input may be frozen/readonly history state: it is untouched.
    expect(state[UI_LAYER_KEY]).toBe(1)
    expect(Object.isFrozen(state)).toBe(true)
  })

  it('strips the marker whatever its value, including falsy values, and handles an only-marker state', () => {
    expect(withoutUiLayer({ [UI_LAYER_KEY]: 0 }).state).toEqual({})
    expect(withoutUiLayer({ [UI_LAYER_KEY]: null }).state).toEqual({})
    expect(withoutUiLayer({ [UI_LAYER_KEY]: undefined })).toMatchObject({ changed: true, state: {} })
  })

  it('is a no-op when the marker is absent', () => {
    const state = { back: '/', current: '/library', position: 2 }
    const result = withoutUiLayer(state)
    expect(result.changed).toBe(false)
    expect(result.state).toBe(state)
  })

  it('treats null, undefined, primitives and arrays as absent', () => {
    for (const state of [null, undefined, 'state', 3, true, []]) {
      expect(withoutUiLayer(state)).toEqual({ changed: false, state: null })
    }
  })
})

describe('clearStaleUiLayer', () => {
  function fakeHistory(state: unknown, fail = false) {
    const calls: Array<{ state: unknown; title: string; url: string | undefined }> = []
    return {
      history: {
        state,
        replaceState(next: unknown, title: string, url?: string | URL | null) {
          if (fail) throw new Error('history refused')
          calls.push({ state: next, title, url: typeof url === 'string' ? url : String(url) })
        },
      },
      calls,
    }
  }

  it('replaceState keeps every other field and the exact URL unchanged, with no mutation', () => {
    const input = Object.freeze({ back: '/library', current: '/book/abc?x=1#top', forward: null, position: 4, [UI_LAYER_KEY]: 1 })
    const { history, calls } = fakeHistory(input)
    const href = 'https://example.test/book/abc?x=1#top'
    expect(clearStaleUiLayer(history, href)).toBe(true)
    expect(calls).toEqual([
      { state: { back: '/library', current: '/book/abc?x=1#top', forward: null, position: 4 }, title: '', url: href },
    ])
    expect(input[UI_LAYER_KEY]).toBe(1)
  })

  it('is a no-op when state is null, absent or already without uiLayer', () => {
    for (const state of [null, undefined, { current: '/', position: 1 }]) {
      const { history, calls } = fakeHistory(state)
      expect(clearStaleUiLayer(history, '/')).toBe(false)
      expect(calls).toEqual([])
    }
  })

  it('leaves the page as it was when history refuses the write', () => {
    const { history, calls } = fakeHistory({ [UI_LAYER_KEY]: 1, position: 2 }, true)
    expect(clearStaleUiLayer(history, '/book/abc')).toBe(false)
    expect(calls).toEqual([])
  })
})
