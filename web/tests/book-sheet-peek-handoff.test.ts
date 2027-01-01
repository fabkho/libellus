// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { useBookSheetPager } from '../app/composables/useBookSheetPager'

const originalAnimate = Element.prototype.animate
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  Element.prototype.animate = vi.fn(() => ({ finished: new Promise(() => undefined), cancel: vi.fn() })) as unknown as typeof Element.prototype.animate
})
afterEach(() => {
  Element.prototype.animate = originalAnimate
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

// Match the sheet: stable panel and neighbour wrapper, keyed live body and peek content.
async function mountPager(prepareCommit?: (key: string) => Promise<void>) {
  const host = document.createElement('div')
  document.body.append(host)
  const key = ref('a')
  const panel = ref<HTMLElement | null>(null)
  const card = ref<HTMLElement | null>(null)
  const next = () => key.value === 'a' ? 'b' : key.value === 'b' ? 'c' : null
  let pager!: ReturnType<typeof useBookSheetPager>
  const app = createApp({
    setup() {
      pager = useBookSheetPager({
        enabled: () => true, panel: () => panel.value, cards: () => [card.value],
        nextKey: next, prevKey: () => null, step: () => 300,
        prepareCommit,
        onCommit: (to) => { key.value = to },
      })
      return () => {
        const to = next()
        return h('div', [
          h('section', { ref: panel }, [h('p', { key: key.value }, key.value)]),
          to && h('div', { ref: card, inert: true, 'data-side': 'next', 'data-key': to }, [
            pager.incoming.value && h('button', { key: to }, to),
          ]),
        ])
      }
    },
  })
  app.mount(host)
  await nextTick()
  return { app, pager, host, card, panel, key }
}

it('keeps the incoming peek through decode, then replaces it in the same flush as the body and drains the queue', async () => {
  const decoded = Promise.withResolvers<undefined>()
  const { app, pager, card, panel } = await mountPager(() => decoded.promise)
  try {
    pager.step('next')
    pager.step('next')
    await nextTick()
    const incoming = card.value
    const action = incoming?.querySelector('button')
    await vi.advanceTimersByTimeAsync(120)
    expect(panel.value?.textContent).toBe('a')
    expect(action?.isConnected).toBe(true)
    decoded.resolve(undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(panel.value?.textContent).toBe('b')
    expect(card.value).toBe(incoming)
    expect(action?.isConnected).toBe(false)
    expect(card.value?.querySelector('button')?.textContent).toBe('c')
    await vi.advanceTimersByTimeAsync(120)
    expect(panel.value?.textContent).toBe('c')
    expect(card.value).toBeNull()
    expect(pager.settling.value).toBe(false)
    expect(requestAnimationFrame).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})

it.each(['cancel', 'unmount'])('%s discards a pending decode and queued swipe', async (reason) => {
  const decoded = Promise.withResolvers<undefined>()
  const { app, pager, host, key } = await mountPager(() => decoded.promise)
  pager.step('next')
  pager.step('next')
  await vi.advanceTimersByTimeAsync(120)
  if (reason === 'cancel') pager.cancel()
  else app.unmount()
  decoded.resolve(undefined)
  await vi.advanceTimersByTimeAsync(500)
  expect(key.value).toBe('a')
  expect(host.querySelector('button')).toBeNull()
  expect(pager.settling.value).toBe(false)
  if (reason === 'cancel') app.unmount()
})

it('does not animate or hold an unpainted neighbour for Reduce Motion', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const { app, pager, panel, host } = await mountPager()
  try {
    pager.step('next')
    await nextTick()
    expect(panel.value?.textContent).toBe('b')
    expect(host.querySelector('button')).toBeNull()
    expect(Element.prototype.animate).not.toHaveBeenCalled()
    expect(requestAnimationFrame).not.toHaveBeenCalled()
    expect(pager.settling.value).toBe(false)
  } finally {
    app.unmount()
  }
})
