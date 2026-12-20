import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { GifResult, GifSearch } from '#layers/ui/app/utils/chat/gif'
import { useNotesGifSearch } from '~/composables/useNotesGifSearch'

function page(id: string, next: number | null = null): GifResult {
  const item = { id, width: 120, height: 100, preview: 'preview', url: 'sent', sentWidth: 240, sentHeight: 200 }
  return { data: { items: [item], next }, error: null }
}

function picker() {
  vi.useFakeTimers()
  const scope = effectScope()
  const open = ref(false)
  const search = vi.fn<GifSearch>().mockResolvedValue(page('first', 2))
  const state = scope.run(() => useNotesGifSearch(open, search))!
  onTestFinished(() => {
    scope.stop()
    vi.useRealTimers()
  })
  open.value = true
  return { open, search, ...state }
}

describe('the Notes GIF palette', () => {
  it('opens on Trending, sends an empty query for BookTok and pages that feed in provider order', async () => {
    const { search, choose, chosen, items, loadMore } = picker()
    await nextTick()
    expect(search).toHaveBeenCalledWith('', 1, 'trending')
    choose('booktok')
    await nextTick()
    expect(search).toHaveBeenLastCalledWith('', 1, 'booktok')
    expect(chosen.value).toBe('booktok')
    search.mockResolvedValueOnce(page('second'))
    await loadMore()
    expect(search).toHaveBeenLastCalledWith('', 2, 'booktok')
    expect(items.value.map(item => item.id)).toEqual(['first', 'second'])
    await loadMore()
    expect(search).toHaveBeenCalledTimes(3)
  })

  it('debounces words, clears the selection and cancels typing when she taps a topic', async () => {
    const { search, query, chosen, choose } = picker()
    await nextTick()
    query.value = '   books  '
    await vi.advanceTimersByTimeAsync(399)
    expect(chosen.value).toBeNull()
    expect(search).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(search).toHaveBeenLastCalledWith('books', 1, 'trending')
    query.value = 'reading'
    await nextTick()
    choose('booktok')
    await vi.advanceTimersByTimeAsync(500)
    expect(query.value).toBe('')
    expect(search).toHaveBeenCalledTimes(3)
    expect(search).toHaveBeenLastCalledWith('', 1, 'booktok')
  })

  it('ignores a late feed during the debounce and forgets unfinished searches on close', async () => {
    const { search, open, items, query, choose } = picker()
    await nextTick()
    const late = Promise.withResolvers<GifResult>()
    search.mockReturnValueOnce(late.promise)
    choose('booktok')
    await nextTick()
    query.value = 'chapter'
    await nextTick()
    late.resolve(page('stale'))
    await nextTick()
    expect(items.value.map(item => item.id)).not.toContain('stale')
    open.value = false
    await vi.advanceTimersByTimeAsync(500)
    expect(search).toHaveBeenCalledTimes(2)
    open.value = true
    await nextTick()
    expect(query.value).toBe('')
    expect(search).toHaveBeenLastCalledWith('', 1, 'trending')
  })

  it('removes stale previews on a failed search, then returns to the previous feed when cleared', async () => {
    const { search, choose, query, items, error, chosen } = picker()
    await nextTick()
    choose('booktok')
    await nextTick()
    search.mockResolvedValueOnce({ data: null, error: 'Offline' })
    query.value = 'books'
    await vi.advanceTimersByTimeAsync(400)
    expect(error.value).toBe('Offline')
    expect(items.value).toEqual([])
    query.value = ''
    await nextTick()
    expect(chosen.value).toBe('booktok')
    expect(search).toHaveBeenLastCalledWith('', 1, 'booktok')
    expect(error.value).toBeNull()
  })

  it('keeps pages already loaded and retries only the failed page', async () => {
    const { search, items, loadMore, retry, error } = picker()
    await nextTick()
    search.mockResolvedValueOnce({ data: null, error: 'Offline' })
    await loadMore()
    expect(error.value).toBe('Offline')
    search.mockResolvedValueOnce(page('second'))
    await retry()
    expect(search).toHaveBeenLastCalledWith('', 2, 'trending')
    expect(error.value).toBeNull()
    expect(items.value.map(item => item.id)).toEqual(['first', 'second'])
  })
})
