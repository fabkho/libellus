import { defineStore } from 'pinia'
import { useSessionStore } from '~/stores/session'
import { isShelfOwner } from '~/utils/shelfOwner'

export const READING_LAYOUTS = ['accordion', 'depth'] as const
export type ReadingLayout = (typeof READING_LAYOUTS)[number]

// Like Glass this survives sign-out, but it never changes another member's Home.
const KEY = 'libellus-reading-layout'

function read(): ReadingLayout {
  try {
    if (import.meta.client && window.localStorage.getItem(KEY) === 'depth') return 'depth'
  } catch {
    // Storage blocked: the picker still works for this visit.
  }
  return 'accordion'
}

export const useReadingLayoutStore = defineStore('readingLayout', () => {
  const session = useSessionStore()
  const { shelfOwnerId } = useRuntimeConfig().public
  const enabled = computed(() => isShelfOwner(session.member?.id, shelfOwnerId))
  const layout = ref(read())

  function set(next: ReadingLayout) {
    if (!enabled.value) return
    layout.value = next
    try {
      window.localStorage.setItem(KEY, next)
    } catch {
      // Keep the in-memory choice.
    }
  }

  return { enabled, layout, set }
})
