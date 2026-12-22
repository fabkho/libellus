import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { ROW_HIGHLIGHT_MS, ROW_HIGHLIGHT_QUERY, rowHighlightSelector, withoutRowHighlightQuery } from '~/utils/rowHighlight'

/**
 * Highlights the row named by `?highlight=<target>` once the row is on screen: scrolls it to the centre and flashes
 * it for 2.5 s, then removes the query parameter so a refresh or another visit does not replay it. A reusable
 * landing mechanism for any Settings row: only the exact target id triggers it; everything else is left alone.
 */
export function useRowHighlight(target: string) {
  const route = useRoute()
  const router = useRouter()
  const active = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null
  let observer: MutationObserver | null = null
  let run = 0

  function stop() {
    active.value = false
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    observer?.disconnect()
    observer = null
  }

  function findRow(): HTMLElement | null {
    return typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(rowHighlightSelector(target))
  }

  /** The router's own scroll to the new page's place is still on its way (`data-moving`, router.options.ts). */
  function afterPageSettles(): Promise<void> {
    if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return Promise.resolve()
    if (!document.documentElement.hasAttribute('data-moving')) return Promise.resolve()
    return new Promise((resolve) => {
      const check = () => {
        if (document.documentElement.hasAttribute('data-moving')) requestAnimationFrame(check)
        else requestAnimationFrame(() => resolve())
      }
      requestAnimationFrame(check)
    })
  }

  function waitForRow(): Promise<HTMLElement | null> {
    const found = findRow()
    if (found) return Promise.resolve(found)
    if (typeof window === 'undefined' || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return Promise.resolve(null)
    }
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        observer?.disconnect()
        observer = null
        resolve(findRow())
      }, 2000)
      observer = new MutationObserver(() => {
        const row = findRow()
        if (!row) return
        clearTimeout(timeout)
        observer?.disconnect()
        observer = null
        resolve(row)
      })
      observer.observe(document.body, { childList: true, subtree: true })
    })
  }

  async function clearQuery() {
    if (route.query[ROW_HIGHLIGHT_QUERY] === undefined) return
    try {
      await router.replace({ path: route.path, query: withoutRowHighlightQuery(route.query), hash: route.hash })
    } catch {
      // The address was already replaced by another navigation; nothing to replay.
    }
  }

  async function start() {
    if (route.query[ROW_HIGHLIGHT_QUERY] !== target) return
    const id = ++run
    stop()
    active.value = true
    // Clear the address at once: a refresh mid-flash or after it must not replay the landing.
    void clearQuery()
    await nextTick()
    const row = await waitForRow()
    if (id !== run || !row) {
      if (id === run) active.value = false
      return
    }
    // A pushed page's own scroll to the top runs after mount (router.options.ts, `data-moving`); land after it.
    await afterPageSettles()
    if (id !== run || !row.isConnected) {
      if (id === run) active.value = false
      return
    }
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && prefersReducedMotion()
    row.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
    timer = setTimeout(() => {
      if (id !== run) return
      active.value = false
      timer = null
    }, ROW_HIGHLIGHT_MS)
  }

  watch(
    () => route.query[ROW_HIGHLIGHT_QUERY],
    (value) => {
      if (value === target) void start()
    },
    { immediate: true, flush: 'post' },
  )
  onBeforeUnmount(() => {
    run++
    stop()
  })

  return { active }
}
