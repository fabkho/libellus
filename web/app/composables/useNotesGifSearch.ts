import { computed, shallowRef, watch, type Ref } from 'vue'
import { latestRequest, type GifItem, type GifSearch } from '#layers/ui/app/utils/chat/gif'

export type NotesGifFeed = 'trending' | 'booktok'

/** A topic loads immediately. Words take precedence, but clearing them returns to the last topic. */
export function useNotesGifSearch(open: Readonly<Ref<boolean>>, search: GifSearch) {
  const query = shallowRef('')
  const words = computed(() => query.value.trim())
  const feed = shallowRef<NotesGifFeed>('trending')
  const chosen = computed(() => words.value ? null : feed.value)
  const items = shallowRef<GifItem[]>([])
  const next = shallowRef<number | null>(null)
  const status = shallowRef<'idle' | 'loading' | 'ready' | 'paging' | 'error'>('idle')
  const error = shallowRef<string | null>(null)
  const requests = latestRequest()

  function choose(topic: NotesGifFeed) {
    feed.value = topic
    query.value = ''
  }

  async function load() {
    const ticket = requests.start()
    const page = next.value
    status.value = page === null ? 'loading' : 'paging'
    error.value = null
    const result = await search(words.value, page ?? 1, feed.value)
    if (!requests.isCurrent(ticket)) return
    if (!result.data) {
      if (page === null) items.value = []
      error.value = result.error
      status.value = 'error'
      return
    }
    items.value = page === null ? result.data.items : [...items.value, ...result.data.items]
    next.value = result.data.next
    status.value = 'ready'
  }

  watch([open, feed, words], ([active, , q], _, onCleanup) => {
    next.value = null
    error.value = null
    if (!active) {
      choose('trending')
      items.value = []
      status.value = 'idle'
      return
    }
    // Invalidate the previous search as soon as typing starts, not after the debounce.
    status.value = 'loading'
    const timer = q ? setTimeout(() => { void load() }, 400) : undefined
    if (!q) void load()
    onCleanup(() => {
      clearTimeout(timer)
      requests.cancel()
    })
  }, { immediate: true })

  function loadMore() {
    if (status.value === 'ready' && next.value !== null) return load()
  }

  return { query, chosen, choose, items, next, status, error, loadMore, retry: load }
}
