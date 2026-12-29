import { describe, expect, it } from 'vitest'
import { normalizeColdState } from '#layers/ui/app/utils/layerHistory'

/**
 * Startup normalization of the shared UI base's layer history marker, run by the base's
 * `router.options.ts` history factory (`normalizeColdEntry`) before `createWebHistory` reads
 * `history.state`. The app keeps no boot plugin of its own: the pinned base covers both the
 * legacy same-address `uiLayer` marker and an address marker (`uiLayerHref`).
 */
const env = {
  basePath: '/',
  pathname: '/book/abc',
  search: '',
  hash: '',
  displayedHref: 'https://example.test/book/abc',
  origin: 'https://example.test',
}

describe('normalizeColdState', () => {
  it('strips a legacy same-address uiLayer marker, keeping every router/history field and the URL unchanged', () => {
    const state = Object.freeze({
      back: '/library',
      current: '/book/abc',
      forward: null,
      position: 7,
      replaced: false,
      scroll: Object.freeze({ left: 0, top: 120 }),
      uiLayer: 2,
    })
    const result = normalizeColdState(state, env)
    expect(result.kind).toBe('strip')
    expect(result.kind === 'strip' && result.state).toEqual({
      back: '/library',
      current: '/book/abc',
      forward: null,
      position: 7,
      replaced: false,
      scroll: { left: 0, top: 120 },
    })
    expect(result.kind === 'strip' && result.state).not.toHaveProperty('uiLayer')
    // The input may be frozen/readonly history state: it is untouched.
    expect(state.uiLayer).toBe(2)
  })

  it('promotes a matching address marker to a clean page entry at its visible address', () => {
    const result = normalizeColdState(
      {
        back: null,
        current: '/library?filter=dune',
        forward: null,
        position: 1,
        replaced: false,
        scroll: { left: 0, top: 300 },
        unrelated: 'kept',
        uiLayer: 1,
        uiLayerId: 'doc-1',
        uiLayerHref: '/book/abc',
      },
      env,
    )
    expect(result.kind).toBe('promote')
    expect(result.kind === 'promote' && result.state).toEqual({
      back: '/library?filter=dune',
      current: '/book/abc',
      forward: null,
      position: 2,
      replaced: true,
      scroll: { left: 0, top: 300 },
      unrelated: 'kept',
    })
  })

  it('refuses an address marker naming another address and only strips its layer keys', () => {
    const result = normalizeColdState(
      {
        back: '/library',
        current: '/library',
        position: 1,
        uiLayer: 1,
        uiLayerId: 'doc-1',
        uiLayerHref: '/book/other',
      },
      env,
    )
    expect(result.kind).toBe('strip')
    expect(result.kind === 'strip' && result.state).toEqual({ back: '/library', current: '/library', position: 1 })
  })

  it('is a no-op without a layer marker or for a non-object state', () => {
    expect(normalizeColdState(null, env)).toEqual({ kind: 'none' })
    expect(normalizeColdState('state', env)).toEqual({ kind: 'none' })
    expect(normalizeColdState({ back: '/', current: '/book/abc', position: 2 }, env)).toEqual({ kind: 'none' })
  })
})
