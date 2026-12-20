import { describe, expect, it, vi } from 'vitest'
import { CONTENT_FILTER as SHARED_FILTER, MAX_QUERY as SHARED_QUERY, PAGE_SIZE as SHARED_PAGE_SIZE } from '#layers/chat/app/utils/klipy'
import { CONTENT_FILTER, klipySearch, MAX_QUERY, PAGE_SIZE, type GifErrorCode, type GifInvoke } from '@/data/klipy'

const word = (code: GifErrorCode) => code
const item = {
  id: 'gif-1', width: 200, height: 120, preview: 'https://static.klipy.com/preview.webp',
  url: 'https://static2.klipy.com/sent.webp?q=1&r=2', sentWidth: 480, sentHeight: 288,
}
const page = (next: number | null = 2) => ({ items: [item], next })
const invokeReturning = (data: unknown, error: unknown = null) => vi.fn<GifInvoke>().mockResolvedValue({ data, error })

describe('the Notes KLIPY adapter', () => {
  it('re-exports the shared request constants', () => {
    expect(PAGE_SIZE).toBe(SHARED_PAGE_SIZE)
    expect(MAX_QUERY).toBe(SHARED_QUERY)
    expect(CONTENT_FILTER).toBe(SHARED_FILTER)
  })

  it('forwards query, page, feed and locale, and normalises the function’s page', async () => {
    const invoke = invokeReturning(page(3))
    const search = klipySearch(invoke, word, 'en')
    const result = await search(`  ${'x'.repeat(80)}  `, 2.9, 'lesen')
    expect(invoke).toHaveBeenCalledWith({ q: 'x'.repeat(MAX_QUERY), page: 2, feed: 'lesen', locale: 'us' })
    expect(result).toEqual({ data: { items: [item], next: 3 }, error: null })
  })

  it('forwards German and a feed, clamps the page, and leaves an absent locale absent', async () => {
    const invoke = invokeReturning(page(null))
    await klipySearch(invoke, word, 'de')('', 0, 'trending')
    expect(invoke).toHaveBeenLastCalledWith({ q: '', page: 1, feed: 'trending', locale: 'de' })
    await klipySearch(invoke, word)('cats', 1, 'booktok')
    expect(invoke).toHaveBeenLastCalledWith({ q: 'cats', page: 1, feed: 'booktok' })
    expect((await klipySearch(invoke, word)('cats', 1, 'booktok')).data?.next).toBeNull()
  })

  it.each(['not_configured', 'gif_unavailable'] as const)('words the clean function refusal %s as gif_unavailable', async (error) => {
    const result = await klipySearch(invokeReturning({ error }), word)('cats', 1, 'trending')
    expect(result).toEqual({ data: null, error: 'gif_unavailable' })
  })

  it('uses the Notes rate-limit wording for a provider HTTP 429', async () => {
    const invoke: GifInvoke = async () => ({ data: null, error: new Error(), response: new Response(null, { status: 429 }) })
    expect(await klipySearch(invoke, word)('', 1, 'booktok')).toEqual({ data: null, error: 'rate_limited' })
  })

  it('maps a thrown request to offline and an invoke refusal to unknown', async () => {
    const thrown = vi.fn<GifInvoke>().mockRejectedValue(new Error('network down'))
    expect(await klipySearch(thrown, word)('cats', 1, 'trending')).toEqual({ data: null, error: 'offline' })
    expect(await klipySearch(invokeReturning(null, { message: 'rate_limited' }), word)('cats', 1, 'trending')).toEqual({ data: null, error: 'unknown' })
  })

  it.each([
    ['an unknown function error', { error: 'unexpected' }],
    ['no answer', null],
    ['no items', { next: 2 }],
    ['a bad next page', { items: [item], next: 0 }],
    ['a fractional next page', { items: [item], next: 1.5 }],
  ])('maps %s to unknown', async (_name, data) => {
    expect(await klipySearch(invokeReturning(data), word)('cats', 1, 'trending')).toEqual({ data: null, error: 'unknown' })
  })
})
