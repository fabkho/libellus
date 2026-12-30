import { readFileSync } from 'node:fs'
import { effectScope, nextTick, ref, watch } from 'vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { squash } from './support/source'
import type { GifResult, GifSearch } from '#layers/ui/app/utils/chat/gif'
import { useNotesGifSearch } from '~/composables/useNotesGifSearch'
import { syncNotesGifLayer } from '~/utils/notesGifLayer'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

function page(id: string, next: number | null = null): GifResult {
  const item = { id, width: 120, height: 100, preview: 'preview', url: 'sent', sentWidth: 240, sentHeight: 200 }
  return { data: { items: [item], next }, error: null }
}

function picker() {
  vi.useFakeTimers()
  const scope = effectScope()
  const open = ref(false)
  const search = vi.fn<GifSearch>().mockResolvedValue(page('first', 2))
  const state = defined(scope.run(() => useNotesGifSearch(open, search)))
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

// ------------------------------------------------------------------ the palette's component wiring

const PICKER = readFileSync(new URL('../app/components/notes/NotesGifPicker.vue', import.meta.url), 'utf8')
const FEEDS = readFileSync(new URL('../app/components/notes/NotesGifFeeds.vue', import.meta.url), 'utf8')

describe('the Notes GIF palette, drawn and closed', () => {
  it('makes the leaving panel inert and keeps a second tap in the fade from sending again', () => {
    expect(squash(PICKER)).toMatch(/<div v-if="open"[^>]*:inert="!open"/)
    expect(squash(PICKER)).toMatch(/<section[\s\S]*?:inert="!open"[\s\S]*?data-testid="notesThread.gif.gifPicker"/)
    expect(PICKER).toMatch(/\.palette-leave-active \.panel \{\n {2}pointer-events: none;\n\}/)
    expect(PICKER).toMatch(/\.palette-leave-active \{\n {2}transition: opacity var\(--duration-exit\) var\(--ease-exit\);\n {2}pointer-events: none;\n\}/)
    expect(PICKER).toContain('watch(open, active => syncNotesGifLayer(layer.value, active), { flush: \'sync\' })')
  })

  it('marks the palette layer inert synchronously when open flips false and lifts it on reopen', () => {
    const attrs = new Map<string, string>()
    const layer = {
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
    } as unknown as Element
    const open = ref(true)
    syncNotesGifLayer(layer, open.value)
    const stop = watch(open, active => syncNotesGifLayer(layer, active), { flush: 'sync' })
    onTestFinished(stop)
    open.value = false
    // Synchronous: still inert before any microtask or render flush.
    expect(attrs.get('inert')).toBe('')
    expect(attrs.get('aria-hidden')).toBe('true')
    open.value = true
    expect(attrs.has('inert')).toBe(false)
    expect(attrs.has('aria-hidden')).toBe(false)
  })

  it('keeps Escape working from the page body and returns focus to the results when Retry or Load more disappears', () => {
    expect(PICKER).toContain("window.addEventListener('keydown', onWindowKeydown)")
    expect(PICKER).toContain("window.removeEventListener('keydown', onWindowKeydown)")
    expect(PICKER).toContain("if (event.key !== 'Escape' || event.defaultPrevented || !open.value) return")
    expect(PICKER).toContain('@keydown.esc.stop.prevent="close"')
    expect(PICKER).toContain("if (document.activeElement === document.body) results.value?.focus({ preventScroll: true })")
    expect(PICKER).toContain(':tabindex="scrollable ? 0 : -1"')
    expect(PICKER).toContain('watch([error, next], async () =>')
  })

  it('renders the attribution with the KLIPY brand in an i18n slot at semibold weight with matching tracking', () => {
    expect(squash(PICKER)).toContain(squash('<i18n-t keypath="notes.gif.attribution"'))
    expect(squash(PICKER)).toContain(squash('<template #brand><strong class="brand">KLIPY</strong></template>'))
    expect(PICKER).toMatch(/\.attribution \.brand \{\n {2}font-weight: var\(--font-weight-semibold\);\n {2}letter-spacing: 0\.04em;\n\}/)
    for (const locale of ['en', 'de']) {
      const messages = JSON.parse(readFileSync(new URL(`../i18n/locales/${locale}.json`, import.meta.url), 'utf8')) as {
        notes: { gif: Record<string, string> }
      }
      expect(messages.notes.gif.attribution).toBe('Powered by {brand}')
    }
  })

  it('wraps the attribution group and lets topic pills grow with large text instead of overlapping', () => {
    expect(PICKER).toMatch(/topics-row flex shrink-0 flex-wrap items-center gap-x-sm gap-y-xs/)
    const topic = /\.topic \{([\s\S]*?)\}/.exec(FEEDS)?.[1] ?? ''
    expect(topic).toContain('min-width: max-content;')
    expect(topic).toContain('padding-inline: var(--spacing-sm);')
    expect(topic).toContain('white-space: nowrap;')
  })
})
