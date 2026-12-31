// @vitest-environment jsdom
import { effectScope, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useBookSheetReturnSpring } from '../app/composables/useBookSheetReturnSpring'

vi.mock('#layers/ui/app/utils/motion', () => ({ moving: () => false, durationToken: () => 600 }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('springs only for a fast user return, cancelling on Book replacement and respecting Reduce Motion', () => {
  const motion = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', () => motion)
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const body = document.createElement('div')
  const panel = document.createElement('section')
  const cancel = vi.fn()
  const animate = vi.fn(() => ({ cancel }))
  Object.assign(panel, { animate })
  const listeners = vi.spyOn(panel, 'addEventListener')
  const key = ref('first')
  const scope = effectScope()
  scope.run(() => useBookSheetReturnSpring(body, panel, { enabled: () => true, resetKey: key }))

  function scroll(y: number, elapsed: number) {
    now += elapsed
    body.scrollTop = y
    body.dispatchEvent(new Event('scroll'))
  }
  function returnToTop(elapsed: number, user = true) {
    scroll(100, 250)
    if (user) {
      // dispatchEvent cannot produce trusted input. Drive the current wheel handler directly.
      const wheel = listeners.mock.calls.findLast(([type]) => type === 'wheel')?.[1]
      if (typeof wheel !== 'function') throw new Error('Missing wheel handler')
      wheel.call(panel, { isTrusted: true, deltaX: 0, deltaY: -100 } as WheelEvent)
    }
    scroll(50, elapsed)
    scroll(0, elapsed)
  }
  try {
    returnToTop(16, false)
    returnToTop(90)
    expect(animate).not.toHaveBeenCalled()
    returnToTop(16)
    expect(animate).toHaveBeenCalledTimes(1)
    key.value = 'second'
    expect(cancel).toHaveBeenCalledOnce()
    motion.matches = true
    returnToTop(16)
    expect(animate).toHaveBeenCalledTimes(1)
  } finally {
    scope.stop()
  }
})
